import { WorkerEntrypoint } from "cloudflare:workers";
import openNextWorker from "../.open-next/worker.js";
import { serveFlutterWeb } from "./flutter-web.ts";
import { proxyGraphqlWebSocketUpgrade } from "./graphql-websocket-proxy.ts";
import { refreshPublicDiscovery, serveCachedPublicDiscovery } from "./public-discovery-cache.ts";
import { completePublicDocumentEnrollment, SHARED_HTML_RENDER_HEADER } from "../src/lib/cms/public-document-enrollment.ts";
import {
  guardPublicHtmlResponse,
  hasRecentPublicHtmlRender,
  preparePublicHtmlCacheRequest,
  readPublicDocumentWarmPaths,
  restorePublicHtmlFallback,
} from "./public-html-edge-cache.ts";
import {
  preparePublicHtmlSnapshots,
  PUBLIC_HTML_REFRESH_WINDOW_MS,
  readPublicHtmlSnapshot,
  writePublicHtmlSnapshot,
} from "./public-html-snapshot.ts";

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

async function renderPublicHtml(request, env, ctx, revision) {
  const renderStartedAt = Date.now();
  const headers = new Headers(request.headers);
  headers.set(SHARED_HTML_RENDER_HEADER, "1");
  const response = await openNextWorker.fetch(new Request(request, { headers }), env, ctx);
  return guardPublicHtmlResponse(
    response,
    request,
    revision,
    Number(env.APP_PUBLIC_HTML_EDGE_MIN_STALE_WHILE_REVALIDATE_SECONDS),
    renderStartedAt,
  );
}

export class PublicHtml extends WorkerEntrypoint {
  async fetch(request) {
    const snapshot = await readPublicHtmlSnapshot(this.env, request, this.ctx.props);
    return snapshot ?? renderPublicHtml(request, this.env, this.ctx, this.ctx.props.revision);
  }
}

async function fetchPublicHtml(request, env, ctx) {
  if (!ctx.exports?.PublicHtml) return;
  const document = await preparePublicHtmlCacheRequest(request, env);
  if (!document) return;
  const result = await ctx.exports.PublicHtml({ props: document.props }).fetch(document.request).catch(() => undefined);
  const minimumRenderTime = Date.now() - PUBLIC_HTML_REFRESH_WINDOW_MS;
  if (result && hasRecentPublicHtmlRender(result, minimumRenderTime)) return result;
  const snapshot = await readPublicHtmlSnapshot(env, document.request, document.props, minimumRenderTime);
  if (!snapshot) return result;
  void result?.body?.cancel().catch(() => {});
  return snapshot;
}

async function warmPublicHtml(host, env, ctx) {
  if (!env.CACHE || !env.APP_BUILD_VERSION) throw new Error("Missing shared HTML snapshot configuration");
  await preparePublicHtmlSnapshots(env.CACHE);
  const origin = `https://${host}`;
  const { paths, sitemapComplete } = await readPublicDocumentWarmPaths(
    origin, request => openNextWorker.fetch(request, env, ctx),
  );
  // A render already in progress just before the timer can satisfy the same refresh.
  const minimumRenderTime = Date.now() - 60_000;
  const concurrency = 4;
  const totals = { warm: 0, skipped: 0, failed: 0 };
  const failedPaths = [];

  for (let start = 0; start < paths.length; start += concurrency) {
    const batch = paths.slice(start, start + concurrency);
    const results = await Promise.allSettled(batch.map(async (path) => {
      const request = new Request(new URL(path, origin));
      const document = await preparePublicHtmlCacheRequest(request, env, async (language) => {
        const version = new URL("/api/cache/version", origin);
        version.searchParams.set("slug", path.slice(1));
        version.searchParams.set("language", language);
        const seeded = await openNextWorker.fetch(new Request(version, { headers: { host } }), env, ctx);
        await seeded.arrayBuffer();
      });
      if (!document) return "skipped";
      const response = await renderPublicHtml(document.request, env, ctx, document.props.revision);
      const stored = await writePublicHtmlSnapshot(env, document.request, document.props, response, minimumRenderTime);
      if (!stored) await response.body?.cancel();
      return stored ? "warm" : "failed";
    }));
    for (const [index, result] of results.entries()) {
      const outcome = result.status === "fulfilled" ? result.value : "failed";
      totals[outcome]++;
      if (outcome === "failed") failedPaths.push(batch[index]);
    }
  }

  console.info("Public HTML cache warming", {
    host, pages: paths.length, sitemapComplete, ...totals, failedPaths: failedPaths.slice(0, 10),
  });
  if (!sitemapComplete || totals.failed || !totals.warm) {
    throw new Error("Public HTML cache warming did not verify eligible pages");
  }
}

const shellWorker = {
  ...openNextWorker,

  async scheduled(_event, env, ctx) {
    const discovery = refreshPublicDiscovery(env, request => openNextWorker.fetch(request, env, ctx), caches.default);
    const host = env.APP_PUBLIC_HTML_EDGE_CACHE_HOST;
    if (!host) return discovery;
    await Promise.all([discovery, warmPublicHtml(host, env, ctx)]);
  },

  async fetch(request, env, ctx) {
    if (request.headers.has(SHARED_HTML_RENDER_HEADER)) {
      const headers = new Headers(request.headers);
      headers.delete(SHARED_HTML_RENDER_HEADER);
      request = new Request(request, { headers });
    }
    const discovery = await serveCachedPublicDiscovery(
      request, env, publicRequest => openNextWorker.fetch(publicRequest, env, ctx), caches.default,
      work => ctx.waitUntil(work),
    );
    if (discovery) return discovery;
    const flutterResponse = await serveFlutterWeb(request, env.ASSETS, env.FLUTTER_WEB_ORIGIN, env.APP_AUTH_GATEWAY_URL);
    if (flutterResponse) return flutterResponse;

    const websocketResponse = await proxyGraphqlWebSocketUpgrade(request, env);
    if (websocketResponse) {
      return websocketResponse;
    }
    const publicHtml = await fetchPublicHtml(request, env, ctx);
    if (publicHtml) {
      const complete = await completePublicDocumentEnrollment(
        restorePublicHtmlFallback(publicHtml), request, env.DIRECTUS_CONTENT_RELEASE_CHANNEL, env.SSR_FUNCTIONS,
      ).catch(() => undefined);
      if (complete) return complete;
    }
    return openNextWorker.fetch(request, env, ctx);
  },
};

export default shellWorker;
