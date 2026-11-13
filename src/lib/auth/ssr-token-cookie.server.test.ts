import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import {
  deserializeSsrAccessTokenCookieValue,
  serializeSsrAccessTokenCookieValue,
} from "./ssr-token-cookie.server";
import { SSR_ACCESS_TOKEN_COOKIE_NAME } from "./ssr-token-cookie";

function jwtOfLength(length: number): string {
  assert.ok(length >= 5);
  return `a.${"b".repeat(length - 4)}.c`;
}

test("stores JWT access tokens without redundant base64url expansion", () => {
  const token = jwtOfLength(4_000);
  const cookieValue = serializeSsrAccessTokenCookieValue(token);
  const legacyCookieValue = Buffer.from(token, "utf8").toString("base64url");

  assert.equal(cookieValue, token);
  assert.ok(SSR_ACCESS_TOKEN_COOKIE_NAME.length + 1 + cookieValue.length <= 4_096);
  assert.ok(SSR_ACCESS_TOKEN_COOKIE_NAME.length + 1 + legacyCookieValue.length > 4_096);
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

test("continues to support opaque bearer access tokens", () => {
  const token = "opaque-token_123~+/=";
  assert.equal(deserializeSsrAccessTokenCookieValue(token), token);
});

test("rejects values that cannot be bearer tokens", () => {
  assert.equal(deserializeSsrAccessTokenCookieValue("not a bearer token"), undefined);
});
