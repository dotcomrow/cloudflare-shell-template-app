import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { NextRequest } from "next/server";
import { DELETE, POST } from "../../app/api/auth/ssr-token/route";
import {
  deserializeSsrAccessTokenCookieValue,
  deserializeSsrAccessTokenCookieValues,
  serializeSsrAccessTokenCookieValues,
} from "./ssr-token-cookie.server";
import {
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES,
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE,
  SSR_ACCESS_TOKEN_COOKIE_NAME,
  SSR_ACCESS_TOKEN_SYNC_HEADER,
} from "./ssr-token-cookie";

function jwtOfLength(length: number): string {
  assert.ok(length >= 5);
  return `a.${"b".repeat(length - 4)}.c`;
}

function syncRequest(method: "POST" | "DELETE", token?: string): NextRequest {
  return new NextRequest("https://shell.example.test/api/auth/ssr-token", {
    method,
    headers: {
      host: "shell.example.test",
      origin: "https://shell.example.test",
      "sec-fetch-site": "same-origin",
      [SSR_ACCESS_TOKEN_SYNC_HEADER]: "1",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

function setCookieHeaders(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return headers.getSetCookie?.() ?? [];
}

function cookieNameValue(header: string): { name: string; value: string } {
  const pair = header.split(";", 1)[0] ?? "";
  const separator = pair.indexOf("=");
  return {
    name: separator >= 0 ? pair.slice(0, separator) : "",
    value: separator >= 0 ? pair.slice(separator + 1) : "",
  };
}

test("splits the observed-size JWT into cookies below the browser limit", () => {
  const token = jwtOfLength(5_338);
  const cookieValues = serializeSsrAccessTokenCookieValues(token);

  assert.deepEqual(cookieValues.map((value) => value.length), [3_000, 2_338]);
  assert.equal(cookieValues.join(""), token);
  cookieValues.forEach((value, index) => {
    assert.ok(SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES[index].length + 1 + value.length <= 4_096);
  });
});

test("supports the configured maximum token length with the available chunks", () => {
  const cookieValues = serializeSsrAccessTokenCookieValues(jwtOfLength(6_000));
  assert.equal(cookieValues.length, SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES.length);
  assert.ok(cookieValues.every((value) => value.length <= SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE));
});

test("reassembles chunked JWT access-token cookies", () => {
  const token = jwtOfLength(5_338);
  assert.equal(
    deserializeSsrAccessTokenCookieValues(serializeSsrAccessTokenCookieValues(token)),
    token,
  );
});

test("POST emits bounded Set-Cookie headers and clears the obsolete format", async () => {
  const token = jwtOfLength(5_338);
  const response = await POST(syncRequest("POST", token));
  const cookies = setCookieHeaders(response).map(cookieNameValue);

  assert.equal(response.status, 200);
  assert.deepEqual(cookies.map(({ name }) => name), [
    SSR_ACCESS_TOKEN_COOKIE_NAME,
    ...SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES,
  ]);
  assert.equal(cookies[0]?.value, "");
  assert.equal(cookies.slice(1).map(({ value }) => value).join(""), token);
  cookies.slice(1).forEach(({ name, value }) => {
    assert.ok(name.length + 1 + value.length <= 4_096);
  });
});

test("DELETE expires the legacy cookie and every chunk", async () => {
  const response = await DELETE(syncRequest("DELETE"));
  const headers = setCookieHeaders(response);

  assert.equal(response.status, 200);
  assert.equal(headers.length, 1 + SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES.length);
  headers.forEach((header) => {
    assert.equal(cookieNameValue(header).value, "");
    assert.match(header, /Max-Age=0/i);
  });
});

test("reads raw JWT access-token cookies", () => {
  const token = "header.payload.signature";
  assert.equal(deserializeSsrAccessTokenCookieValue(token), token);
});

test("reads legacy base64url-wrapped JWT cookies during rollout", () => {
  const token = "header.payload.signature";
  const legacyCookieValue = Buffer.from(token, "utf8").toString("base64url");
  assert.equal(deserializeSsrAccessTokenCookieValue(legacyCookieValue), token);
});

test("reads the prior raw single-cookie format during rollout", () => {
  const token = "header.payload.signature";
  assert.equal(deserializeSsrAccessTokenCookieValues([], token), token);
});

test("rejects non-contiguous or oversized chunks", () => {
  assert.equal(
    deserializeSsrAccessTokenCookieValues(["header.", undefined, "payload.signature"]),
    undefined,
  );
  assert.equal(
    deserializeSsrAccessTokenCookieValues(["a".repeat(SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE + 1)]),
    undefined,
  );
});

test("continues to support opaque bearer access tokens", () => {
  const token = "opaque-token_123~+/=";
  assert.equal(deserializeSsrAccessTokenCookieValue(token), token);
});

test("rejects values that cannot be bearer tokens", () => {
  assert.equal(deserializeSsrAccessTokenCookieValue("not a bearer token"), undefined);
});
