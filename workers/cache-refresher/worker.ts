export interface Env {
  APP_BASE_URL: string;
  CACHE_REFRESH_TOKEN: string;
}

async function triggerRefresh(env: Env): Promise<void> {
  const base = env.APP_BASE_URL.replace(/\/+$/, "");
  const response = await fetch(`${base}/api/cache/refresh`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.CACHE_REFRESH_TOKEN}`,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Refresh failed (${response.status}): ${body}`);
  }
}

export default {
  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(triggerRefresh(env));
  },

  async fetch(_request: Request, env: Env): Promise<Response> {
    try {
      await triggerRefresh(env);
      return new Response("Cache refresh triggered", { status: 200 });
    } catch (error) {
      return new Response(
        error instanceof Error ? error.message : "Cache refresh failed",
        { status: 500 },
      );
    }
  },
} satisfies ExportedHandler<Env>;
