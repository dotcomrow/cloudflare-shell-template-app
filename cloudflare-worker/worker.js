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

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

export class PublicHtml extends WorkerEntrypoint {
  async fetch(request) {
    const headers = new Headers(request.headers);
    headers.set(SHARED_HTML_RENDER_HEADER, "1");
    const response = await openNextWorker.fetch(new Request(request, { headers }), this.env, this.ctx);
    return guardPublicHtmlResponse(
      response,
      request,
      this.ctx.props?.revision,
      Number(this.env.APP_PUBLIC_HTML_EDGE_MIN_STALE_WHILE_REVALIDATE_SECONDS),
    );
  }
}

async function fetchPublicHtml(request, env, ctx, { seedMissingMetadata, revalidate } = {}) {
  if (!ctx.exports?.PublicHtml) return;
  const document = await preparePublicHtmlCacheRequest(request, env, seedMissingMetadata);
  if (!document) return;
  const cacheRequest = revalidate ? new Request(document.request, { cache: "no-cache" }) : document.request;
  return ctx.exports.PublicHtml({ props: document.props }).fetch(cacheRequest);
}

const WARM_HTML_CACHE_STATUSES = new Set(["HIT", "UPDATING", "REVALIDATED"]);

async function warmPublicHtml(host, env, ctx) {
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
      const response = await fetchPublicHtml(request, env, ctx, {
        revalidate: true,
        seedMissingMetadata: async (language) => {
          const version = new URL("/api/cache/version", origin);
          version.searchParams.set("slug", path.slice(1));
          version.searchParams.set("language", language);
          const seeded = await openNextWorker.fetch(new Request(version, { headers: { host } }), env, ctx);
          await seeded.arrayBuffer();
        },
      });
      if (!response) return "skipped";
      if (!hasRecentPublicHtmlRender(response, minimumRenderTime)) {
        await response.body?.cancel();
        return "failed";
      }
      await response.arrayBuffer();
      const cached = await fetchPublicHtml(request, env, ctx);
      if (cached && hasRecentPublicHtmlRender(cached, minimumRenderTime)
        && WARM_HTML_CACHE_STATUSES.has(cached.headers.get("CF-Cache-Status"))) {
        await cached.arrayBuffer();
        return "warm";
      }
      await cached?.body?.cancel();
      return "failed";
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
