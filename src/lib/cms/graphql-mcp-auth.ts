import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";

type McpResource = {
  url: string;
  issuer: string;
  jwksUrl: URL;
  scope: string;
  app: string;
  gatewaySlug: string;
  exchangeUrl: URL;
};

const APP_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export function readMcpResource(request: Request): McpResource | null {
  const url = process.env.APP_MCP_RESOURCE_URL;
  const issuer = process.env.APP_MCP_ISSUER;
  const app = process.env.APP_MCP_APP_KEY;
  const gatewaySlug = process.env.APP_AUTH_APP_SLUG;
  const gateway = URL.parse(process.env.APP_AUTH_GATEWAY_URL ?? "");
  if (!url || !issuer || !app || !gatewaySlug || gateway?.protocol !== "https:"
    || !APP_SLUG.test(app) || !APP_SLUG.test(gatewaySlug)) return null;
  if (url !== new URL("/mcp", request.url).href) return null;
  if (URL.parse(issuer)?.protocol !== "https:") return null;
  const jwksUrl = URL.parse(process.env.APP_MCP_JWKS_URL || `${issuer}/protocol/openid-connect/certs`);
  if (jwksUrl?.protocol !== "https:" || jwksUrl.username || jwksUrl.password || jwksUrl.hash) return null;
  const exchangeUrl = URL.parse(process.env.APP_MCP_TOKEN_EXCHANGE_URL || new URL("/v1/auth/token-exchange", gateway).href);
  if (exchangeUrl?.protocol !== "https:" || exchangeUrl.username || exchangeUrl.password || exchangeUrl.hash) return null;
  return {
    url, issuer, jwksUrl, app, gatewaySlug, exchangeUrl,
    scope: `mcp:${gatewaySlug}`,
  };
}

export function mcpAuthChallenge(resource: McpResource, error?: "invalid_token" | "insufficient_scope") {
  const metadata = new URL("/.well-known/oauth-protected-resource/mcp", resource.url);
  const challenge = `Bearer resource_metadata="${metadata.href}", scope="${resource.scope}"`;
  return error ? `${challenge}, error="${error}"` : challenge;
}

export function serveMcpResourceMetadata(request: Request): Response {
  const resource = readMcpResource(request);
  const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
  if (!resource) return new Response(null, { status: 404, headers });
  return Response.json({
    resource: resource.url,
    authorization_servers: [resource.issuer],
    scopes_supported: [resource.scope],
    bearer_methods_supported: ["header"],
  }, { headers });
}

function remoteJwks(url: URL) {
  let jwks = jwksByUrl.get(url.href);
  if (!jwks) {
    jwks = createRemoteJWKSet(url, { timeoutDuration: 5_000 });
    jwksByUrl.set(url.href, jwks);
  }
  return jwks;
}

export async function verifyMcpCaller(request: Request, resource: McpResource) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_.-]+)$/i)?.[1];
  if (!token || token.length > 16_384) return { error: "invalid_token" } as const;
  try {
    const { payload } = await jwtVerify(token, remoteJwks(resource.jwksUrl), {
      issuer: resource.issuer,
      audience: resource.url,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "exp"],
    });
    if (!payload.sub || payload.typ !== "Bearer") return { error: "invalid_token" } as const;
    const scopes = typeof payload.scope === "string" ? payload.scope.split(/\s+/) : [];
    if (!scopes.includes(resource.scope)) return { error: "insufficient_scope" } as const;
    return { token, subject: payload.sub } as const;
  } catch {
    return { error: "invalid_token" } as const;
  }
}

export async function exchangeMcpToken(resource: McpResource, token: string, subject: string): Promise<string> {
  const response = await fetch(resource.exchangeUrl, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({ app_slug: resource.gatewaySlug, request_hasura_claims: true }),
  });
  if (!response.ok) throw new Error("MCP GraphQL token exchange failed");
  const exchanged = (await response.json() as { access_token?: unknown }).access_token;
  // The GraphQL service verifies the exchanged token. The caller token only goes to the identity gateway.
  if (typeof exchanged !== "string" || exchanged === token || decodeJwt(exchanged).sub !== subject) {
    throw new Error("MCP GraphQL identity did not match");
  }
  return exchanged;
}
