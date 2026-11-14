export type ShellHttpCredentialMode =
  | "session"
  | "platform-graphql"
  | "session-then-platform-graphql";

export type ResolvedShellHttpTargetBindings = {
  targets: Record<string, string>;
  credentialModes: Record<string, ShellHttpCredentialMode>;
};

const TARGET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]+$/;
const CREDENTIAL_MODES = new Set<ShellHttpCredentialMode>([
  "session",
  "platform-graphql",
  "session-then-platform-graphql",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isSameOriginBasePath(value: string): boolean {
  return value.startsWith("/")
    && !value.startsWith("//")
    && !value.includes("\\")
    && !value.includes("?")
    && !value.includes("#");
}

/**
 * Resolves application-declared named HTTP bindings without teaching the shell
 * about any application or service. Only same-origin base paths are accepted so
 * shell-owned credentials cannot be sent to an application-selected origin.
 */
export function resolveShellHttpTargetBindings(
  httpCapabilityConfiguration: unknown,
  reservedTargets: ReadonlySet<string> = new Set(),
): ResolvedShellHttpTargetBindings {
  const configuration = asRecord(httpCapabilityConfiguration);
  const requestedTargets = new Set(
    (Array.isArray(configuration.targets) ? configuration.targets : [])
      .map(asString)
      .filter((target) => TARGET_NAME_PATTERN.test(target)),
  );
  const rawBindings = asRecord(configuration.targetBindings ?? configuration.target_bindings);
  const targets: Record<string, string> = {};
  const credentialModes: Record<string, ShellHttpCredentialMode> = {};

  for (const [target, rawBinding] of Object.entries(rawBindings)) {
    if (!requestedTargets.has(target) || reservedTargets.has(target) || !TARGET_NAME_PATTERN.test(target)) {
      continue;
    }
    const binding = asRecord(rawBinding);
    const baseUrl = typeof rawBinding === "string"
      ? asString(rawBinding)
      : asString(binding.baseUrl ?? binding.base_url);
    if (!isSameOriginBasePath(baseUrl)) continue;

    const requestedMode = asString(binding.credentialMode ?? binding.credential_mode) as ShellHttpCredentialMode;
    const credentialMode = CREDENTIAL_MODES.has(requestedMode) ? requestedMode : "session";
    targets[target] = baseUrl.replace(/\/+$/g, "") || "/";
    credentialModes[target] = credentialMode;
  }

  return { targets, credentialModes };
}
