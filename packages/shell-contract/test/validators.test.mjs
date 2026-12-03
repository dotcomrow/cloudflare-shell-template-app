import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  SUNCOAST_SHELL_CONTRACT_VERSION,
  assertValidModuleManifest,
  isContractVersionCompatible,
  isJsonValue,
  validateContentDocument,
  validateModuleManifest,
} from "../dist/index.js";

const validManifest = {
  kind: "suncoast.module",
  manifestVersion: "1.0",
  contract: {
    name: "@dotcomrow/shell-contract",
    supported: { minimum: "1.0.0", maximumExclusive: "2.0.0" },
  },
  identity: {
    moduleKey: "test.module",
    displayName: "Test module",
    description: "Contract test module.",
    version: "1.0.0",
    buildId: "test-build",
    provider: "suncoast",
  },
  execution: { mode: "inline", entry: "./module.js", exportName: "moduleDefinition", preload: "visible" },
  capabilities: [],
  io: { propsSchema: { uri: "./props.schema.json" }, eventsOut: [], commandsIn: [] },
  offline: {
    availableOffline: false,
    fallback: "message",
    cache: { classification: "sensitive", strategy: "network-only" },
    mutations: {
      allowed: false,
      safety: "destructive",
      conflictPolicy: "reject",
      requiresForeground: true,
      requiresConfirmation: true,
    },
  },
  security: { trust: "first-party", handlesSensitiveData: true },
  lifecycle: { supportsUpdate: true, supportsSuspend: false, supportsHydration: false, unmountTimeoutMs: 5000 },
  observability: { namespace: "test.module", exposesHealth: true },
};

test("publishes the expected protocol version", () => {
  assert.equal(SUNCOAST_SHELL_CONTRACT_VERSION, "1.8.0");
});

test("publishes the shell-owned toast capability in the machine-readable catalog", async () => {
  const catalog = JSON.parse(await readFile(new URL("../catalog/contract.catalog.json", import.meta.url), "utf8"));
  assert.equal(catalog.packageVersion, "0.10.0");
  assert.deepEqual(catalog.capabilities.preferences.methods, ["get", "create", "set", "delete"]);
  assert.equal(catalog.capabilities.preferences.identity.claim, "suncoast_identity_id");
  assert.equal(catalog.capabilities.preferences.identity.callerSuppliedUserId, false);
  assert.deepEqual(catalog.capabilities.operations.methods, ["submit", "get", "list", "listPage", "cancel", "retry", "subscribe", "watch"]);
  assert.deepEqual(catalog.capabilities.toasts.tones, ["neutral", "info", "success", "warning", "error"]);
  assert.deepEqual(catalog.capabilities.toasts.methods, ["getSnapshot", "show", "update", "dismiss", "clear", "subscribe"]);
  assert.equal(catalog.capabilities.toasts.access.modules, "runtime.services.toasts");
  assert.equal(catalog.capabilities.toasts.access.trustedCmsPageScripts, "window.SuncoastShell.services.toasts");
  assert.equal(catalog.capabilities.toasts.access.browserApiReadyEvent, "suncoast-shell:browser-api-ready");
  assert.equal(catalog.capabilities.toasts.hostRequirements.textOnly, true);
});

test("accepts a declared optional toast capability", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "toasts",
    level: "optional",
    reason: "Shows shell-owned feedback after user actions.",
  }];
  assert.equal(validateModuleManifest(manifest).valid, true);
});

test("accepts a declared preferences capability", () => {
  const manifest = structuredClone(validManifest);
  manifest.contract.supported.minimum = "1.7.0";
  manifest.capabilities = [{
    name: "preferences",
    level: "required",
    reason: "Stores durable preferences for the authenticated external identity.",
  }];
  assert.equal(validateModuleManifest(manifest).valid, true);
});

test("recognizes compatible protocol versions", () => {
  assert.equal(isContractVersionCompatible("1.0.0", { minimum: "1.0.0", maximumExclusive: "2.0.0" }), true);
  assert.equal(isContractVersionCompatible("2.0.0", { minimum: "1.0.0", maximumExclusive: "2.0.0" }), false);
  assert.equal(isContractVersionCompatible("invalid", { minimum: "1.0.0" }), false);
});

test("validates and asserts a module manifest", () => {
  const result = validateModuleManifest(validManifest);
  assert.equal(result.valid, true);
  assert.doesNotThrow(() => assertValidModuleManifest(validManifest));
});

test("validates the published module manifest example", async () => {
  const example = JSON.parse(await readFile(new URL("../examples/module.manifest.json", import.meta.url), "utf8"));
  const result = validateModuleManifest(example);
  assert.equal(result.valid, true, JSON.stringify(result.issues));
});

test("reports actionable manifest paths", () => {
  const result = validateModuleManifest({ kind: "wrong" });
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.path === "$.identity.moduleKey"));
});

test("validates cache safety and invalidation tags", () => {
  const manifest = structuredClone(validManifest);
  manifest.offline.cache = {
    classification: "private",
    strategy: "stale-while-revalidate",
    maxAgeSeconds: 60,
    staleWhileRevalidateSeconds: 300,
    maxEntries: 25,
    tags: ["profile", "account-summary"],
    varyBy: ["tenant", "user"],
    purgeOnSignOut: true,
  };
  assert.equal(validateModuleManifest(manifest).valid, true);

  manifest.offline.cache = { classification: "sensitive", strategy: "cache-first" };
  const unsafe = validateModuleManifest(manifest);
  assert.equal(unsafe.valid, false);
  assert.ok(unsafe.issues.some((issue) => issue.code === "unsafe_cache_policy"));
});

test("validates declared synchronization operations", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "sync",
    level: "required",
    reason: "Queues safe content refreshes.",
    configuration: {
      operations: [{
        type: "test.content.refresh",
        version: "1.0.0",
        description: "Refreshes public content.",
        safety: "read",
        executionKinds: ["http"],
        targets: ["shell"],
        httpMethods: ["GET"],
        httpPaths: ["/api/cache/version"],
        automaticReplay: true,
        requiresForeground: false,
        requiresConfirmation: false,
      }],
    },
  }];
  assert.equal(validateModuleManifest(manifest).valid, true);
});

test("rejects unsafe destructive synchronization declarations", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "sync",
    level: "required",
    reason: "Incorrect destructive replay policy.",
    configuration: {
      operations: [{
        type: "test.delete",
        version: "1.0.0",
        description: "Deletes a record.",
        safety: "destructive",
        executionKinds: ["http"],
        targets: ["shell"],
        httpMethods: ["DELETE"],
        httpPaths: ["/api/example"],
        automaticReplay: true,
        requiresForeground: false,
        requiresConfirmation: false,
      }],
    },
  }];
  const result = validateModuleManifest(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.code === "unsafe_replay_policy"));
});

test("rejects synchronization declarations without an exact request allowlist", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "sync",
    level: "required",
    reason: "Missing an exact HTTP request policy.",
    configuration: {
      operations: [{
        type: "test.content.refresh",
        version: "1.0.0",
        description: "Refreshes public content.",
        safety: "read",
        executionKinds: ["http"],
        targets: ["shell"],
        automaticReplay: true,
        requiresForeground: false,
        requiresConfirmation: false,
      }],
    },
  }];
  const result = validateModuleManifest(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.path.endsWith(".httpMethods")));
  assert.ok(result.issues.some((issue) => issue.path.endsWith(".httpPaths")));
});

test("validates durable server operation declarations", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "operations",
    level: "required",
    reason: "Submits and observes durable background work.",
    configuration: {
      target: "platform-graphql",
      realtimeTarget: "platform-graphql",
      submitOperationName: "SubmitPlatformOperation",
      getOperationName: "GetPlatformOperation",
      listOperationName: "ListPlatformOperations",
      cancelOperationName: "CancelPlatformOperation",
      retryOperationName: "RetryPlatformOperation",
      streamOperationName: "StreamPlatformOperation",
      watchOperationsName: "WatchPlatformOperations",
      maxWatchItems: 100,
      operations: [{
        type: "example.background-task",
        version: "1.0.0",
        description: "Runs a versioned background task.",
        handler: "example-worker",
        operation: "execute",
        requestSchema: { uri: "./schemas/background-task-request.schema.json" },
        resultSchema: { uri: "./schemas/background-task-result.schema.json" },
        progressSchema: { uri: "./schemas/background-task-progress.schema.json" },
        safety: "idempotent-write",
        idempotencyRequired: true,
        offlineEligible: true,
        cancelable: true,
        defaultPriority: "normal",
        allowedPriorities: ["normal", "low"],
        maxPayloadBytes: 16384,
        maxResultBytes: 262144,
        defaultTimeoutSeconds: 900,
        maxQueueSeconds: 3600,
        maxAttempts: 3,
        requiresForeground: false,
        requiresConfirmation: false,
        resourceKinds: ["example.task"],
        tags: ["example", "background"],
        resultRetentionSeconds: 604800,
        terminalNotification: { channels: ["in-app", "browser-push"], states: ["succeeded", "failed"] },
        authorization: { submitAction: "example.task:execute", viewAction: "example.task:view" },
      }],
    },
  }];
  assert.equal(validateModuleManifest(manifest).valid, true);
});

test("rejects unsafe offline and destructive durable operations", () => {
  const manifest = structuredClone(validManifest);
  const operation = {
    type: "platform.application.delete",
    version: "1.0.0",
    description: "Deletes an application.",
    handler: "generic-worker",
    operation: "application.delete",
    requestSchema: { uri: "./schemas/delete-request.schema.json" },
    resultSchema: { uri: "./schemas/delete-result.schema.json" },
    safety: "destructive",
    idempotencyRequired: false,
    offlineEligible: true,
    cancelable: false,
    defaultPriority: "high",
    allowedPriorities: ["high"],
    maxPayloadBytes: 4096,
    maxResultBytes: 4096,
    defaultTimeoutSeconds: 900,
    maxQueueSeconds: 3600,
    maxAttempts: 1,
    requiresForeground: false,
    requiresConfirmation: false,
  };
  manifest.capabilities = [{
    name: "operations",
    level: "required",
    reason: "Invalid destructive policy.",
    configuration: {
      target: "platform-graphql",
      realtimeTarget: "platform-graphql",
      submitOperationName: "SubmitPlatformOperation",
      getOperationName: "GetPlatformOperation",
      listOperationName: "ListPlatformOperations",
      streamOperationName: "StreamPlatformOperation",
      operations: [operation],
    },
  }];
  const result = validateModuleManifest(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.code === "unsafe_operation_policy"));
});

test("rejects durable operation results retained beyond seven days", () => {
  const manifest = structuredClone(validManifest);
  manifest.capabilities = [{
    name: "operations",
    level: "required",
    reason: "Invalid unbounded result retention.",
    configuration: {
      target: "platform-graphql",
      realtimeTarget: "platform-graphql",
      submitOperationName: "SubmitPlatformOperation",
      getOperationName: "GetPlatformOperation",
      listOperationName: "ListPlatformOperations",
      streamOperationName: "StreamPlatformOperation",
      operations: [{
        type: "example.export",
        version: "1.0.0",
        description: "Produces an export.",
        handler: "example-worker",
        operation: "export",
        requestSchema: { uri: "./schemas/export-request.schema.json" },
        resultSchema: { uri: "./schemas/export-result.schema.json" },
        safety: "read",
        idempotencyRequired: true,
        offlineEligible: true,
        cancelable: true,
        defaultPriority: "normal",
        allowedPriorities: ["normal"],
        maxPayloadBytes: 4096,
        maxResultBytes: 4096,
        defaultTimeoutSeconds: 900,
        maxQueueSeconds: 3600,
        maxAttempts: 3,
        requiresForeground: false,
        requiresConfirmation: false,
        resultRetentionSeconds: 604801,
      }],
    },
  }];
  const result = validateModuleManifest(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.path.endsWith(".resultRetentionSeconds")));
});

test("validates content identity fields", () => {
  const result = validateContentDocument({
    kind: "suncoast.content-document",
    documentVersion: "1.0",
    contract: { name: "@dotcomrow/shell-contract", supported: { minimum: "1.0.0" } },
    identity: {
      appId: "app-id",
      siteKey: "internal",
      releaseChannel: "production",
      slug: "home",
      locale: "en-US",
      revision: "42",
      contentHash: "sha256-example",
    },
    title: "Home",
    cache: { classification: "public", strategy: "network-first" },
    blocks: [],
  });
  assert.equal(result.valid, true);
});

test("rejects non-JSON boundary values", () => {
  assert.equal(isJsonValue({ ok: [1, true, null, "value"] }), true);
  assert.equal(isJsonValue({ callback: () => undefined }), false);
  assert.equal(isJsonValue(Number.NaN), false);
});
