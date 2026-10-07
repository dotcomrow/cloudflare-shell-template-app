import assert from "node:assert/strict";
import test from "node:test";
import {
  containsTemplateFunctionOutboundDescriptor,
  createTemplateFunctionOutboundDescriptor,
  resolveTemplateFunctionOutboundValues,
  templateReferencesTemplateFunctionOutbound,
  templateFunctionOutboundTestConstants,
} from "./template-function-outbound";

type CapturedRequest = {
  input: RequestInfo | URL;
  init?: RequestInit;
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

function graphQLResponse(result: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify({
    data: {
      [templateFunctionOutboundTestConstants.action]: result,
    },
  }), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

async function resolveWith(
  config: Record<string, unknown>,
  options: {
    query?: Record<string, string | string[]>;
    authorization?: string;
    response?: Response;
    fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  } = {},
) {
  const descriptor = createTemplateFunctionOutboundDescriptor(config);
  assert.ok(descriptor);
  const requests: CapturedRequest[] = [];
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
      graphql: {
        fetch: async (input, init) => {
          requests.push({ input, init });
          if (options.fetch) {
            return options.fetch(input, init);
          }
          return options.response ?? graphQLResponse({ items: [], pagination: { total: 0 } });
        },
      },
      logError: (details) => logs.push(details),
    },
  ) as { updates: Record<string, unknown> };
  return { result, requests, logs };
}

test("returns the CMS updates action result", async () => {
  const expected = {
    items: [{ title: "Suncoast update", href: "/updates/suncoast", summary: "Ready" }],
    pagination: { total: 1, limit: 20, offset: 0 },
  };
  const { result, requests, logs } = await resolveWith(baseConfig, {
    response: graphQLResponse(expected),
  });
  assert.deepEqual(result.updates, expected);
  assert.equal(requests.length, 1);
  assert.equal(String(requests[0].input), templateFunctionOutboundTestConstants.target);
  assert.deepEqual(logs, []);
});

test("propagates category, q, limit, and offset at request time", async () => {
  const { requests } = await resolveWith(baseConfig, {
    query: { category: "company", q: "suncoast" },
  });
  const body = JSON.parse(String(requests[0].init?.body)) as {
    variables: { input: { query: Record<string, unknown> } };
  };
  assert.deepEqual(body.variables.input.query, {
    category: "company",
    q: "suncoast",
    limit: 20,
    offset: 0,
  });
});

test("omits missing category and q values", async () => {
  const { requests } = await resolveWith(baseConfig);
  const body = JSON.parse(String(requests[0].init?.body)) as {
    variables: { input: { query: Record<string, unknown> } };
  };
  assert.deepEqual(body.variables.input.query, { limit: 20, offset: 0 });
});

test("preserves repeated request query values", async () => {
  const { requests } = await resolveWith(baseConfig, {
    query: { category: ["company", "product"], q: ["one", "two"] },
  });
  const body = JSON.parse(String(requests[0].init?.body)) as {
    variables: { input: { query: Record<string, unknown> } };
  };
  assert.deepEqual(body.variables.input.query.category, ["company", "product"]);
  assert.deepEqual(body.variables.input.query.q, ["one", "two"]);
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

test("forwards the current bearer token only as the authorization header", async () => {
  const token = "Bearer current-secret-token";
  const { result, requests, logs } = await resolveWith(baseConfig, { authorization: token });
  const headers = new Headers(requests[0].init?.headers);
  assert.equal(headers.get("authorization"), token);
  assert.equal(String(requests[0].init?.body).includes(token), false);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.equal(JSON.stringify(logs).includes(token), false);
});

test("omits authorization for anonymous requests", async () => {
  const { requests } = await resolveWith(baseConfig);
  assert.equal(new Headers(requests[0].init?.headers).has("authorization"), false);
});

test("handles timeout without failing rendering", async () => {
  const { result, logs } = await resolveWith(baseConfig, {
    fetch: async () => {
      throw new DOMException("timed out", "TimeoutError");
    },
  });
  assert.deepEqual(result.updates.items, []);
  assert.deepEqual(logs, [{
    event: "template_function_outbound_failed",
    service: "cms_updates",
    tokenKey: "updates",
    code: "timeout",
  }]);
});

test("rejects non-JSON responses", async () => {
  const { result, logs } = await resolveWith(baseConfig, {
    response: new Response("not json", {
      headers: { "content-type": "text/html" },
    }),
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "non_json_response");
});

test("rejects oversized responses", async () => {
  const { result, logs } = await resolveWith(baseConfig, {
    response: new Response("{}", {
      headers: {
        "content-type": "application/json",
        "content-length": String(templateFunctionOutboundTestConstants.maxResponseBytes + 1),
      },
    }),
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "response_too_large");
});

test("handles upstream errors without reading or logging their body", async () => {
  const secret = "upstream-secret-content";
  const { result, logs } = await resolveWith(baseConfig, {
    response: new Response(secret, { status: 503 }),
  });
  assert.deepEqual(result.updates.items, []);
  assert.equal((logs[0] as { code: string }).code, "upstream_http_error");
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
  const graphql = {
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        variables: { input: { query: { category?: string } } };
      };
      const category = body.variables.input.query.category ?? "all";
      calls.push(category);
      return graphQLResponse({ items: [{ title: `${category}-result` }] });
    },
  };
  const first = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    { page: { query: { category: "company" } } },
    { graphql },
  );
  const second = await resolveTemplateFunctionOutboundValues(
    { updates: descriptor },
    { page: { query: { category: "product" } } },
    { graphql },
  );
  assert.deepEqual(calls, ["company", "product"]);
  assert.equal(JSON.stringify(first).includes("company-result"), true);
  assert.equal(JSON.stringify(second).includes("product-result"), true);
  assert.equal(JSON.stringify(descriptor).includes("result"), false);
});
