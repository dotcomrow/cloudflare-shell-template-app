import { WorkerEntrypoint } from "cloudflare:workers";
import openNextWorker from "../.open-next/worker.js";
import { serveFlutterWeb } from "./flutter-web.ts";
import { proxyGraphqlWebSocketUpgrade } from "./graphql-websocket-proxy.ts";
import {
  guardPublicHtmlResponse,
  preparePublicHtmlCacheRequest,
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

const shellWorker = {
  ...openNextWorker,

  async fetch(request, env, ctx) {
    const flutterResponse = await serveFlutterWeb(request, env.ASSETS, env.FLUTTER_WEB_ORIGIN, env.APP_AUTH_GATEWAY_URL);
    if (flutterResponse) return flutterResponse;

    const websocketResponse = await proxyGraphqlWebSocketUpgrade(request, env);
    if (websocketResponse) {
      return websocketResponse;
    }
    if (ctx.exports?.PublicHtml) {
      const publicHtml = await preparePublicHtmlCacheRequest(request, env);
      if (publicHtml) {
        const response = await ctx.exports.PublicHtml({ props: publicHtml.props }).fetch(publicHtml.request);
        return restorePublicHtmlFallback(response);
      }
    }
    return openNextWorker.fetch(request, env, ctx);
  },
};

export default shellWorker;
