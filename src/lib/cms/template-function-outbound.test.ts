import assert from "node:assert/strict";
import test from "node:test";
import {
  containsTemplateFunctionOutboundDescriptor,
  createTemplateFunctionOutboundDescriptor,
  resolveTemplateFunctionOutboundValues,
  templateReferencesTemplateFunctionOutbound,
  templateFunctionOutboundTestConstants,
} from "./template-function-outbound";
import type { TemplateFunctionOutboundContext } from "./template-function-outbound";
import { readGraphQLResponseBody } from "./graphql-response";
import {
  fetchGraphQLResponse,
  GraphQLTransportError,
} from "./graphql-transport";

type CapturedRequest = {
  query: string;
  variables: Record<string, unknown>;
  options: Record<string, unknown>;
};

const baseConfig = {
  outbound: {
    service: "cms_updates",
    query: {
      category: "{{@root.page.query.category}}",
      q: "{{@root.page.query.q}}",
      limit: 20,
      offset: 0,
    },
  },
};

function graphQLData(result: unknown): Record<string, unknown> {
  return { [templateFunctionOutboundTestConstants.action]: result };
}

test("uses manual redirect handling with a Cloudflare service binding", async () => {
  let capturedInit: RequestInit | undefined;
  const response = await fetchGraphQLResponse({
    fetcher: {
      fetch: async (_input, init) => {
        capturedInit = init;
        return Response.json({ data: { ok: true } });
      },
    },
    target: "https://graphql.internal/graphql",
    init: { method: "POST" },
    timeoutMs: 5000,
    rejectRedirects: true,
  });

  assert.equal(capturedInit?.redirect, "manual");
  assert.ok(capturedInit?.signal);
  assert.deepEqual(await response.json(), { data: { ok: true } });
});

test("rejects manual redirects before reading their response body", async () => {
  let bodyCancelled = false;
  const redirectBody = new ReadableStream({
    cancel: () => {
      bodyCancelled = true;
    },
  });

  await assert.rejects(
    fetchGraphQLResponse({
      fetcher: {
        fetch: async (_input, init) => {
          assert.equal(init?.redirect, "manual");
          return new Response(redirectBody, {
            status: 302,
            headers: { location: "https://unexpected.example/graphql" },
          });
        },
      },
      target: "https://graphql.internal/graphql",
      init: { method: "POST" },
      rejectRedirects: true,
    }),
    (error: unknown) => {
      assert.ok(error instanceof GraphQLTransportError);
      assert.equal(error.failureClass, "redirect");
      assert.equal(error.status, 302);
      return true;
    },
  );
  assert.equal(bodyCancelled, true);
});

test("classifies a service-binding timeout without exposing transport details", async () => {
  await assert.rejects(
    fetchGraphQLResponse({
      fetcher: {
        fetch: async (_input, init) => {
          assert.ok(init?.signal);
          throw new DOMException("sensitive upstream detail", "TimeoutError");
        },
      },
      target: "https://graphql.internal/graphql",
      init: { method: "POST" },
      timeoutMs: 5000,
      rejectRedirects: true,
    }),
    (error: unknown) => {
      assert.ok(error instanceof GraphQLTransportError);
      assert.equal(error.failureClass, "timeout");
      assert.equal(error.message.includes("sensitive upstream detail"), false);
      return true;
    },
  );
});

async function resolveWith(
  config: Record<string, unknown>,
  options: {
    query?: Record<string, string | string[]>;
    authorization?: string;
    data?: Record<string, unknown>;
    executeGraphQL?: (
      query: string,
      variables: Record<string, unknown>,
      options: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
  } = {},
) {
  const descriptor = createTemplateFunctionOutboundDescriptor(config);
  assert.ok(descriptor);
  const requests: CapturedRequest[] = [];
  const infos: unknown[] = [];
  const logs: unknown[] = [];
  const result = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    {
      page: {
        path: "/updates",
        url: "https://example.test/updates",
        query: options.query ?? {},
      },
      authorization: options.authorization,
    },
    {
      executeGraphQL: async (query, variables, requestOptions) => {
        requests.push({ query, variables, options: requestOptions });
        if (options.executeGraphQL) {
          return options.executeGraphQL(query, variables, requestOptions);
        }
        return options.data ?? graphQLData({ items: [], pagination: { total: 0 } });
      },
      logInfo: (details) => infos.push(details),
      logError: (details) => logs.push(details),
    },
  ) as { updates: Record<string, unknown> };
  return { result, requests, infos, logs };
}

test("returns the CMS updates action result", async () => {
  const expected = {
    items: [{ title: "Suncoast update", href: "/updates/suncoast", summary: "Ready" }],
    pagination: { count: 1, total: 1, limit: 5, offset: 0 },
  };
  const { result, requests, infos, logs } = await resolveWith(baseConfig, {
    data: graphQLData(expected),
  });
  assert.deepEqual(result.updates, expected);
  assert.equal(requests.length, 1);
  assert.match(requests[0].query, new RegExp(templateFunctionOutboundTestConstants.action));
  assert.deepEqual(requests[0].options, {
    timeoutMs: 5000,
    maxResponseBytes: 1048576,
    requireJson: true,
    rejectRedirects: true,
    sanitizeErrors: true,
  });
  assert.deepEqual(logs, []);
  assert.equal((infos[0] as { event: string }).event, "template_function_outbound_start");
  assert.deepEqual(infos[0], {
    event: "template_function_outbound_start",
    service: "cms_updates",
    tokenKey: "updates",
    authentication: "service",
    credentialSource: "service",
    cacheHit: false,
    hasCategory: false,
    hasSearch: false,
    categoryValueCount: 0,
    searchValueCount: 0,
    limit: 5,
    offset: 0,
  });
  assert.equal((infos[1] as { event: string }).event, "template_function_outbound_success");
  assert.equal((infos[1] as { itemCount: number }).itemCount, 1);
  assert.equal((infos[1] as { total: number }).total, 1);
});

test("caps configured CMS updates page size at five", async () => {
  const { requests } = await resolveWith(baseConfig, {
    query: { category: "company", q: "suncoast" },
  });
  const variables = requests[0].variables as {
    input: { query: Record<string, unknown> };
  };
  assert.deepEqual(variables.input.query, {
    category: "company",
    q: "suncoast",
    limit: 5,
    offset: 0,
  });
});

test("omits missing category and q values", async () => {
  const { requests } = await resolveWith(baseConfig);
  const variables = requests[0].variables as {
    input: { query: Record<string, unknown> };
  };
  assert.deepEqual(variables.input.query, { limit: 5, offset: 0 });
});

test("returns current-page count and overall total for pagination controls", async () => {
  const items = Array.from({ length: 7 }, (_, index) => ({ title: `Update ${index + 1}` }));
  const { result } = await resolveWith(baseConfig, {
    data: graphQLData({
      items,
      pagination: { total: 23 },
    }),
  });
  assert.equal((result.updates.items as unknown[]).length, 5);
  assert.deepEqual(result.updates.pagination, {
    count: 5,
    total: 23,
    limit: 5,
    offset: 0,
  });
});

test("preserves repeated request query values", async () => {
  const { requests } = await resolveWith(baseConfig, {
    query: { category: ["company", "product"], q: ["one", "two"] },
  });
  const variables = requests[0].variables as {
    input: { query: Record<string, unknown> };
  };
  assert.deepEqual(variables.input.query.category, ["company", "product"]);
  assert.deepEqual(variables.input.query.q, ["one", "two"]);
});

test("rejects unsafe limit and offset values with an empty fallback", async () => {
  for (const query of [
    { limit: 0, offset: 0 },
    { limit: 101, offset: 0 },
    { limit: 20.5, offset: 0 },
    { limit: 20, offset: -1 },
    { limit: 20, offset: 100_001 },
  ]) {
    const { result, requests, logs } = await resolveWith({
      outbound: { service: "cms_updates", query },
    });
    assert.deepEqual(result.updates.items, []);
    assert.equal(requests.length, 0);
    assert.equal(logs.length, 1);
  }
});

test("anonymous page calls use the server GraphQL executor without a user token", async () => {
  const serviceCredential = "Bearer server-service-secret";
  const { result, requests, infos, logs } = await resolveWith(baseConfig, {
    executeGraphQL: async (_query, _variables, requestOptions) => {
      assert.equal(JSON.stringify(requestOptions).includes(serviceCredential), false);
      return graphQLData({ items: [{ title: "Public update" }], pagination: { total: 1 } });
    },
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(result.updates, {
    items: [{ title: "Public update" }],
    pagination: { count: 1, total: 1, limit: 5, offset: 0 },
  });
  assert.equal(JSON.stringify(baseConfig).includes(serviceCredential), false);
  assert.equal(JSON.stringify(result).includes(serviceCredential), false);
  assert.equal(JSON.stringify(infos).includes(serviceCredential), false);
  assert.equal(JSON.stringify(logs).includes(serviceCredential), false);
});

test("authenticated page context cannot replace the server credential path", async () => {
  const userToken = "Bearer browser-user-secret";
  const descriptor = createTemplateFunctionOutboundDescriptor(baseConfig);
  assert.ok(descriptor);
  const captured: string[] = [];
  const result = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    {
      page: { query: { category: "company" } },
      authorization: userToken,
    } as TemplateFunctionOutboundContext & { authorization: string },
    {
      executeGraphQL: async (query, variables, options) => {
        captured.push(JSON.stringify({ query, variables, options }));
        return graphQLData({
          items: [{ title: "Shared public result" }],
          pagination: { total: 1 },
        });
      },
    },
  );
  assert.equal(captured.some((value) => value.includes(userToken)), false);
  assert.equal(JSON.stringify(result).includes(userToken), false);
});

test("user-or-service mode uses the current user bearer token when available", async () => {
  const userToken = "Bearer browser-user-secret";
  const { requests, result, infos, logs } = await resolveWith({
    outbound: {
      ...baseConfig.outbound,
      authentication: "user-or-service",
    },
  }, {
    authorization: userToken,
    data: graphQLData({
      items: [{ title: "Authenticated result" }],
      pagination: { total: 1 },
    }),
  });
  assert.equal(requests[0].options.authorization, userToken);
  assert.equal(JSON.stringify(result).includes(userToken), false);
  assert.equal(JSON.stringify(infos).includes(userToken), false);
  assert.equal(JSON.stringify(logs).includes(userToken), false);
  assert.equal((infos[0] as { credentialSource: string }).credentialSource, "user");
});

test("user-or-service mode falls back to server credentials for anonymous requests", async () => {
  const { requests, result } = await resolveWith({
    outbound: {
      ...baseConfig.outbound,
      authentication: "user-or-service",
    },
  }, {
    data: graphQLData({
      items: [{ title: "Anonymous result" }],
      pagination: { total: 1 },
    }),
  });
  assert.equal("authorization" in requests[0].options, false);
  assert.deepEqual(result.updates, {
    items: [{ title: "Anonymous result" }],
    pagination: { count: 1, total: 1, limit: 5, offset: 0 },
  });
});

test("handles timeout without failing rendering", async () => {
  const { result, logs } = await resolveWith(baseConfig, {
    executeGraphQL: async () => {
      throw new Error("GraphQL request transport failed.");
    },
  });
  assert.deepEqual(result.updates.items, []);
  assert.deepEqual(logs[0], {
    event: "template_function_outbound_failed",
    service: "cms_updates",
    tokenKey: "updates",
    authentication: "service",
    credentialSource: "service",
    durationMs: (logs[0] as { durationMs: number }).durationMs,
    code: "service_request_failed",
  });
});

test("rejects non-JSON responses", async () => {
  await assert.rejects(
    readGraphQLResponseBody(
      new Response("not json", { headers: { "content-type": "text/html" } }),
      { requireJson: true, maxResponseBytes: 1024 },
    ),
    /not JSON/,
  );
  const { result, logs } = await resolveWith(baseConfig, {
    executeGraphQL: async () => {
      throw new Error("GraphQL response validation failed.");
    },
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "service_request_failed");
});

test("rejects oversized responses", async () => {
  await assert.rejects(
    readGraphQLResponseBody(
      new Response("{}", {
        headers: {
          "content-type": "application/json",
          "content-length": String(templateFunctionOutboundTestConstants.maxResponseBytes + 1),
        },
      }),
      {
        requireJson: true,
        maxResponseBytes: templateFunctionOutboundTestConstants.maxResponseBytes,
      },
    ),
    /size limit/,
  );
  const { result, logs } = await resolveWith(baseConfig, {
    executeGraphQL: async () => {
      throw new Error("GraphQL response exceeded the configured size limit.");
    },
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "service_request_failed");
});

test("handles service-token 401 without leaking the credential or upstream body", async () => {
  const secret = "Bearer failed-service-secret";
  const { result, logs } = await resolveWith(baseConfig, {
    executeGraphQL: async () => {
      throw new Error("GraphQL request failed with HTTP 401.");
    },
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "service_request_failed");
  assert.equal(JSON.stringify(logs).includes(secret), false);
});

test("rejects forbidden services and arbitrary outbound configuration", () => {
  assert.equal(createTemplateFunctionOutboundDescriptor({
    outbound: { service: "arbitrary_service", query: {} },
  }), undefined);
  assert.equal(createTemplateFunctionOutboundDescriptor({
    outbound: {
      service: "cms_updates",
      query: {},
      url: "https://attacker.example",
    },
  }), undefined);
  assert.equal(createTemplateFunctionOutboundDescriptor({
    outbound: {
      service: "cms_updates",
      query: {},
      headers: { authorization: "Bearer secret" },
    },
  }), undefined);
  assert.equal(createTemplateFunctionOutboundDescriptor({
    outbound: {
      service: "cms_updates",
      authentication: "configured-bearer-token",
      query: {},
    },
  }), undefined);
});

test("stores only a deferred descriptor and resolves request-specific results independently", async () => {
  const descriptor = createTemplateFunctionOutboundDescriptor(baseConfig);
  assert.ok(descriptor);
  assert.equal(containsTemplateFunctionOutboundDescriptor({ updates: descriptor }), true);
  assert.equal(templateReferencesTemplateFunctionOutbound(
    "{{#each system.updates.items}}{{title}}{{/each}}",
    { updates: descriptor },
  ), true);
  assert.equal(templateReferencesTemplateFunctionOutbound(
    "{{system.current_year}}",
    { updates: descriptor },
  ), false);
  assert.equal(JSON.stringify(descriptor).includes("company-result"), false);

  const calls: string[] = [];
  const executeGraphQL = async (
    _query: string,
    variables: Record<string, unknown>,
  ) => {
      const typedVariables = variables as { input: { query: { category?: string } } };
      const category = typedVariables.input.query.category ?? "all";
      calls.push(category);
      return graphQLData({
        items: [{ title: `${category}-result` }],
        pagination: { total: 1 },
      });
  };
  const first = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    { page: { query: { category: "company" } } },
    { executeGraphQL },
  );
  const second = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    { page: { query: { category: "product" } } },
    { executeGraphQL },
  );
  assert.deepEqual(calls, ["company", "product"]);
  assert.equal(JSON.stringify(first).includes("company-result"), true);
  assert.equal(JSON.stringify(second).includes("product-result"), true);
  assert.equal(JSON.stringify(descriptor).includes("result"), false);
});
