import type { D1Database } from "../src/lib/cms/directus/types";

const DISCOVERY_PATHS = ["/llms.txt", "/.well-known/ard.json"] as const;
const CATALOG_ALIAS = "/.well-known/ai-catalog.json";
const MAX_SNAPSHOT_AGE_MS = 30 * 60_000;
const CACHE_CONTROL = "public, max-age=60";
const TABLE = `CREATE TABLE IF NOT EXISTS public_discovery_cache (
  cache_key TEXT PRIMARY KEY, body TEXT NOT NULL, content_type TEXT NOT NULL,
  link TEXT, status INTEGER NOT NULL, fetched_at INTEGER NOT NULL
)`;

type Bindings = { CACHE?: D1Database; APP_PUBLIC_DISCOVERY_ORIGIN?: string };
type FetchDocument = (request: Request) => Promise<Response>;
type EdgeCache = Pick<Cache, "match" | "put" | "delete">;
type Snapshot = { body: string; content_type: string; link: string | null; status: number; fetched_at: number };

function cacheKey(url: URL): string {
  return `${url.href}?discovery-cache=v2`;
}

function deliver(response: Response, method: string, source: string): Response {
  const headers = new Headers(response.headers);
  headers.set("x-suncoast-discovery-cache", source);
  return new Response(method === "HEAD" ? null : response.body, { status: response.status, headers });
}

function snapshotResponse(snapshot: Snapshot): Response {
  return new Response(snapshot.body, {
    status: snapshot.status,
    headers: {
      "content-type": snapshot.content_type,
      "cache-control": CACHE_CONTROL,
      "cdn-cache-control": CACHE_CONTROL,
      "cloudflare-cdn-cache-control": CACHE_CONTROL,
      "x-content-type-options": "nosniff",
      ...(snapshot.link ? { link: snapshot.link } : {}),
    },
  });
}

async function readSnapshot(db: D1Database, key: string): Promise<Snapshot | null> {
  return db.prepare(`SELECT body, content_type, link, status, fetched_at FROM public_discovery_cache WHERE cache_key = ?1`)
    .bind(key).first<Snapshot>().catch(() => null);
}

async function refresh(db: D1Database, url: URL, fetchDocument: FetchDocument) {
  const fetchedAt = Date.now();
  // OpenNext derives its server request URL from the Host header.
  const response = await fetchDocument(new Request(url, { headers: {
    host: url.host, "x-forwarded-host": url.host, "x-forwarded-proto": "https",
  } }));
  const contentType = response.headers.get("content-type") ?? "";
  const expectedType = url.pathname === "/llms.txt" ? "text/plain" : "application/ai-catalog+json";
  const missingType = url.pathname === "/llms.txt" ? "text/plain" : "application/json";
  // A 404 is an authoritative publication opt-out. Keep existing content on transient errors.
  if (response.status !== 200 && response.status !== 404) return { response, stored: false };
  if (response.headers.has("set-cookie") || response.headers.get("x-suncoast-discovery-origin") !== url.origin
    || contentType.split(";")[0] !== (response.ok ? expectedType : missingType)) {
    await response.body?.cancel();
    return { response: new Response(null, { status: 503, headers: { "cache-control": "no-store" } }), stored: false };
  }

  const body = await response.clone().text();
  if (!body || body.length > 1_000_000) return { response, stored: false };
  const snapshot = {
    body, content_type: contentType, link: response.headers.get("link"), status: response.status, fetched_at: fetchedAt,
  };
  try {
    await db.prepare(TABLE).run();
    await db.prepare(`INSERT INTO public_discovery_cache (cache_key, body, content_type, link, status, fetched_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (cache_key) DO UPDATE SET
      body = excluded.body, content_type = excluded.content_type, link = excluded.link,
      status = excluded.status, fetched_at = excluded.fetched_at
      WHERE public_discovery_cache.fetched_at <= excluded.fetched_at`)
      .bind(cacheKey(url), body, contentType, snapshot.link, snapshot.status, fetchedAt).run();
  } catch {
    console.warn("[public-discovery] snapshot write failed");
    return { response, stored: false };
  }
  await response.body?.cancel();
  return { response: snapshotResponse(snapshot), stored: true };
}

export async function serveCachedPublicDiscovery(
  request: Request, env: Bindings, fetchDocument: FetchDocument, edge: EdgeCache,
  waitUntil: (work: Promise<unknown>) => void,
): Promise<Response | undefined> {
  const requestUrl = new URL(request.url);
  const path = requestUrl.pathname === CATALOG_ALIAS ? "/.well-known/ard.json" : requestUrl.pathname;
  if (!env.CACHE || requestUrl.origin !== env.APP_PUBLIC_DISCOVERY_ORIGIN || requestUrl.protocol !== "https:"
    || (request.method !== "GET" && request.method !== "HEAD") || !DISCOVERY_PATHS.some(candidate => candidate === path)) return;

  // Both aliases use the same public snapshot. Never forward visitor headers, cookies, or query parameters.
  const url = new URL(path, requestUrl.origin);
  const key = cacheKey(url);
  const cached = await edge.match(key).catch(() => undefined);
  if (cached) return deliver(cached, request.method, "edge");

  const snapshot = await readSnapshot(env.CACHE, key);
  const usable = snapshot && Date.now() - snapshot.fetched_at < MAX_SNAPSHOT_AGE_MS;
  const { response, stored } = usable
    ? { response: snapshotResponse(snapshot), stored: true }
    : await refresh(env.CACHE, url, fetchDocument);
  if (response.ok && stored) {
    waitUntil(edge.put(key, response.clone()).catch(() => undefined));
  }
  return deliver(response, request.method, usable ? "snapshot" : "origin");
}

export async function refreshPublicDiscovery(env: Bindings, fetchDocument: FetchDocument, edge: EdgeCache): Promise<void> {
  const { CACHE: db, APP_PUBLIC_DISCOVERY_ORIGIN: origin } = env;
  if (!db || !origin) return;
  await Promise.allSettled(DISCOVERY_PATHS.map(async (path) => {
    const url = new URL(path, origin);
    const { response, stored } = await refresh(db, url, fetchDocument);
    if (stored) await edge.delete(cacheKey(url));
    await response.body?.cancel();
  }));
}
