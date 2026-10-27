"use client";

import {
  contractFailure,
  contractSuccess,
  isJsonValue,
} from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  CachePolicy,
  ContractCallOptions,
  ContractErrorCode,
  ContractResult,
  JsonValue,
  ShellServices,
} from "@dotcomrow/shell-contract";

const CACHE_PREFIX = "suncoast-contract-v1";
const CACHE_PATH_PREFIX = "/__shell-contract-cache__/";
const MAX_TAGS = 32;
const MAX_TAG_LENGTH = 128;
const DEFAULT_MAX_ENTRIES = 250;
const MAX_ENTRIES = 1_000;

type PersistedCacheClassification = "public" | "private";

interface CacheOwner {
  subject: string;
  tenant: string;
  session: string;
}

interface CacheMetadata {
  classification: PersistedCacheClassification;
  strategy: CachePolicy["strategy"];
  expiresAt: number;
  staleUntil: number;
  lastAccessedAt: number;
  tags: string[];
}

export interface CreateShellCacheServiceInput {
  signal: AbortSignal;
  scope: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
    locale: string;
    moduleKey: string;
  };
  getAuthSnapshot(): AuthSnapshot;
  subscribeAuth(listener: (snapshot: AuthSnapshot) => void): () => void;
}

function failure<T>(code: ContractErrorCode, message: string): ContractResult<T> {
  return contractFailure({ code, message, retryable: false });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cacheError<T>(error: unknown): ContractResult<T> {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "QuotaExceededError") return failure("QUOTA_EXCEEDED", errorMessage(error));
  if (name === "AbortError") return failure("ABORTED", errorMessage(error));
  return failure("UNKNOWN", errorMessage(error));
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function encoded(parts: string[]): string {
  return parts.map((part) => encodeURIComponent(part || "default")).join(":");
}

function tenantFromSnapshot(snapshot: AuthSnapshot): string {
  const profile = snapshot.profile ?? {};
  for (const key of ["tenant", "tenantId", "tenant_id", "organization", "organizationId", "organization_id"]) {
    const value = asString(profile[key]);
    if (value) return value;
  }
  return "default";
}

function ownerFromSnapshot(snapshot: AuthSnapshot): CacheOwner {
  return {
    subject: snapshot.subject ?? "anonymous",
    tenant: tenantFromSnapshot(snapshot),
    session: asString(snapshot.sessionId) || asString(snapshot.expiresAt) || snapshot.status,
  };
}

function baseCacheName(input: CreateShellCacheServiceInput): string {
  return encoded([
    CACHE_PREFIX,
    input.scope.appId,
    input.scope.siteKey,
    input.scope.releaseChannel,
    input.scope.locale,
    input.scope.moduleKey,
  ]);
}

function publicCacheName(input: CreateShellCacheServiceInput): string {
  return `${baseCacheName(input)}:public`;
}

function legacyPublicCacheName(input: CreateShellCacheServiceInput): string {
  return `${CACHE_PREFIX}:${input.scope.appId}:${input.scope.siteKey}:${input.scope.releaseChannel}:${input.scope.moduleKey}`;
}

function privateCacheName(input: CreateShellCacheServiceInput, owner: CacheOwner): string {
  return `${baseCacheName(input)}:private:${encoded([owner.tenant, owner.subject, owner.session])}`;
}

function requestFor(namespace: string, key: string): Request {
  return new Request(
    `${window.location.origin}${CACHE_PATH_PREFIX}${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`,
  );
}

function namespacePath(namespace: string): string {
  return `${CACHE_PATH_PREFIX}${encodeURIComponent(namespace)}/`;
}

function operationAborted(input: CreateShellCacheServiceInput, options?: ContractCallOptions): boolean {
  return input.signal.aborted || options?.signal?.aborted === true;
}

function normalizeTags(tags: string[] | undefined): ContractResult<string[]> {
  if (!tags) return contractSuccess([]);
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) {
    return failure("INVALID_INPUT", "Cache tags must be an array of strings.");
  }
  const normalized = Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean))).sort();
  if (normalized.length > MAX_TAGS) {
    return failure("INVALID_INPUT", `Cache policy supports at most ${MAX_TAGS} tags.`);
  }
  if (normalized.some((tag) => tag.length > MAX_TAG_LENGTH)) {
    return failure("INVALID_INPUT", `Cache tags cannot exceed ${MAX_TAG_LENGTH} characters.`);
  }
  return contractSuccess(normalized);
}

function encodeTags(tags: string[]): string {
  return tags.map(encodeURIComponent).join(",");
}

function decodeTags(value: string | null): string[] {
  if (!value) return [];
  try {
    return value.split(",").filter(Boolean).map(decodeURIComponent);
  } catch {
    return [];
  }
}

function metadataFromResponse(response: Response): CacheMetadata {
  const classification = response.headers.get("x-shell-cache-classification") === "private"
    ? "private"
    : "public";
  const strategy = response.headers.get("x-shell-cache-strategy") as CachePolicy["strategy"] | null;
  return {
    classification,
    strategy: strategy === "cache-first" || strategy === "network-first" || strategy === "stale-while-revalidate"
      ? strategy
      : "cache-first",
    expiresAt: Number(response.headers.get("x-shell-cache-expires-at") || "0"),
    staleUntil: Number(response.headers.get("x-shell-cache-stale-until") || "0"),
    lastAccessedAt: Number(response.headers.get("x-shell-cache-last-accessed-at") || "0"),
    tags: decodeTags(response.headers.get("x-shell-cache-tags")),
  };
}

function responseFor(value: JsonValue, policy: CachePolicy, tags: string[], now = Date.now()): Response {
  const maxAgeMs = (policy.maxAgeSeconds ?? 0) * 1_000;
  const staleMs = policy.strategy === "stale-while-revalidate"
    ? (policy.staleWhileRevalidateSeconds ?? 0) * 1_000
    : 0;
  const expiresAt = maxAgeMs > 0 ? now + maxAgeMs : 0;
  const staleUntil = expiresAt > 0 && staleMs > 0 ? expiresAt + staleMs : expiresAt;
  return new Response(JSON.stringify(value), {
    headers: {
      "content-type": "application/json",
      "x-shell-cache-classification": policy.classification,
      "x-shell-cache-strategy": policy.strategy,
      "x-shell-cache-created-at": String(now),
      "x-shell-cache-last-accessed-at": String(now),
      "x-shell-cache-expires-at": String(expiresAt),
      "x-shell-cache-stale-until": String(staleUntil),
      "x-shell-cache-tags": encodeTags(tags),
    },
  });
}

function validatePolicy(policy: CachePolicy): ContractResult<void> {
  if (!["public", "private", "sensitive"].includes(policy.classification)) {
    return failure("INVALID_INPUT", "Cache policy has an unknown classification.");
  }
  if (!["network-only", "cache-first", "network-first", "stale-while-revalidate"].includes(policy.strategy)) {
    return failure("INVALID_INPUT", "Cache policy has an unknown strategy.");
  }
  if (policy.strategy === "network-only") {
    return failure("INVALID_INPUT", "Network-only data cannot be persisted in shell cache storage.");
  }
  if (policy.classification === "sensitive") {
    return failure("AUTHORIZATION_DENIED", "Sensitive data is network-only and cannot be persisted in shell cache storage.");
  }
  if (policy.classification === "private" && policy.purgeOnSignOut === false) {
    return failure("INVALID_INPUT", "Private cache entries must be purged when authentication changes.");
  }
  for (const [name, value] of [
    ["maxAgeSeconds", policy.maxAgeSeconds],
    ["staleWhileRevalidateSeconds", policy.staleWhileRevalidateSeconds],
  ] as const) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      return failure("INVALID_INPUT", `Cache ${name} must be a non-negative number.`);
    }
  }
  if (policy.maxEntries !== undefined && (!Number.isInteger(policy.maxEntries) || policy.maxEntries < 1)) {
    return failure("INVALID_INPUT", "Cache maxEntries must be a positive integer.");
  }
  const allowedVariation = new Set(["app", "site", "channel", "locale", "tenant", "user"]);
  if (policy.varyBy !== undefined && (
    !Array.isArray(policy.varyBy)
    || policy.varyBy.some((dimension) => !allowedVariation.has(dimension))
    || new Set(policy.varyBy).size !== policy.varyBy.length
  )) {
    return failure("INVALID_INPUT", "Cache varyBy contains an unknown or duplicate dimension.");
  }
  return contractSuccess(undefined);
}

function responseIsUsable(metadata: CacheMetadata, now = Date.now()): boolean {
  if (!metadata.expiresAt) return true;
  if (metadata.expiresAt > now) return true;
  return metadata.strategy === "stale-while-revalidate" && metadata.staleUntil > now;
}

async function touchAndRead<T extends JsonValue>(
  cache: Cache,
  request: Request,
  response: Response,
): Promise<T> {
  const text = await response.text();
  const headers = new Headers(response.headers);
  headers.set("x-shell-cache-last-accessed-at", String(Date.now()));
  await cache.put(request, new Response(text, { status: response.status, statusText: response.statusText, headers }));
  return JSON.parse(text) as T;
}

async function enforceMaxEntries(cache: Cache, namespace: string, maximum: number): Promise<void> {
  const keys = (await cache.keys()).filter((request) => new URL(request.url).pathname.startsWith(namespacePath(namespace)));
  if (keys.length <= maximum) return;
  const candidates = await Promise.all(keys.map(async (request) => {
    const response = await cache.match(request);
    const metadata = response ? metadataFromResponse(response) : null;
    return { request, lastAccessedAt: metadata?.lastAccessedAt ?? 0 };
  }));
  candidates.sort((left, right) => left.lastAccessedAt - right.lastAccessedAt || left.request.url.localeCompare(right.request.url));
  await Promise.all(candidates.slice(0, candidates.length - maximum).map(({ request }) => cache.delete(request)));
}

async function invalidateCache(
  cache: Cache,
  namespace: string,
  selector?: { key?: string; tags?: string[] },
): Promise<number> {
  const requestedTags = new Set((selector?.tags ?? []).map((tag) => tag.trim()).filter(Boolean));
  if (selector?.key && requestedTags.size === 0) {
    return await cache.delete(requestFor(namespace, selector.key)) ? 1 : 0;
  }
  const keys = (await cache.keys()).filter((request) => {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(namespacePath(namespace))) return false;
    if (!selector?.key) return true;
    return request.url === requestFor(namespace, selector.key).url;
  });
  let deleted = 0;
  for (const request of keys) {
    if (requestedTags.size > 0) {
      const response = await cache.match(request);
      const entryTags = new Set(response ? metadataFromResponse(response).tags : []);
      if (![...requestedTags].some((tag) => entryTags.has(tag))) continue;
    }
    if (await cache.delete(request)) deleted += 1;
  }
  return deleted;
}

export function shellCacheSupported(): boolean {
  return typeof window !== "undefined" && "caches" in window;
}

export function createShellCacheService(input: CreateShellCacheServiceInput): ShellServices["cache"] {
  let activeOwner = ownerFromSnapshot(input.getAuthSnapshot());
  if (shellCacheSupported()) void caches.delete(legacyPublicCacheName(input)).catch(() => undefined);
  const unsubscribeAuth = input.subscribeAuth((snapshot) => {
    const nextOwner = ownerFromSnapshot(snapshot);
    if (nextOwner.subject === activeOwner.subject
      && nextOwner.tenant === activeOwner.tenant
      && nextOwner.session === activeOwner.session) return;
    const previousCacheName = privateCacheName(input, activeOwner);
    activeOwner = nextOwner;
    if (shellCacheSupported()) void caches.delete(previousCacheName).catch(() => undefined);
  });
  input.signal.addEventListener("abort", unsubscribeAuth, { once: true });

  return {
    async match<T extends JsonValue>(namespace: string, key: string, options?: ContractCallOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", `Cache lookup aborted for ${namespace}/${key}.`);
      if (!shellCacheSupported()) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      if (!namespace.trim() || !key.trim()) return failure("INVALID_INPUT", "Cache namespace and key are required.");
      const owner = activeOwner;
      try {
        const targets = [privateCacheName(input, owner), publicCacheName(input)];
        for (const cacheName of targets) {
          const cache = await caches.open(cacheName);
          const request = requestFor(namespace, key);
          const response = await cache.match(request);
          if (!response) continue;
          const metadata = metadataFromResponse(response);
          if (!responseIsUsable(metadata)) {
            await cache.delete(request);
            continue;
          }
          if (activeOwner.subject !== owner.subject
            || activeOwner.tenant !== owner.tenant
            || activeOwner.session !== owner.session) {
            return failure("ABORTED", "Cache identity changed during the lookup.");
          }
          const value = await touchAndRead<T>(cache, request, response);
          if (metadata.classification === "private" && (
            activeOwner.subject !== owner.subject
            || activeOwner.tenant !== owner.tenant
            || activeOwner.session !== owner.session
          )) {
            await caches.delete(cacheName);
            return failure("ABORTED", "Cache identity changed during the lookup.");
          }
          return contractSuccess(value);
        }
        return contractSuccess(null);
      } catch (error) {
        return cacheError(error);
      }
    },
    async put<T extends JsonValue>(
      namespace: string,
      key: string,
      value: T,
      policy: CachePolicy,
      options?: ContractCallOptions,
    ) {
      if (operationAborted(input, options)) return failure("ABORTED", `Cache write aborted for ${namespace}/${key}.`);
      if (!shellCacheSupported()) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      if (!namespace.trim() || !key.trim() || !isJsonValue(value)) {
        return failure("INVALID_INPUT", "Cache namespace, key, and JSON value are required.");
      }
      const policyResult = validatePolicy(policy);
      if (!policyResult.ok) return policyResult;
      const tagsResult = normalizeTags(policy.tags);
      if (!tagsResult.ok) return tagsResult;
      const snapshot = input.getAuthSnapshot();
      const owner = ownerFromSnapshot(snapshot);
      if (policy.classification === "private" && (snapshot.status !== "authenticated" || owner.subject === "anonymous")) {
        return failure("AUTHENTICATION_REQUIRED", "Private cache entries require an authenticated subject.");
      }
      try {
        const cacheName = policy.classification === "private"
          ? privateCacheName(input, owner)
          : publicCacheName(input);
        const cache = await caches.open(cacheName);
        if (policy.classification === "private" && (
          activeOwner.subject !== owner.subject
          || activeOwner.tenant !== owner.tenant
          || activeOwner.session !== owner.session
        )) {
          return failure("ABORTED", "Cache identity changed during the write.");
        }
        await cache.put(requestFor(namespace, key), responseFor(value, policy, tagsResult.value));
        if (policy.classification === "private" && (
          activeOwner.subject !== owner.subject
          || activeOwner.tenant !== owner.tenant
          || activeOwner.session !== owner.session
        )) {
          await caches.delete(cacheName);
          return failure("ABORTED", "Cache identity changed during the write.");
        }
        await enforceMaxEntries(cache, namespace, Math.min(policy.maxEntries ?? DEFAULT_MAX_ENTRIES, MAX_ENTRIES));
        return contractSuccess(undefined);
      } catch (error) {
        return cacheError(error);
      }
    },
    async invalidate(namespace: string, selector, options?: ContractCallOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", `Cache invalidation aborted for ${namespace}.`);
      if (!shellCacheSupported()) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      if (!namespace.trim()) return failure("INVALID_INPUT", "Cache namespace is required.");
      if (selector?.key !== undefined && !selector.key.trim()) {
        return failure("INVALID_INPUT", "Cache invalidation key cannot be empty.");
      }
      const tagsResult = normalizeTags(selector?.tags);
      if (!tagsResult.ok) return tagsResult;
      const owner = activeOwner;
      try {
        const normalizedSelector = selector
          ? { ...(selector.key ? { key: selector.key } : {}), ...(tagsResult.value.length ? { tags: tagsResult.value } : {}) }
          : undefined;
        const targets = [privateCacheName(input, owner), publicCacheName(input)];
        let deleted = 0;
        for (const cacheName of targets) {
          deleted += await invalidateCache(await caches.open(cacheName), namespace, normalizedSelector);
        }
        return contractSuccess(deleted);
      } catch (error) {
        return cacheError(error);
      }
    },
  };
}
