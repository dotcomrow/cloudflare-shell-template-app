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
  if (!Array.isArray(value.capabilities)) issues.push(error("$.capabilities", "array_required", "capabilities must be an array."));
  if (!isJsonObject(value.io)) issues.push(error("$.io", "object_required", "io must be an object."));
  if (!isJsonObject(value.offline)) issues.push(error("$.offline", "object_required", "offline must be an object."));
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
  if (!isJsonObject(value.cache)) issues.push(error("$.cache", "object_required", "cache must be an object."));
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
