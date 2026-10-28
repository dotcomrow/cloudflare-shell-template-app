import type { ShellRuntimeV1 } from "@dotcomrow/shell-contract";

function hasToasts(runtime: ShellRuntimeV1): boolean {
  return runtime.capabilities.some((capability) => capability.name === "toasts" && capability.available);
}

export async function showSavedToast(runtime: ShellRuntimeV1): Promise<void> {
  if (!hasToasts(runtime)) return;

  const shown = await runtime.services.toasts.show({
    tone: "success",
    subject: "Changes saved",
    body: "The application configuration is now active.",
    durationMs: 6000,
    dedupeKey: "configuration-saved",
    actions: [
      { id: "details", label: "View details", appearance: "primary" },
    ],
  }, {
    signal: runtime.signal,
    onAction: ({ actionId }) => {
      if (actionId === "details") {
        void runtime.services.navigation.navigate({ route: "/details" });
      }
    },
  });

  if (!shown.ok) {
    runtime.services.telemetry.error(shown.error, {
      capability: "toasts",
      action: "show",
    });
  }
}
