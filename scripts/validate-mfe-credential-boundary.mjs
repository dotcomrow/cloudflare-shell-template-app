import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

const rules = [
  {
    file: "src/app/ShellBrowserNotifications.tsx",
    forbidden: [
      "__SUNCOAST_BROWSER_NOTIFICATIONS__",
      "suncoast-browser-notifications",
      "suncoast-browser-notification-link-settings",
    ],
    required: ["installBrowserNotificationRuntime(api)"],
  },
  {
    file: "src/app/page.tsx",
    forbidden: [
      "GRAPHQL_AUTH_TOKEN_STORAGE_KEYS",
      "graphqlAuthToken",
      "__SUNCOAST_AUTH__",
      "__SUNCOAST_SET_AUTH_TOKEN__",
      "__SUNCOAST_RUNTIME__",
      "__SUNCOAST_MFE_BUILD_INFO__",
      "__SUNCOAST_GET_MFE_BUILD_INFO__",
      "__SUNCOAST_REPORT_MFE_ERROR__",
      "SuncoastMfeRegistry",
      "buildModuleRuntimeBootstrapScript",
    ],
  },
  {
    file: "src/lib/auth/runtime.ts",
    forbidden: [
      "AUTH_TOKEN_EVENT",
      "__SUNCOAST_AUTH__",
      "__SUNCOAST_RUNTIME__",
      "authApi?: SuncoastAuthApi",
    ],
  },
  {
    file: "src/app/OpenObserveTelemetry.tsx",
    forbidden: [
      "__SUNCOAST_GET_MFE_BUILD_INFO__",
      "__SUNCOAST_REPORT_MFE_ERROR__",
    ],
    required: ["installMfeRuntimeErrorReporter"],
  },
  {
    file: "src/lib/cms/modules/runtime.ts",
    forbidden: [
      "readAuthFromRuntimeGlobal",
      "readGraphqlFromRuntimeGlobal",
      "graphqlAuthToken",
      "environment.auth",
      "__SUNCOAST_AUTH__",
      "__SUNCOAST_REPORT_MFE_ERROR__",
    ],
    required: ["reportMfeRuntimeError"],
  },
  {
    file: "src/lib/cms/modules/contract.ts",
    forbidden: ["authToken?:", "accessToken?:", "idToken?:", "refreshToken?:"],
    required: ["contractRuntime: ShellRuntimeV1;"],
  },
  {
    file: "src/lib/cms/modules/mfe-generic-remote.ts",
    forbidden: [
      "context.environment.auth",
      "hasRequiredRole } from \"../../auth/roles\"",
      "__SUNCOAST_RUNTIME__",
      "SuncoastMfeRegistry",
      "resolveRemoteDefinitionFromEntry",
      "contract_native_mount_fallback",
    ],
    required: [
      "context.contractRuntime.services.auth.getSnapshot()",
      "contract_manifest_required",
      "registerMfeBuildInfo",
    ],
  },
  {
    file: "src/lib/cms/modules/shell-runtime-v1.ts",
    forbidden: [
      "environment.graphql?.authToken",
      "__SUNCOAST_BROWSER_NOTIFICATIONS__",
      "__SUNCOAST_RUNTIME__",
    ],
    required: ["getBrowserNotificationRuntime()"],
  },
];

const failures = [];

for (const rule of rules) {
  const source = await readFile(new URL(rule.file, `file://${repositoryRoot}/`), "utf8");
  for (const marker of rule.forbidden ?? []) {
    if (source.includes(marker)) {
      failures.push(`${rule.file} contains forbidden legacy credential marker: ${marker}`);
    }
  }
  for (const marker of rule.required ?? []) {
    if (!source.includes(marker)) {
      failures.push(`${rule.file} is missing required contract boundary marker: ${marker}`);
    }
  }
}

if (failures.length > 0) {
  throw new Error(`MFE credential boundary validation failed:\n- ${failures.join("\n- ")}`);
}

console.log("[credential-boundary] Contract-only MFE credential boundary validated.");
