import assert from "node:assert/strict";
import test from "node:test";
import {
  createTemplateFunctionRuntimeDescriptor,
  findPublicTemplateFunction,
  invokeTemplateFunctionRuntime,
  resolveTemplateFunctionRuntimeValues,
  templateReferencesTemplateFunctionRuntime,
} from "./template-function-runtime";

const descriptor = createTemplateFunctionRuntimeDescriptor({
  tokenKey: "system.any_future_function",
  functionKind: "runtime",
  handlerKey: "custom.future_handler",
  functionConfig: { query: { q: "{{@root.page.query.q}}" } },
  outputType: "json",
});

test("describes arbitrary registered tokens without a shell allowlist", () => {
  assert.ok(descriptor);
  assert.equal(templateReferencesTemplateFunctionRuntime(
    "{{system.any_future_function.ok}}",
    { any_future_function: descriptor },
  ), true);
  assert.equal(templateReferencesTemplateFunctionRuntime(
    "{{content.title}}",
    { any_future_function: descriptor },
  ), false);
});

test("resolves through one generic runtime invocation and memoizes", async () => {
  let calls = 0;
  let received: Record<string, unknown> | undefined;
  const dependencies = {
    invoke: async (payload: Record<string, unknown>) => {
      calls += 1;
      received = payload;
      return { ok: true, items: [1] };
    },
  };
  const memo = new Map<string, Promise<unknown>>();
  const system = { any_future_function: descriptor };
  const context = {
    siteKey: "external",
    releaseChannel: "preview" as const,
    page: { query: { q: "test" } },
    templateHtml: "{{system.any_future_function.ok}}",
  };
  const first = await resolveTemplateFunctionRuntimeValues(system, context, dependencies, memo);
  const second = await resolveTemplateFunctionRuntimeValues(system, context, dependencies, memo);
  assert.deepEqual(first, { any_future_function: { ok: true, items: [1] } });
  assert.deepEqual(second, first);
  assert.equal(calls, 1);
  assert.equal(received?.tokenKey, "system.any_future_function");
  assert.equal((received?.context as Record<string, unknown>).siteKey, "external");
});

test("does not invoke a function absent from the current template", async () => {
  let calls = 0;
  const result = await resolveTemplateFunctionRuntimeValues(
    { any_future_function: descriptor },
    {
      siteKey: "external",
      releaseChannel: "preview",
      page: {},
      templateHtml: "{{content.title}}",
    },
    { invoke: async () => { calls += 1; return {}; } },
  );
  assert.deepEqual(result, { any_future_function: undefined });
  assert.equal(calls, 0);
});

test("validates bounded runtime responses", async () => {
  const binding = {
    async fetch() {
      return Response.json({ ok: true, value: { current: 2026 } });
    },
  };
  assert.deepEqual(
    await invokeTemplateFunctionRuntime(binding, { version: 1 }),
    { current: 2026 },
  );
  await assert.rejects(
    invokeTemplateFunctionRuntime({
      async fetch() { return Response.json({ ok: false, error: "not_registered" }, { status: 422 }); },
    }, { version: 1 }),
    /not_registered/,
  );
});

test("selects only a referenced, service-authenticated public template function", () => {
  const make = (tokenKey: string, authentication: string) => createTemplateFunctionRuntimeDescriptor({
    tokenKey, functionKind: "runtime", handlerKey: "outbound.public_status", outputType: "json",
    functionConfig: { outbound: { service: "public_status", authentication } },
  });
  const system = {
    protected: make("system.protected", "user-or-service"),
    public: make("system.public", "service"),
  };
  assert.equal(findPublicTemplateFunction(system, "{{system.protected.ok}}", "public_status"), undefined);
  assert.equal(findPublicTemplateFunction(system, "{{system.public.ok}}", "cms_products"), undefined);
  assert.equal(findPublicTemplateFunction(system, "{{system.public.ok}}", "public_status")?.tokenKey, "system.public");
});
