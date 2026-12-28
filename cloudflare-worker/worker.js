import { WorkerEntrypoint } from "cloudflare:workers";
import openNextWorker from "../.open-next/worker.js";
import { serveFlutterWeb } from "./flutter-web.ts";
import { proxyGraphqlWebSocketUpgrade } from "./graphql-websocket-proxy.ts";
import {
  guardPublicHtmlResponse,
  preparePublicHtmlCacheRequest,
  PUBLIC_DOCUMENT_WARM_PATHS,
  restorePublicHtmlFallback,
} from "./public-html-edge-cache.ts";

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

export class PublicHtml extends WorkerEntrypoint {
  async fetch(request) {
    const response = await openNextWorker.fetch(request, this.env, this.ctx);
    return guardPublicHtmlResponse(
      response,
      request,
      this.ctx.props?.revision,
      Number(this.env.APP_PUBLIC_HTML_EDGE_MIN_STALE_WHILE_REVALIDATE_SECONDS),
    );
  }
}

async function fetchPublicHtml(request, env, ctx) {
  if (!ctx.exports?.PublicHtml) return;
  const document = await preparePublicHtmlCacheRequest(request, env);
  if (!document) return;
  return ctx.exports.PublicHtml({ props: document.props }).fetch(document.request);
}

const shellWorker = {
  ...openNextWorker,

  async scheduled(_event, env, ctx) {
    const host = env.APP_PUBLIC_HTML_EDGE_CACHE_HOST;
    if (!host) return;

    await Promise.all(PUBLIC_DOCUMENT_WARM_PATHS.map(async (path) => {
      const request = new Request(`https://${host}${path}`);
      const response = await fetchPublicHtml(request, env, ctx);
      // Drain the cacheable response so a cold entry can finish storing.
      if (response?.ok) await response.arrayBuffer();
      else await response?.body?.cancel();
    }));
  },

  async fetch(request, env, ctx) {
    const flutterResponse = await serveFlutterWeb(request, env.ASSETS, env.FLUTTER_WEB_ORIGIN, env.APP_AUTH_GATEWAY_URL);
    if (flutterResponse) return flutterResponse;

    const websocketResponse = await proxyGraphqlWebSocketUpgrade(request, env);
    if (websocketResponse) {
      return websocketResponse;
    }
    const publicHtml = await fetchPublicHtml(request, env, ctx);
    if (publicHtml) return restorePublicHtmlFallback(publicHtml);
    return openNextWorker.fetch(request, env, ctx);
  },
};

export default shellWorker;
