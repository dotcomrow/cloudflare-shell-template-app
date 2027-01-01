import { SHARED_HTML_ENROLLMENT_HEADER } from "../src/lib/cms/public-document-enrollment";
import type { D1Database } from "../src/lib/cms/directus/types";
import { hasRecentPublicHtmlRender, SHARED_RENDER_TIME_HEADER } from "./public-html-edge-cache";

export const PUBLIC_HTML_REFRESH_WINDOW_MS = 6 * 60_000;
export const PUBLIC_HTML_CACHE_SOURCE_HEADER = "X-Suncoast-Public-HTML-Cache";
const SNAPSHOT_RETENTION_MS = 24 * 60 * 60_000;

const TABLE = `CREATE TABLE IF NOT EXISTS public_html_cache_snapshots (
  cache_key TEXT PRIMARY KEY, body TEXT NOT NULL, headers TEXT NOT NULL, rendered_at INTEGER NOT NULL
)`;

type Bindings = { CACHE?: D1Database; APP_BUILD_VERSION?: string };
type DocumentScope = { host: string; language: string; revision: string };
type Snapshot = { body: string; headers: string };

function snapshotKey(request: Request, build: string, scope: DocumentScope): string | undefined {
  const url = new URL(request.url);
  if (url.search || url.hostname !== scope.host || request.method !== "GET") return;
  return JSON.stringify([build, scope.host, url.pathname, scope.language, scope.revision]);
}

export async function preparePublicHtmlSnapshots(db: D1Database): Promise<void> {
  await db.prepare(TABLE).run();
  await db.prepare("DELETE FROM public_html_cache_snapshots WHERE rendered_at < ?1")
    .bind(Date.now() - SNAPSHOT_RETENTION_MS).run();
}

export async function readPublicHtmlSnapshot(
  env: Bindings,
  request: Request,
  scope: DocumentScope,
  minimumRenderTime = Date.now() - PUBLIC_HTML_REFRESH_WINDOW_MS,
): Promise<Response | undefined> {
  if (!env.CACHE || !env.APP_BUILD_VERSION) return;
  const key = snapshotKey(request, env.APP_BUILD_VERSION, scope);
  if (!key) return;
  try {
    const entry = await env.CACHE.prepare(
      "SELECT body, headers FROM public_html_cache_snapshots WHERE cache_key = ?1 AND rendered_at >= ?2",
    ).bind(key, minimumRenderTime).first<Snapshot>();
    if (!entry) return;
    const headers = new Headers(JSON.parse(entry.headers));
    headers.set(PUBLIC_HTML_CACHE_SOURCE_HEADER, "snapshot");
    return new Response(entry.body, { headers });
  } catch {
    // Cache storage is optional for requests. The usual edge and origin paths remain available.
    return;
  }
}

export async function writePublicHtmlSnapshot(
  env: Bindings,
  request: Request,
  scope: DocumentScope,
  response: Response,
  minimumRenderTime: number,
): Promise<boolean> {
  if (!env.CACHE || !env.APP_BUILD_VERSION || !hasRecentPublicHtmlRender(response, minimumRenderTime) ||
      response.status !== 200 || !response.headers.has(SHARED_HTML_ENROLLMENT_HEADER) ||
      response.headers.has("Set-Cookie")) return false;
  const key = snapshotKey(request, env.APP_BUILD_VERSION, scope);
  if (!key) return false;

  // The shared renderer already bounded and checked this HTML. Store its CSP
  // with the matching document so the nonce and Trusted Types rules still apply.
  const headers = new Headers(response.headers);
  for (const name of ["Age", "Content-Encoding", "Content-Length", "CF-Cache-Status", "ETag", "Last-Modified"]) {
    headers.delete(name);
  }
  const body = await response.text();
  await env.CACHE.prepare(`INSERT INTO public_html_cache_snapshots (cache_key, body, headers, rendered_at)
    VALUES (?1, ?2, ?3, ?4) ON CONFLICT (cache_key) DO UPDATE SET
    body = excluded.body, headers = excluded.headers, rendered_at = excluded.rendered_at
    WHERE public_html_cache_snapshots.rendered_at < excluded.rendered_at`)
    .bind(key, body, JSON.stringify([...headers]), Number(headers.get(SHARED_RENDER_TIME_HEADER))).run();
  return true;
}
