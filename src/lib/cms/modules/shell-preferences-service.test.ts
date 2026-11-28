import assert from "node:assert/strict";
import test from "node:test";

import type {
  AuthSnapshot,
  GraphqlRequest,
  GraphqlResponse,
  GraphqlService,
  JsonObject,
  JsonValue,
} from "@dotcomrow/shell-contract";
import { contractFailure, contractSuccess } from "@dotcomrow/shell-contract";
import { createShellPreferencesService } from "./shell-preferences-service";

const ACTIONS = {
  get: "gravitee_user_preferences_service_getuserpreferences",
  create: "gravitee_user_preferences_service_createuserpreferences",
  set: "gravitee_user_preferences_service_setuserpreference",
  delete: "gravitee_user_preferences_service_deleteuserpreference",
} as const;

function authenticated(userId = "github:5787234"): AuthSnapshot {
  return {
    status: "authenticated",
    subject: userId,
    profile: { suncoast_identity_id: userId },
    roles: [],
    permissions: [],
  };
}

function fakeGraphql(
  responder: (request: GraphqlRequest) => GraphqlResponse,
): GraphqlService & { requests: GraphqlRequest[] } {
  const requests: GraphqlRequest[] = [];
  return {
    requests,
    async execute<
      TData extends JsonValue = JsonValue,
      TVariables extends JsonObject = JsonObject,
    >(request: GraphqlRequest<TVariables>) {
      requests.push(request);
      return contractSuccess(responder(request) as GraphqlResponse<TData>);
    },
  };
}

function serviceWith(
  graphql: GraphqlService,
  snapshot: AuthSnapshot = authenticated(),
) {
  return createShellPreferencesService({
    signal: new AbortController().signal,
    auth: { getSnapshot: () => snapshot },
    graphql,
  });
}

test("returns preferences with the provider-prefixed authenticated identity", async () => {
  const graphql = fakeGraphql(() => ({
    data: { [ACTIONS.get]: { appearance: { theme: "dark" } } },
    fromCache: false,
  }));
  const result = await serviceWith(graphql).get();

  assert.deepEqual(result, {
    ok: true,
    value: {
      userId: "github:5787234",
      preferences: { appearance: { theme: "dark" } },
    },
  });
  assert.equal(graphql.requests[0]?.operationName, "ShellGetUserPreferences");
  assert.equal(graphql.requests[0]?.target, "platform-graphql");
  assert.equal(graphql.requests[0]?.transport, "websocket");
  assert.deepEqual(graphql.requests[0]?.variables, { input: {} });
});

test("loads the complete preference document once and serves later reads from cache", async () => {
  const graphql = fakeGraphql(() => ({
    data: { [ACTIONS.get]: { applications: { internal: { sorting: "newest" } } } },
    fromCache: false,
  }));
  const service = serviceWith(graphql);

  const first = await service.get();
  const second = await service.get();

  assert.deepEqual(second, first);
  assert.equal(graphql.requests.length, 1);
  if (first.ok && first.value) {
    first.value.preferences.applications = {};
  }
  const third = await service.get();
  assert.equal(graphql.requests.length, 1);
  assert.deepEqual(third, {
    ok: true,
    value: {
      userId: "github:5787234",
      preferences: { applications: { internal: { sorting: "newest" } } },
    },
  });
});

test("flushes and reloads the complete preference cache after a mutation", async () => {
  let theme = "light";
  const graphql = fakeGraphql((request) => {
    const data: JsonObject = request.operationName === "ShellSetUserPreference"
      ? { [ACTIONS.set]: { applications: { internal: { theme: "dark" } } } }
      : { [ACTIONS.get]: { applications: { internal: { theme } } } };
    if (request.operationName === "ShellSetUserPreference") {
      theme = "dark";
    }
    return { data, fromCache: false };
  });
  const service = serviceWith(graphql);

  await service.get();
  const updated = await service.set("/applications/internal/theme", "dark");
  const cached = await service.get();

  assert.deepEqual(graphql.requests.map((request) => request.operationName), [
    "ShellGetUserPreferences",
    "ShellSetUserPreference",
    "ShellGetUserPreferences",
  ]);
  assert.deepEqual(updated, cached);
  assert.deepEqual(cached, {
    ok: true,
    value: {
      userId: "github:5787234",
      preferences: { applications: { internal: { theme: "dark" } } },
    },
  });
});

test("never accepts or sends a caller-provided user id", async () => {
  const graphql = fakeGraphql((request) => {
    if (request.operationName === "ShellGetUserPreferences") {
      return { data: { [ACTIONS.get]: {} }, fromCache: false };
    }
    const operation = request.operationName?.replace("Shell", "").replace("User", "") ?? "";
    const action = operation.startsWith("Create")
      ? ACTIONS.create
      : operation.startsWith("Set")
        ? ACTIONS.set
        : ACTIONS.delete;
    return { data: { [action]: {} }, fromCache: false };
  });
  const service = serviceWith(graphql);

  await service.create({ locale: "en-US" });
  await service.set("/appearance/theme", "dark");
  await service.delete("/appearance/theme");

  assert.deepEqual(graphql.requests
    .filter((request) => request.operationName !== "ShellGetUserPreferences")
    .map((request) => request.variables), [
    { input: { body: { locale: "en-US" } } },
    { input: { body: { path: "/appearance/theme", value: "dark" } } },
    { input: { query: { path: "/appearance/theme" } } },
  ]);
  assert.equal(JSON.stringify(graphql.requests).includes("github:5787234"), false);
});

test("rejects sessions without suncoast_identity_id before GraphQL", async () => {
  const graphql = fakeGraphql(() => ({ data: {}, fromCache: false }));
  const snapshot: AuthSnapshot = {
    status: "authenticated",
    subject: "transient-keycloak-subject",
    profile: { sub: "transient-keycloak-subject" },
    roles: [],
    permissions: [],
  };
  const result = await serviceWith(graphql, snapshot).get();

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "AUTHENTICATION_REQUIRED");
  assert.equal(graphql.requests.length, 0);
});

test("treats missing preferences as an empty state and maps conflicts", async () => {
  const missing = fakeGraphql(() => ({
    errors: [{
      message: "Upstream HTTP 404: preferences_not_found",
      extensions: { upstream: { status: 404 } },
    }],
    fromCache: false,
  }));
  assert.deepEqual(await serviceWith(missing).get(), { ok: true, value: null });

  const conflict = fakeGraphql(() => ({
    errors: [{
      message: "Upstream HTTP 409: preferences_already_exist",
      extensions: { upstream: { status: 409 } },
    }],
    fromCache: false,
  }));
  const result = await serviceWith(conflict).create({});
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "CONFLICT");
});

test("preserves an upstream 404 returned through the WebSocket transport", async () => {
  const graphql: GraphqlService = {
    async execute() {
      return contractFailure({
        code: "SERVICE_UNAVAILABLE",
        message: "The GraphQL WebSocket operation returned an error.",
        retryable: false,
        details: {
          response: [{
            message: "Upstream HTTP 404",
            extensions: { upstream: { status: 404 } },
          }],
        },
      });
    },
  };

  const result = await serviceWith(graphql).set("/applications/internal", { sorting: "newest" });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, "NOT_FOUND");
    assert.deepEqual(result.error.details?.upstreamStatus, 404);
  }
});

test("supports null values, validates paths locally, and deletes the complete entry", async () => {
  let exists = true;
  const graphql = fakeGraphql((request) => {
    if (request.operationName === "ShellDeleteUserPreference") {
      exists = false;
      return { data: { [ACTIONS.delete]: null }, fromCache: false };
    }
    if (request.operationName === "ShellGetUserPreferences" && !exists) {
      return {
        errors: [{ message: "Upstream HTTP 404", extensions: { upstream: { status: 404 } } }],
        fromCache: false,
      };
    }
    const action = request.operationName === "ShellSetUserPreference" ? ACTIONS.set : ACTIONS.get;
    return { data: { [action]: { nullable: null } }, fromCache: false };
  });
  const service = serviceWith(graphql);

  const set = await service.set("/nullable", null);
  assert.equal(set.ok, true);
  assert.deepEqual(graphql.requests.find((request) => request.operationName === "ShellSetUserPreference")?.variables, {
    input: { body: { path: "/nullable", value: null } },
  });

  const invalid = await service.set("not-a-pointer", true);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.error.code, "INVALID_INPUT");
  assert.equal(graphql.requests.filter((request) => request.operationName === "ShellSetUserPreference").length, 1);

  assert.deepEqual(await service.delete(), { ok: true, value: null });
  assert.deepEqual(graphql.requests.find((request) => request.operationName === "ShellDeleteUserPreference")?.variables, { input: {} });
});
