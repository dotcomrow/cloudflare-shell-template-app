import openNextWorker from "../.open-next/worker.js";
import { proxyGraphqlWebSocketUpgrade } from "./graphql-websocket-proxy.ts";

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "../.open-next/worker.js";

const shellWorker = {
  ...openNextWorker,

  async fetch(request, env, ctx) {
    const websocketResponse = await proxyGraphqlWebSocketUpgrade(request, env);
    if (websocketResponse) {
      return websocketResponse;
    }
    return openNextWorker.fetch(request, env, ctx);
  },
};

export default shellWorker;
