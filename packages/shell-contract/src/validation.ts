import { isJsonObject } from "./json.js";
import type { ContentDocumentV1, HtmlTemplateDefinitionV1 } from "./content.js";
import type { ModuleManifestV1 } from "./module.js";
import type { ContractVersionRange } from "./runtime.js";

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
  severity: "error" | "warning";
}

export interface ValidationResult<T> {
  valid: boolean;
  value?: T;
  issues: ValidationIssue[];
}

function error(path: string, code: string, message: string): ValidationIssue {
  return { path, code, message, severity: "error" };
}

function requiredString(record: Record<string, unknown>, key: string, path: string, issues: ValidationIssue[]): void {
  if (typeof record[key] !== "string" || !record[key].trim()) {
    issues.push(error(`${path}.${key}`, "required_string", `${key} must be a non-empty string.`));
  }
}

function validateCachePolicy(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isJsonObject(value)) {
    issues.push(error(path, "object_required", "cache policy must be an object."));
    return;
  }
  const classifications = ["public", "private", "sensitive"];
  const strategies = ["network-only", "cache-first", "network-first", "stale-while-revalidate"];
  if (!classifications.includes(String(value.classification))) {
    issues.push(error(`${path}.classification`, "invalid_value", "Unknown cache classification."));
  }
  if (!strategies.includes(String(value.strategy))) {
    issues.push(error(`${path}.strategy`, "invalid_value", "Unknown cache strategy."));
  }
  if (value.classification === "sensitive" && value.strategy !== "network-only") {
    issues.push(error(path, "unsafe_cache_policy", "Sensitive cache policies must be network-only."));
  }
  if (value.classification === "private" && value.purgeOnSignOut === false) {
    issues.push(error(path, "unsafe_cache_policy", "Private cache policies cannot disable identity-change purging."));
  }
  if (value.purgeOnSignOut !== undefined && typeof value.purgeOnSignOut !== "boolean") {
    issues.push(error(`${path}.purgeOnSignOut`, "invalid_value", "purgeOnSignOut must be a boolean."));
  }
  for (const key of ["maxAgeSeconds", "staleWhileRevalidateSeconds"]) {
    const candidate = value[key];
    if (candidate !== undefined && (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 0)) {
      issues.push(error(`${path}.${key}`, "invalid_value", `${key} must be a non-negative integer.`));
    }
  }
  if (value.maxEntries !== undefined
    && (typeof value.maxEntries !== "number" || !Number.isInteger(value.maxEntries) || value.maxEntries < 1)) {
    issues.push(error(`${path}.maxEntries`, "invalid_value", "maxEntries must be a positive integer."));
  }
  if (value.tags !== undefined) {
    if (!Array.isArray(value.tags)
      || value.tags.length > 32
      || value.tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.length > 128)
      || new Set(value.tags).size !== value.tags.length) {
      issues.push(error(`${path}.tags`, "invalid_value", "tags must contain at most 32 unique non-empty strings of 128 characters or fewer."));
    }
  }
  const allowedVariation = new Set(["app", "site", "channel", "locale", "tenant", "user"]);
  if (value.varyBy !== undefined && (
    !Array.isArray(value.varyBy)
    || value.varyBy.some((dimension) => typeof dimension !== "string" || !allowedVariation.has(dimension))
    || new Set(value.varyBy).size !== value.varyBy.length
  )) {
    issues.push(error(`${path}.varyBy`, "invalid_value", "varyBy must contain unique supported cache dimensions."));
  }
}

function validateSyncCapability(configuration: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isJsonObject(configuration)) {
    issues.push(error(path, "object_required", "sync configuration must be an object."));
    return;
  }
  if (!Array.isArray(configuration.operations)) {
    if (Array.isArray(configuration.queuedOperationTypes)
      && configuration.queuedOperationTypes.every((entry) => typeof entry === "string" && Boolean(entry.trim()))) {
      return;
    }
    issues.push(error(`${path}.operations`, "array_required", "sync operations or legacy queuedOperationTypes must be an array."));
    return;
  }
  const seen = new Set<string>();
  configuration.operations.forEach((candidate, index) => {
    const operationPath = `${path}.operations[${index}]`;
    if (!isJsonObject(candidate)) {
      issues.push(error(operationPath, "object_required", "sync operation declaration must be an object."));
      return;
    }
    for (const key of ["type", "version", "description", "safety"]) {
      requiredString(candidate, key, operationPath, issues);
    }
    const type = typeof candidate.type === "string" ? candidate.type.trim() : "";
    if (type && !/^[a-z0-9][a-z0-9._-]+$/.test(type)) {
      issues.push(error(`${operationPath}.type`, "invalid_value", "Sync operation type must use lowercase contract-key characters."));
    }
    if (typeof candidate.version === "string" && !parseVersion(candidate.version)) {
      issues.push(error(`${operationPath}.version`, "invalid_value", "Sync operation version must be semantic versioning."));
    }
    if (type && seen.has(type)) issues.push(error(`${operationPath}.type`, "duplicate", `Duplicate sync operation type: ${type}.`));
    if (type) seen.add(type);
    if (!Array.isArray(candidate.executionKinds)
      || candidate.executionKinds.length === 0
      || candidate.executionKinds.some((kind) => kind !== "http" && kind !== "graphql")) {
      issues.push(error(`${operationPath}.executionKinds`, "array_required", "At least one sync execution kind is required."));
    }
    if (!Array.isArray(candidate.targets)
      || candidate.targets.length === 0
      || candidate.targets.some((target) => typeof target !== "string" || !/^[a-z0-9][a-z0-9._-]+$/.test(target))) {
      issues.push(error(`${operationPath}.targets`, "array_required", "At least one named sync execution target is required."));
    }
    if (Array.isArray(candidate.executionKinds) && candidate.executionKinds.includes("http")) {
      const allowedMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
      if (!Array.isArray(candidate.httpMethods)
        || candidate.httpMethods.length === 0
        || candidate.httpMethods.some((method) => !allowedMethods.includes(String(method)))) {
        issues.push(error(`${operationPath}.httpMethods`, "array_required", "HTTP sync operations require at least one allowed method."));
      }
      if (!Array.isArray(candidate.httpPaths)
        || candidate.httpPaths.length === 0
        || candidate.httpPaths.some((pathValue) => typeof pathValue !== "string" || !pathValue.startsWith("/"))) {
        issues.push(error(`${operationPath}.httpPaths`, "array_required", "HTTP sync operations require at least one absolute-path reference."));
      }
      if (Array.isArray(candidate.httpMethods)) {
        const hasUnsafeMethod = candidate.httpMethods.some((method) => method !== "GET" && method !== "HEAD");
        const hasReadMethod = candidate.httpMethods.some((method) => method === "GET" || method === "HEAD");
        if (candidate.safety === "read" && hasUnsafeMethod) {
          issues.push(error(`${operationPath}.httpMethods`, "unsafe_method", "Read sync operations may declare only GET or HEAD."));
        }
        if (candidate.safety !== "read" && hasReadMethod) {
          issues.push(error(`${operationPath}.httpMethods`, "unsafe_method", "Write sync operations may not declare GET or HEAD."));
        }
      }
    }
    if (Array.isArray(candidate.executionKinds)
      && candidate.executionKinds.includes("graphql")
      && (!Array.isArray(candidate.graphqlOperationNames)
        || candidate.graphqlOperationNames.length === 0
        || candidate.graphqlOperationNames.some((name) => typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))) {
      issues.push(error(`${operationPath}.graphqlOperationNames`, "array_required", "GraphQL sync operations require at least one named operation."));
    }
    if (!["read", "idempotent-write", "destructive"].includes(String(candidate.safety))) {
      issues.push(error(`${operationPath}.safety`, "invalid_value", "Unknown sync safety classification."));
    }
    for (const key of ["automaticReplay", "requiresForeground", "requiresConfirmation"]) {
      if (typeof candidate[key] !== "boolean") {
        issues.push(error(`${operationPath}.${key}`, "boolean_required", `${key} must be a boolean.`));
      }
    }
    if (candidate.automaticReplay === false && candidate.requiresForeground !== true) {
      issues.push(error(operationPath, "unsafe_replay_policy", "Operations that disable automatic replay must require foreground execution."));
    }
    if (candidate.safety === "destructive" && (
      candidate.automaticReplay !== false
      || candidate.requiresForeground !== true
      || candidate.requiresConfirmation !== true
    )) {
      issues.push(error(operationPath, "unsafe_replay_policy", "Destructive sync operations must disable automatic replay and require foreground confirmation."));
    }
  });
}

function validateOperationsCapability(configuration: unknown, path: string, issues: ValidationIssue[]): void {
  if (!isJsonObject(configuration)) {
    issues.push(error(path, "object_required", "operations configuration must be an object."));
    return;
  }
  for (const key of [
    "target",
    "realtimeTarget",
    "submitOperationName",
    "getOperationName",
    "listOperationName",
    "streamOperationName",
  ]) {
    requiredString(configuration, key, path, issues);
  }
  for (const key of ["submitOperationName", "getOperationName", "listOperationName", "streamOperationName", "watchOperationsName", "cancelOperationName", "retryOperationName"]) {
    const candidate = configuration[key];
    if (candidate !== undefined && (typeof candidate !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate))) {
      issues.push(error(`${path}.${key}`, "invalid_value", `${key} must be a named GraphQL operation.`));
    }
  }
  if (configuration.maxWatchItems !== undefined && (
    typeof configuration.maxWatchItems !== "number"
    || !Number.isInteger(configuration.maxWatchItems)
    || configuration.maxWatchItems < 1
    || configuration.maxWatchItems > 500
  )) {
    issues.push(error(`${path}.maxWatchItems`, "invalid_value", "maxWatchItems must be an integer from 1 through 500."));
  }
  if (!Array.isArray(configuration.operations) || configuration.operations.length === 0) {
    issues.push(error(`${path}.operations`, "array_required", "At least one durable operation declaration is required."));
    return;
  }
  const priorities = new Set(["urgent", "high", "normal", "low", "bulk"]);
  const safetyValues = new Set(["read", "idempotent-write", "destructive"]);
  const seen = new Set<string>();
  configuration.operations.forEach((candidate, index) => {
    const operationPath = `${path}.operations[${index}]`;
    if (!isJsonObject(candidate)) {
      issues.push(error(operationPath, "object_required", "operation declaration must be an object."));
      return;
    }
    for (const key of ["type", "version", "description", "handler", "operation", "safety", "defaultPriority"]) {
      requiredString(candidate, key, operationPath, issues);
    }
    const type = typeof candidate.type === "string" ? candidate.type.trim() : "";
    if (type && !/^[a-z0-9][a-z0-9._-]+$/.test(type)) {
      issues.push(error(`${operationPath}.type`, "invalid_value", "Operation type must use lowercase contract-key characters."));
    }
    if (type && seen.has(type)) issues.push(error(`${operationPath}.type`, "duplicate", `Duplicate durable operation type: ${type}.`));
    if (type) seen.add(type);
    if (typeof candidate.version === "string" && !parseVersion(candidate.version)) {
      issues.push(error(`${operationPath}.version`, "invalid_value", "Operation version must use semantic versioning."));
    }
    if (typeof candidate.handler === "string" && !/^[a-z0-9][a-z0-9._-]+$/.test(candidate.handler)) {
      issues.push(error(`${operationPath}.handler`, "invalid_value", "Operation handler must use lowercase contract-key characters."));
    }
    if (typeof candidate.operation === "string" && !/^[a-z0-9][a-z0-9._-]+$/.test(candidate.operation)) {
      issues.push(error(`${operationPath}.operation`, "invalid_value", "Backend operation must use lowercase contract-key characters."));
    }
    for (const key of ["requestSchema", "resultSchema"]) {
      const schema = candidate[key];
      if (!isJsonObject(schema) || typeof schema.uri !== "string" || !schema.uri.trim()) {
        issues.push(error(`${operationPath}.${key}`, "schema_required", `${key} must reference a schema URI.`));
      }
    }
    if (candidate.progressSchema !== undefined) {
      const schema = candidate.progressSchema;
      if (!isJsonObject(schema) || typeof schema.uri !== "string" || !schema.uri.trim()) {
        issues.push(error(`${operationPath}.progressSchema`, "schema_required", "progressSchema must reference a schema URI."));
      }
    }
    if (!safetyValues.has(String(candidate.safety))) {
      issues.push(error(`${operationPath}.safety`, "invalid_value", "Unknown operation safety classification."));
    }
    if (!priorities.has(String(candidate.defaultPriority))) {
      issues.push(error(`${operationPath}.defaultPriority`, "invalid_value", "Unknown default operation priority."));
    }
    if (!Array.isArray(candidate.allowedPriorities)
      || candidate.allowedPriorities.length === 0
      || candidate.allowedPriorities.some((priority) => !priorities.has(String(priority)))) {
      issues.push(error(`${operationPath}.allowedPriorities`, "array_required", "At least one supported operation priority is required."));
    } else if (!candidate.allowedPriorities.includes(String(candidate.defaultPriority))) {
      issues.push(error(`${operationPath}.defaultPriority`, "invalid_value", "defaultPriority must be included in allowedPriorities."));
    }
    for (const key of ["idempotencyRequired", "offlineEligible", "cancelable", "requiresForeground", "requiresConfirmation"]) {
      if (typeof candidate[key] !== "boolean") {
        issues.push(error(`${operationPath}.${key}`, "boolean_required", `${key} must be a boolean.`));
      }
    }
    for (const key of ["maxPayloadBytes", "maxResultBytes", "defaultTimeoutSeconds", "maxQueueSeconds", "maxAttempts"]) {
      if (typeof candidate[key] !== "number" || !Number.isInteger(candidate[key]) || candidate[key] < 1) {
        issues.push(error(`${operationPath}.${key}`, "positive_integer_required", `${key} must be a positive integer.`));
      }
    }
    for (const key of ["resourceKinds", "tags"]) {
      const values = candidate[key];
      if (values !== undefined && (
        !Array.isArray(values)
        || values.length === 0
        || values.some((value) => typeof value !== "string" || !/^[a-z0-9][a-z0-9._-]+$/.test(value))
      )) {
        issues.push(error(`${operationPath}.${key}`, "invalid_value", `${key} must contain lowercase contract keys.`));
      }
    }
    if (candidate.resultRetentionSeconds !== undefined && (
      typeof candidate.resultRetentionSeconds !== "number"
      || !Number.isInteger(candidate.resultRetentionSeconds)
      || candidate.resultRetentionSeconds < 60
      || candidate.resultRetentionSeconds > 604800
    )) {
      issues.push(error(`${operationPath}.resultRetentionSeconds`, "invalid_value", "Result retention must be between 60 seconds and 7 days."));
    }
    if (candidate.terminalNotification !== undefined) {
      const policy = candidate.terminalNotification;
      const channels = isJsonObject(policy) ? policy.channels : undefined;
      const states = isJsonObject(policy) ? policy.states : undefined;
      if (!Array.isArray(channels) || channels.length === 0 || channels.some((value) => !["in-app", "browser-push"].includes(String(value)))) {
        issues.push(error(`${operationPath}.terminalNotification.channels`, "invalid_value", "At least one supported notification channel is required."));
      }
      if (!Array.isArray(states) || states.length === 0 || states.some((value) => !["succeeded", "failed", "cancelled", "expired", "dead-lettered"].includes(String(value)))) {
        issues.push(error(`${operationPath}.terminalNotification.states`, "invalid_value", "At least one terminal notification state is required."));
      }
    }
    if (candidate.authorization !== undefined) {
      const policy = candidate.authorization;
      if (!isJsonObject(policy) || typeof policy.submitAction !== "string" || !policy.submitAction.trim()) {
        issues.push(error(`${operationPath}.authorization.submitAction`, "invalid_value", "authorization.submitAction is required when authorization policy is declared."));
      } else {
        for (const key of ["viewAction", "cancelAction", "retryAction"]) {
          if (policy[key] !== undefined && (typeof policy[key] !== "string" || !policy[key].trim())) {
            issues.push(error(`${operationPath}.authorization.${key}`, "invalid_value", `${key} must be a non-empty authorization action.`));
          }
        }
      }
    }
    if (candidate.offlineEligible === true && candidate.idempotencyRequired !== true) {
      issues.push(error(operationPath, "unsafe_operation_policy", "Offline-eligible operations must require idempotency."));
    }
    if (candidate.safety === "destructive" && (
      candidate.offlineEligible !== false
      || candidate.requiresForeground !== true
      || candidate.requiresConfirmation !== true
    )) {
      issues.push(error(operationPath, "unsafe_operation_policy", "Destructive durable operations must be foreground-only, confirmed, and ineligible for offline submission."));
    }
  });
}

function parseVersion(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareVersion(left: [number, number, number], right: [number, number, number]): number {
  for (let index = 0; index < left.length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function isContractVersionCompatible(hostVersion: string, range: ContractVersionRange): boolean {
  const host = parseVersion(hostVersion);
  const minimum = parseVersion(range.minimum);
  const maximum = range.maximumExclusive ? parseVersion(range.maximumExclusive) : null;
  if (!host || !minimum || (range.maximumExclusive && !maximum)) return false;
  return compareVersion(host, minimum) >= 0 && (!maximum || compareVersion(host, maximum) < 0);
}

export function validateModuleManifest(value: unknown): ValidationResult<ModuleManifestV1> {
  const issues: ValidationIssue[] = [];
  if (!isJsonObject(value)) return { valid: false, issues: [error("$", "object_required", "Manifest must be an object.")] };

  if (value.kind !== "suncoast.module") issues.push(error("$.kind", "invalid_kind", "kind must be suncoast.module."));
  if (value.manifestVersion !== "1.0") issues.push(error("$.manifestVersion", "unsupported_version", "manifestVersion must be 1.0."));

  const contract = isJsonObject(value.contract) ? value.contract : {};
  if (contract.name !== "@dotcomrow/shell-contract") issues.push(error("$.contract.name", "invalid_contract", "Unexpected contract package name."));
  const supported = isJsonObject(contract.supported) ? contract.supported : {};
  requiredString(supported, "minimum", "$.contract.supported", issues);

  const identity = isJsonObject(value.identity) ? value.identity : {};
  for (const key of ["moduleKey", "displayName", "description", "version", "buildId", "provider"]) {
    requiredString(identity, key, "$.identity", issues);
  }

  const execution = isJsonObject(value.execution) ? value.execution : {};
  for (const key of ["mode", "entry", "exportName", "preload"]) requiredString(execution, key, "$.execution", issues);
  if (!Array.isArray(value.capabilities)) {
    issues.push(error("$.capabilities", "array_required", "capabilities must be an array."));
  } else {
    value.capabilities.forEach((candidate, index) => {
      if (!isJsonObject(candidate)) return;
      if (candidate.name === "sync") validateSyncCapability(candidate.configuration, `$.capabilities[${index}].configuration`, issues);
      if (candidate.name === "operations") validateOperationsCapability(candidate.configuration, `$.capabilities[${index}].configuration`, issues);
    });
  }
  if (!isJsonObject(value.io)) issues.push(error("$.io", "object_required", "io must be an object."));
  if (!isJsonObject(value.offline)) {
    issues.push(error("$.offline", "object_required", "offline must be an object."));
  } else {
    validateCachePolicy(value.offline.cache, "$.offline.cache", issues);
  }
  if (!isJsonObject(value.security)) issues.push(error("$.security", "object_required", "security must be an object."));
  if (!isJsonObject(value.lifecycle)) issues.push(error("$.lifecycle", "object_required", "lifecycle must be an object."));
  if (!isJsonObject(value.observability)) issues.push(error("$.observability", "object_required", "observability must be an object."));

  return issues.some((issue) => issue.severity === "error")
    ? { valid: false, issues }
    : { valid: true, value: value as unknown as ModuleManifestV1, issues };
}

export function validateContentDocument(value: unknown): ValidationResult<ContentDocumentV1> {
  const issues: ValidationIssue[] = [];
  if (!isJsonObject(value)) return { valid: false, issues: [error("$", "object_required", "Content document must be an object.")] };
  if (value.kind !== "suncoast.content-document") issues.push(error("$.kind", "invalid_kind", "kind must be suncoast.content-document."));
  if (value.documentVersion !== "1.0") issues.push(error("$.documentVersion", "unsupported_version", "documentVersion must be 1.0."));
  const identity = isJsonObject(value.identity) ? value.identity : {};
  for (const key of ["appId", "siteKey", "releaseChannel", "slug", "locale", "revision", "contentHash"]) {
    requiredString(identity, key, "$.identity", issues);
  }
  if (!Array.isArray(value.blocks)) issues.push(error("$.blocks", "array_required", "blocks must be an array."));
  if (!isJsonObject(value.cache)) {
    issues.push(error("$.cache", "object_required", "cache must be an object."));
  } else {
    validateCachePolicy(value.cache, "$.cache", issues);
  }
  return issues.length ? { valid: false, issues } : { valid: true, value: value as unknown as ContentDocumentV1, issues };
}

export function validateHtmlTemplateDefinition(value: unknown): ValidationResult<HtmlTemplateDefinitionV1> {
  const issues: ValidationIssue[] = [];
  if (!isJsonObject(value)) return { valid: false, issues: [error("$", "object_required", "Template definition must be an object.")] };
  if (value.kind !== "suncoast.html-template") issues.push(error("$.kind", "invalid_kind", "kind must be suncoast.html-template."));
  if (value.templateVersion !== "1.0") issues.push(error("$.templateVersion", "unsupported_version", "templateVersion must be 1.0."));
  const identity = isJsonObject(value.identity) ? value.identity : {};
  for (const key of ["templateKey", "displayName", "description", "version"]) requiredString(identity, key, "$.identity", issues);
  if (!isJsonObject(value.propsSchema)) issues.push(error("$.propsSchema", "object_required", "propsSchema must be an object."));
  if (!isJsonObject(value.rendering)) issues.push(error("$.rendering", "object_required", "rendering must be an object."));
  return issues.length ? { valid: false, issues } : { valid: true, value: value as unknown as HtmlTemplateDefinitionV1, issues };
}

export function assertValidModuleManifest(value: unknown): asserts value is ModuleManifestV1 {
  const result = validateModuleManifest(value);
  if (!result.valid) {
    throw new TypeError(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
}
