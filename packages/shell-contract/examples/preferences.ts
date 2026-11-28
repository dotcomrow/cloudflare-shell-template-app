import type { ShellRuntimeV1 } from "@dotcomrow/shell-contract";

function hasPreferences(runtime: ShellRuntimeV1): boolean {
  return runtime.capabilities.some(
    (capability) => capability.name === "preferences" && capability.available,
  );
}

export async function setTheme(
  runtime: ShellRuntimeV1,
  theme: "light" | "dark" | "system",
): Promise<void> {
  if (!hasPreferences(runtime)) return;

  const current = await runtime.services.preferences.get({ signal: runtime.signal });
  const result = current.ok && current.value
    ? await runtime.services.preferences.set("/appearance/theme", theme, { signal: runtime.signal })
    : await runtime.services.preferences.create({ appearance: { theme } }, { signal: runtime.signal });

  if (!result.ok) {
    runtime.services.telemetry.error(result.error, {
      capability: "preferences",
      action: "set-theme",
    });
  }
}
