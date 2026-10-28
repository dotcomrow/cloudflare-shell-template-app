import type {
  JsonObject,
  ModuleDefinitionV1,
  ModuleInstance,
  ModuleManifestV1,
} from "@dotcomrow/shell-contract";

type ExampleProps = JsonObject;

const manifest: ModuleManifestV1 = {
  kind: "suncoast.module",
  manifestVersion: "1.0",
  contract: {
    name: "@dotcomrow/shell-contract",
    supported: { minimum: "1.0.0", maximumExclusive: "2.0.0" },
  },
  identity: {
    moduleKey: "example.contract-module",
    displayName: "Contract example",
    description: "Minimal module demonstrating the v1 lifecycle.",
    version: "1.0.0",
    buildId: "example",
    provider: "suncoast",
  },
  execution: { mode: "inline", entry: "./index.js", exportName: "moduleDefinition", preload: "visible" },
  capabilities: [
    { name: "navigation", level: "required", reason: "Sets the installed application title." },
    { name: "telemetry", level: "optional", reason: "Records lifecycle diagnostics." },
    { name: "toasts", level: "optional", reason: "Shows consistent shell-owned feedback." },
  ],
  io: {
    propsSchema: { uri: "./schemas/props.schema.json" },
    eventsOut: [],
    commandsIn: [],
  },
  offline: {
    availableOffline: true,
    fallback: "cached-view",
    cache: { classification: "public", strategy: "cache-first", maxAgeSeconds: 86400 },
    mutations: {
      allowed: false,
      safety: "read",
      conflictPolicy: "reject",
      requiresForeground: false,
      requiresConfirmation: false,
    },
  },
  security: { trust: "first-party", handlesSensitiveData: false },
  lifecycle: { supportsUpdate: true, supportsSuspend: false, supportsHydration: false, unmountTimeoutMs: 5000 },
  observability: { namespace: "example.contract-module", exposesHealth: true },
};

export const moduleDefinition: ModuleDefinitionV1<ExampleProps> = {
  manifest,
  create({ runtime, props }): ModuleInstance<ExampleProps> {
    let host: HTMLElement | null = null;
    return {
      mount({ element }) {
        host = element;
        runtime.services.navigation.setTitle(String(props.heading ?? manifest.identity.displayName));
        host.textContent = String(props.heading ?? "Contract module mounted");
        if (runtime.capabilities.some((capability) => capability.name === "toasts" && capability.available)) {
          void runtime.services.toasts.show({
            tone: "success",
            subject: "Module ready",
            body: "The example module mounted successfully.",
            durationMs: 5000,
            dedupeKey: "module-ready",
          });
        }
      },
      health: () => ({ status: "healthy" }),
      unmount() {
        host?.replaceChildren();
        host = null;
      },
    };
  },
};
