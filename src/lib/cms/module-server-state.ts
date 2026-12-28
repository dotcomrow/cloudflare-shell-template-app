import { decodeModuleProps, encodeModuleProps } from "./modules/contract";
import { BROWSER_ENROLLMENT_SLOT, BROWSER_ENROLLMENT_TOKEN } from "./public-document-enrollment";
import {
  resolveTemplateFunctionRuntimeValues,
  type TemplateFunctionRuntimeContext,
  type TemplateFunctionRuntimeDependencies,
} from "./template-function-runtime";

const BINDINGS_KEY = "__serverStateBindings";
const FUNCTIONS_KEY = "__serverStateFunctions";
const MODULE_PROPS_PATTERN = /data-cms-module-props="([^"]*)"/g;
const TARGET_PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/;
const TOKEN_PATTERN = /^system\.[A-Za-z_][A-Za-z0-9_.-]{0,159}$/;
const BLOCKED_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_BINDINGS = 16;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBindings(value: unknown): Array<[string, string]> {
  if (!isRecord(value)) return [];
  return Object.entries(value)
    .filter((entry): entry is [string, string] => {
      const [path, token] = entry;
      const segments = path.split(".");
      return typeof token === "string"
        && TARGET_PATH_PATTERN.test(path)
        && !segments.some((segment) => BLOCKED_PATH_SEGMENTS.has(segment))
        && TOKEN_PATTERN.test(token);
    })
    .slice(0, MAX_BINDINGS);
}

function lookupSystemToken(system: JsonRecord, token: string): unknown {
  const segments = token.split(".").slice(1);
  let current: unknown = system;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function setNestedValue(target: JsonRecord, path: string, value: unknown): void {
  const segments = path.split(".");
  let current = target;
  segments.forEach((segment, index) => {
    if (index === segments.length - 1) {
      current[segment] = value;
      return;
    }
    const child = current[segment];
    if (!isRecord(child)) current[segment] = {};
    current = current[segment] as JsonRecord;
  });
}

export function attachModuleServerStateDescriptors(
  rawProps: JsonRecord,
  system: JsonRecord,
): JsonRecord {
  const props = { ...rawProps };
  const bindings = readBindings(props[BINDINGS_KEY]);
  if (bindings.length === 0) return props;
  const functions = Object.fromEntries(bindings.flatMap(([path, token]) => {
    const descriptor = lookupSystemToken(system, token);
    return descriptor === undefined ? [] : [[path, descriptor]];
  }));
  return Object.keys(functions).length > 0
    ? { ...props, [FUNCTIONS_KEY]: functions }
    : props;
}

export async function renderRequestContextModuleState(
  html: string,
  context: TemplateFunctionRuntimeContext,
  dependencies: TemplateFunctionRuntimeDependencies,
  { sharedDocument = false }: { sharedDocument?: boolean } = {},
): Promise<string> {
  if (!html.includes(BINDINGS_KEY) && !html.includes(encodeURIComponent(BINDINGS_KEY))) {
    return html;
  }
  const matches = [...html.matchAll(new RegExp(MODULE_PROPS_PATTERN.source, "g"))];
  if (matches.length === 0) return html;
  const memo = new Map<string, Promise<unknown>>();
  const replacements = await Promise.all(matches.map(async (match) => {
    const props = decodeModuleProps(match[1]);
    const bindings = readBindings(props[BINDINGS_KEY]);
    const functions = isRecord(props[FUNCTIONS_KEY]) ? props[FUNCTIONS_KEY] : {};
    delete props[BINDINGS_KEY];
    delete props[FUNCTIONS_KEY];
    for (const [path, token] of bindings) {
      const descriptor = functions[path];
      if (descriptor === undefined) continue;
      if (token === BROWSER_ENROLLMENT_TOKEN && sharedDocument) {
        setNestedValue(props, path, BROWSER_ENROLLMENT_SLOT);
        continue;
      }
      const value = await resolveTemplateFunctionRuntimeValues(
        descriptor,
        context,
        dependencies,
        memo,
      );
      if (value !== undefined) setNestedValue(props, path, value);
    }
    return `data-cms-module-props="${encodeModuleProps(props)}"`;
  }));
  let rendered = "";
  let cursor = 0;
  matches.forEach((match, index) => {
    const matchIndex = match.index ?? cursor;
    rendered += html.slice(cursor, matchIndex) + replacements[index];
    cursor = matchIndex + match[0].length;
  });
  return rendered + html.slice(cursor);
}
