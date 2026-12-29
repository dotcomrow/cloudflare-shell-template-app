const RUNTIME_DESCRIPTOR_KEY = "__suncoastCmsTemplateFunctionRuntime";
const DEFAULT_TIMEOUT_MS = 7_000;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;

type JsonRecord = Record<string, unknown>;

type RuntimeDescriptor = {
  tokenKey: string;
  functionKind: string;
  handlerKey: string;
  functionConfig: JsonRecord;
  outputType?: string;
};

export type TemplateFunctionRuntimeContext = {
  siteKey: string;
  releaseChannel: "preview" | "prod";
  page: JsonRecord;
  authorization?: string;
  browserSubscriptionProof?: string;
  templateHtml?: string;
};

export type TemplateFunctionRuntimeLogDetails = {
  event: string;
  tokenKey?: string;
  functionKind?: string;
  handlerKey?: string;
  durationMs?: number;
  cacheHit?: boolean;
  code?: string;
  status?: number;
};

export type TemplateFunctionRuntimeDependencies = {
  invoke: (payload: JsonRecord) => Promise<unknown>;
  logInfo?: (details: TemplateFunctionRuntimeLogDetails) => void;
  logError?: (details: TemplateFunctionRuntimeLogDetails) => void;
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function normalizeFunctionKind(value: unknown): string | undefined {
  const kind = asNonEmptyString(value)?.toLowerCase();
  return kind && ["runtime", "builtin", "outbound"].includes(kind) ? kind : undefined;
}

export function createTemplateFunctionRuntimeDescriptor(input: {
  tokenKey: string;
  functionKind: string;
  handlerKey: string;
  functionConfig: JsonRecord;
  outputType?: string;
}): JsonRecord | undefined {
  const tokenKey = asNonEmptyString(input.tokenKey);
  const functionKind = normalizeFunctionKind(input.functionKind);
  const handlerKey = asNonEmptyString(input.handlerKey) ?? "";
  if (
    !tokenKey
    || !/^system\.[A-Za-z_][A-Za-z0-9_.-]{0,159}$/.test(tokenKey)
    || !functionKind
    || handlerKey.length > 160
    || (handlerKey && !/^[A-Za-z0-9_.-]+$/.test(handlerKey))
  ) {
    return undefined;
  }
  return {
    [RUNTIME_DESCRIPTOR_KEY]: {
      tokenKey,
      functionKind,
      handlerKey,
      functionConfig: input.functionConfig,
      ...(asNonEmptyString(input.outputType) ? { outputType: input.outputType } : {}),
    },
  };
}

function readDescriptor(value: unknown): RuntimeDescriptor | undefined {
  if (!isRecord(value) || !isRecord(value[RUNTIME_DESCRIPTOR_KEY])) return undefined;
  const raw = value[RUNTIME_DESCRIPTOR_KEY];
  const tokenKey = asNonEmptyString(raw.tokenKey);
  const functionKind = normalizeFunctionKind(raw.functionKind);
  const handlerKey = asNonEmptyString(raw.handlerKey) ?? "";
  if (!tokenKey || !functionKind || !isRecord(raw.functionConfig)) return undefined;
  return {
    tokenKey,
    functionKind,
    handlerKey,
    functionConfig: raw.functionConfig,
    ...(asNonEmptyString(raw.outputType) ? { outputType: asNonEmptyString(raw.outputType) } : {}),
  };
}

function collectDescriptors(value: unknown): RuntimeDescriptor[] {
  const descriptor = readDescriptor(value);
  if (descriptor) return [descriptor];
  if (Array.isArray(value)) return value.flatMap(collectDescriptors);
  if (!isRecord(value)) return [];
  return Object.values(value).flatMap(collectDescriptors);
}

export function findPublicTemplateFunction(system: JsonRecord, template: string, service: string) {
  return collectDescriptors(system).find(descriptor => {
    const outbound = descriptor.functionConfig.outbound;
    return (descriptor.functionKind === "runtime" || descriptor.functionKind === "outbound")
      && descriptor.handlerKey === `outbound.${service}`
      && template.includes(descriptor.tokenKey)
      && isRecord(outbound) && outbound.service === service
      && outbound.authentication === "service";
  });
}

export function templateReferencesTemplateFunctionRuntime(
  template: string,
  system: JsonRecord,
): boolean {
  return collectDescriptors(system).some((descriptor) => template.includes(descriptor.tokenKey));
}

function stableMemoKey(descriptor: RuntimeDescriptor, context: TemplateFunctionRuntimeContext): string {
  return JSON.stringify({
    descriptor,
    siteKey: context.siteKey,
    releaseChannel: context.releaseChannel,
    page: context.page,
    hasAuthorization: Boolean(context.authorization),
    hasBrowserSubscriptionProof: Boolean(context.browserSubscriptionProof),
  });
}

export async function resolveTemplateFunctionRuntimeValues(
  value: unknown,
  context: TemplateFunctionRuntimeContext,
  dependencies: TemplateFunctionRuntimeDependencies,
  memo = new Map<string, Promise<unknown>>(),
): Promise<unknown> {
  const descriptor = readDescriptor(value);
  if (descriptor) {
    if (context.templateHtml !== undefined && !context.templateHtml.includes(descriptor.tokenKey)) {
      return undefined;
    }
    const key = stableMemoKey(descriptor, context);
    let pending = memo.get(key);
    const cacheHit = Boolean(pending);
    const startedAt = Date.now();
    dependencies.logInfo?.({
      event: "template_function_runtime_start",
      tokenKey: descriptor.tokenKey,
      functionKind: descriptor.functionKind,
      handlerKey: descriptor.handlerKey,
      cacheHit,
    });
    if (!pending) {
      pending = dependencies.invoke({
        version: 1,
        ...descriptor,
        context: {
          siteKey: context.siteKey,
          releaseChannel: context.releaseChannel,
          now: new Date().toISOString(),
          page: context.page,
          ...(context.authorization ? { authorization: context.authorization } : {}),
          ...(context.browserSubscriptionProof
            ? { browserSubscriptionProof: context.browserSubscriptionProof }
            : {}),
        },
      });
      memo.set(key, pending);
    }
    try {
      const result = await pending;
      dependencies.logInfo?.({
        event: "template_function_runtime_success",
        tokenKey: descriptor.tokenKey,
        functionKind: descriptor.functionKind,
        handlerKey: descriptor.handlerKey,
        cacheHit,
        durationMs: Date.now() - startedAt,
      });
      return result;
    } catch (error) {
      dependencies.logError?.({
        event: "template_function_runtime_failed",
        tokenKey: descriptor.tokenKey,
        functionKind: descriptor.functionKind,
        handlerKey: descriptor.handlerKey,
        cacheHit,
        durationMs: Date.now() - startedAt,
        code: error instanceof Error ? error.message : "runtime_failed",
      });
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => resolveTemplateFunctionRuntimeValues(
      item,
      context,
      dependencies,
      memo,
    )));
  }
  if (!isRecord(value)) return value;
  const entries = await Promise.all(Object.entries(value).map(async ([key, child]) => [
    key,
    await resolveTemplateFunctionRuntimeValues(child, context, dependencies, memo),
  ] as const));
  return Object.fromEntries(entries);
}

async function readBoundedJson(response: Response, maximumBytes: number): Promise<JsonRecord> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await response.body?.cancel();
    throw new Error("runtime_response_too_large");
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > maximumBytes) {
    throw new Error("runtime_response_too_large");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new Error("runtime_invalid_json");
  }
  if (!isRecord(payload)) throw new Error("runtime_invalid_response");
  return payload;
}

export async function invokeTemplateFunctionRuntime(
  binding: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> },
  payload: JsonRecord,
  options: { timeoutMs?: number; maxResponseBytes?: number } = {},
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maximumBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await binding.fetch("https://ssr-functions.internal/v1/resolve", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
    const result = await readBoundedJson(response, maximumBytes);
    if (!response.ok || result.ok !== true) {
      throw new Error(asNonEmptyString(result.error) ?? `runtime_http_${response.status}`);
    }
    return result.isUndefined === true ? undefined : result.value;
  } finally {
    clearTimeout(timeout);
  }
}
