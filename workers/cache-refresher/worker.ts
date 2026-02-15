export interface Env {
  APP_BASE_URL: string;
  TOKEN_URL: string;
  TOKEN_CLIENT_ID: string;
  TOKEN_CLIENT_SECRET: string;
  TOKEN_SCOPE?: string;
  TOKEN_AUDIENCE?: string;
}

type TokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
};

async function fetchAccessToken(env: Env): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: env.TOKEN_CLIENT_ID,
    client_secret: env.TOKEN_CLIENT_SECRET,
  });

  if (env.TOKEN_SCOPE) {
    body.set("scope", env.TOKEN_SCOPE);
  }
  if (env.TOKEN_AUDIENCE) {
    body.set("audience", env.TOKEN_AUDIENCE);
  }

  const response = await fetch(env.TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token request failed (${response.status}): ${text}`);
  }

  const payload = (await response.json()) as TokenResponse;
  if (!payload.access_token) {
    throw new Error("Token response did not include access_token.");
  }

  return payload.access_token;
}

async function triggerRefresh(env: Env): Promise<void> {
  const accessToken = await fetchAccessToken(env);
  const base = env.APP_BASE_URL.replace(/\/+$/, "");

  const response = await fetch(`${base}/api/cache/refresh`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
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
