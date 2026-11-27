import assert from "node:assert/strict";
import test from "node:test";
import { createKeyedRequestCoalescer } from "./request-coalescer";

test("shares an in-flight request for the same key", async () => {
  const coalescer = createKeyedRequestCoalescer<string>();
  let calls = 0;
  let release: ((value: string) => void) | undefined;
  const request = () => {
    calls += 1;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  };

  const first = coalescer.run("same", request);
  const second = coalescer.run("same", request);
  await Promise.resolve();

  assert.equal(calls, 1);
  assert.equal(first, second);
  release?.("token");
  assert.deepEqual(await Promise.all([first, second]), ["token", "token"]);
});

test("does not share requests with different keys", async () => {
  const coalescer = createKeyedRequestCoalescer<string>();
  let calls = 0;

  const first = coalescer.run("first", async () => `value-${++calls}`);
  const second = coalescer.run("second", async () => `value-${++calls}`);

  assert.notEqual(first, second);
  assert.deepEqual(await Promise.all([first, second]), ["value-1", "value-2"]);
  assert.equal(calls, 2);
});

test("allows a new request after completion or explicit invalidation", async () => {
  const coalescer = createKeyedRequestCoalescer<number>();
  let calls = 0;

  assert.equal(await coalescer.run("key", async () => ++calls), 1);
  assert.equal(await coalescer.run("key", async () => ++calls), 2);

  const pending = coalescer.run("key", async () => ++calls);
  coalescer.clear();
  const replacement = coalescer.run("key", async () => ++calls);
  assert.deepEqual(await Promise.all([pending, replacement]), [3, 4]);
});
