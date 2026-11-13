import { Buffer } from "node:buffer";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES,
  SSR_ACCESS_TOKEN_COOKIE_NAME,
  SSR_ACCESS_TOKEN_MAX_LENGTH,
  SSR_ACCESS_TOKEN_SYNC_HEADER,
} from "@lib/auth/ssr-token-cookie";
import { serializeSsrAccessTokenCookieValues } from "@lib/auth/ssr-token-cookie.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_MAX_AGE_SECONDS = 60 * 60;
const MAX_MAX_AGE_SECONDS = 24 * 60 * 60;

function sameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get("origin")?.trim();
  if (!origin) {
    return false;
  }
  const host = (
    request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? ""
  ).trim();
  try {
    return Boolean(host) && new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function isAuthorizedBrowserMutation(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  return sameOriginRequest(request)
    && request.headers.get(SSR_ACCESS_TOKEN_SYNC_HEADER) === "1"
    && fetchSite === "same-origin";
}

function bearerToken(request: NextRequest): string | undefined {
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  return match?.[1];
}

function tokenMaxAgeSeconds(token: string): number {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return DEFAULT_MAX_AGE_SECONDS;
    }
    const payload = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8")) as unknown;
    const expiresAt = payload && typeof payload === "object"
      ? (payload as Record<string, unknown>).exp
      : undefined;
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) {
      return DEFAULT_MAX_AGE_SECONDS;
    }
    return Math.max(1, Math.min(MAX_MAX_AGE_SECONDS, Math.floor(expiresAt - Date.now() / 1000)));
  } catch {
    return DEFAULT_MAX_AGE_SECONDS;
  }
}

function responseWithTokenCookie(token?: string): NextResponse {
  const response = NextResponse.json({ ok: true });
  response.headers.set("Cache-Control", "no-store");
  const chunkValues = token ? serializeSsrAccessTokenCookieValues(token) : [];
  const maxAge = token ? tokenMaxAgeSeconds(token) : 0;
  const setCookie = (name: string, value: string, cookieMaxAge: number) => {
    response.cookies.set({
      name,
      value,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: cookieMaxAge,
    });
  };

  // Clear the former single-cookie format during rollout, then set or clear
  // every bounded chunk so a shorter refreshed token cannot retain stale data.
  setCookie(SSR_ACCESS_TOKEN_COOKIE_NAME, "", 0);
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES.forEach((name, index) => {
    const value = chunkValues[index] ?? "";
    setCookie(name, value, value ? maxAge : 0);
  });
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isAuthorizedBrowserMutation(request)) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  const token = bearerToken(request);
  if (!token || token.length > SSR_ACCESS_TOKEN_MAX_LENGTH) {
    return NextResponse.json({ ok: false, error: "A valid bearer token is required." }, { status: 400 });
  }
  return responseWithTokenCookie(token);
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isAuthorizedBrowserMutation(request)) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }
  return responseWithTokenCookie();
}
