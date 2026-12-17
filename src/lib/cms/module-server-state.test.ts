import assert from "node:assert/strict";
import test from "node:test";
import { decodeModuleProps, encodeModuleProps } from "./modules/contract";
import {
  attachModuleServerStateDescriptors,
  renderRequestContextModuleState,
} from "./module-server-state";
import { createTemplateFunctionRuntimeDescriptor } from "./template-function-runtime";

const descriptor = createTemplateFunctionRuntimeDescriptor({
  tokenKey: "system.participation_enrollment",
  functionKind: "outbound",
  handlerKey: "notification_enrollment",
  functionConfig: { outbound: { service: "notification_enrollment" } },
  outputType: "json",
});

test("resolves configured module state before emitting client props", async () => {
  assert.ok(descriptor);
  const attached = attachModuleServerStateDescriptors({
    input: { experience: "waitlist" },
    __serverStateBindings: {
      "input.initialEnrollment": "system.participation_enrollment",
    },
  }, {
    participation_enrollment: descriptor,
  });
  const html = `<div data-cms-module-props="${encodeModuleProps(attached)}"></div>`;
  let invokedPayload: Record<string, unknown> | undefined;
  const rendered = await renderRequestContextModuleState(
    html,
    {
      siteKey: "external",
      releaseChannel: "preview",
      page: { path: "/updates" },
      browserSubscriptionProof: "proof-value",
    },
    {
      invoke: async (payload) => {
        invokedPayload = payload;
        return {
          available: true,
          permission: "granted",
          email: "person@example.com",
          emailValidationStatus: "validated",
          routineNotificationsEnabled: true,
        };
      },
    },
  );
  const encoded = rendered.match(/data-cms-module-props="([^"]+)"/)?.[1];
  const props = decodeModuleProps(encoded);
  assert.deepEqual(props, {
    input: {
      experience: "waitlist",
      initialEnrollment: {
        available: true,
        permission: "granted",
        email: "person@example.com",
        emailValidationStatus: "validated",
        routineNotificationsEnabled: true,
      },
    },
  });
  assert.equal(JSON.stringify(props).includes("__serverState"), false);
  assert.equal(
    (invokedPayload?.context as Record<string, unknown>).browserSubscriptionProof,
    "proof-value",
  );
});

test("drops invalid and unresolved bindings from client props", async () => {
  const props = {
    input: { experience: "waitlist" },
    __serverStateBindings: {
      "__proto__.polluted": "system.participation_enrollment",
      "input.missing": "system.missing",
    },
  };
  const html = `<div data-cms-module-props="${encodeModuleProps(props)}"></div>`;
  const rendered = await renderRequestContextModuleState(
    html,
    { siteKey: "external", releaseChannel: "preview", page: {} },
    { invoke: async () => assert.fail("invalid binding must not invoke") },
  );
  const encoded = rendered.match(/data-cms-module-props="([^"]+)"/)?.[1];
  assert.deepEqual(decodeModuleProps(encoded), { input: { experience: "waitlist" } });
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("Updates renders each visitor's subscription state on first render with the same public listing or article", async () => {
  assert.ok(descriptor);
  const attached = attachModuleServerStateDescriptors({
    input: { experience: "subscribe" },
    __serverStateBindings: { "input.initialEnrollment": "system.participation_enrollment" },
  }, { participation_enrollment: descriptor });
  const registered = {
    available: true,
    permission: "granted",
    email: "subscriber@example.com",
    emailValidationStatus: "validated",
    routineNotificationsEnabled: true,
  };
  const pending = {
    ...registered,
    email: "pending@example.com",
    emailValidationStatus: "pending",
    routineNotificationsEnabled: false,
  };
  const anonymous = { available: false, permission: "default" };
  const cases = [
    { proof: "registered", enrollment: registered },
    { proof: "pending", enrollment: pending },
    { proof: undefined, enrollment: anonymous },
  ];
  for (const path of ["/updates", "/updates/example-article"]) {
    const publicContent = "<article>Same public Updates snapshot</article>";
    const html = `${publicContent}<div data-cms-module-props="${encodeModuleProps(attached)}"></div>`;
    for (const { proof, enrollment } of cases) {
      const rendered = await renderRequestContextModuleState(
        html,
        { siteKey: "external", releaseChannel: "preview", page: { path }, browserSubscriptionProof: proof },
        { invoke: async ({ context }) => {
          assert.equal((context as Record<string, unknown>).browserSubscriptionProof, proof);
          return enrollment;
        } },
      );
      assert.ok(rendered.startsWith(publicContent));
      const encoded = rendered.match(/data-cms-module-props="([^"]+)"/)?.[1];
      assert.deepEqual(decodeModuleProps(encoded), {
        input: { experience: "subscribe", initialEnrollment: enrollment },
      });
    }
  }
});
