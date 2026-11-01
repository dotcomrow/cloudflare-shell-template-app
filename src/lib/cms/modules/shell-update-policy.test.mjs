import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const sourceUrl = new URL("./shell-update-policy.ts", import.meta.url);
const source = await readFile(sourceUrl, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: sourceUrl.pathname,
}).outputText;
const policy = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

test("treats a controller-less registration as initial setup", () => {
  assert.equal(policy.classifyShellUpdateRegistration({
    installing: {},
    waiting: null,
    active: null,
  }, false), "initializing");
  assert.equal(policy.shouldSurfaceShellUpdateWorker(false), false);
});

test("does not start another check while an update is installing or waiting", () => {
  assert.equal(policy.classifyShellUpdateRegistration({
    installing: {},
    waiting: null,
    active: {},
  }, true), "installing");
  assert.equal(policy.classifyShellUpdateRegistration({
    installing: null,
    waiting: {},
    active: {},
  }, true), "waiting");
});

test("allows checks only for an active controlled registration", () => {
  assert.equal(policy.classifyShellUpdateRegistration(null, true), "missing");
  assert.equal(policy.classifyShellUpdateRegistration({
    installing: null,
    waiting: null,
    active: {},
  }, true), "updatable");
  assert.equal(policy.classifyShellUpdateRegistration({
    installing: null,
    waiting: null,
    active: null,
  }, true), "idle");
});

test("bounds a hanging service-worker update check", async () => {
  await assert.rejects(
    policy.waitForShellUpdateResult(new Promise(() => undefined), 5),
    (error) => error?.name === "ShellUpdateTimeoutError",
  );
});

test("returns completed checks and honors aborts", async () => {
  assert.equal(await policy.waitForShellUpdateResult(Promise.resolve("ready"), 50), "ready");

  const controller = new AbortController();
  const pending = policy.waitForShellUpdateResult(new Promise(() => undefined), 100, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error) => error?.name === "ShellUpdateAbortedError");
});
