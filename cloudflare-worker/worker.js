import openNextWorker from "../.open-next/worker.js";
import { serveFlutterWeb } from "./flutter-web.ts";
import { proxyGraphqlWebSocketUpgrade } from "./graphql-websocket-proxy.ts";

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

const shellWorker = {
  ...openNextWorker,

  async fetch(request, env, ctx) {
    const flutterResponse = await serveFlutterWeb(request, env.ASSETS, env.FLUTTER_WEB_ORIGIN, env.APP_AUTH_GATEWAY_URL);
    if (flutterResponse) return flutterResponse;

    const websocketResponse = await proxyGraphqlWebSocketUpgrade(request, env);
    if (websocketResponse) {
      return websocketResponse;
    }
    return openNextWorker.fetch(request, env, ctx);
  },
};

export default shellWorker;
