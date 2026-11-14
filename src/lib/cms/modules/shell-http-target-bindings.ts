export type ShellHttpCredentialMode =
  | "session"
  | "platform-graphql"
  | "session-then-platform-graphql";

export type ResolvedShellHttpTargetBindings = {
  targets: Record<string, string>;
  credentialModes: Record<string, ShellHttpCredentialMode>;
};

export type ShellHttpQuery = Record<string, string | number | boolean | null | undefined>;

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

/** Joins a request path to either an absolute core target or a same-origin application binding. */
export function buildShellHttpTargetUrl(
  baseUrl: string,
  path: string,
  query: ShellHttpQuery | undefined,
  shellOrigin: string,
): string {
  const normalizedBase = baseUrl.trim();
  if (!normalizedBase) return "";
  const absoluteBase = new URL(
    normalizedBase.endsWith("/") ? normalizedBase : `${normalizedBase}/`,
    shellOrigin,
  );
  const url = path.trim()
    ? new URL(path.replace(/^\/+/, ""), absoluteBase)
    : new URL(normalizedBase, shellOrigin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}
