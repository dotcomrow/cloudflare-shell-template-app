import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const contract = readFileSync(new URL("../packages/shell-contract/src/runtime.ts", import.meta.url), "utf8");
const inventory = readFileSync(new URL("../docs/flutter-shell-parity.md", import.meta.url), "utf8");
const capabilityType = contract.match(/export type ShellCapabilityName\s*=([^;]+);/);
assert(capabilityType, "Could not read ShellCapabilityName from the shared web contract.");

const expected = [...capabilityType[1].matchAll(/"([a-z]+)"/g)].map(([, name]) => name);
assert(expected.length > 0, "The shell contract has no recognized capabilities.");
const documented = [...inventory.matchAll(/^\| `([a-z]+)` \| [^|]+ \| [^|]+ \|$/gm)].map(([, name]) => name);
assert.deepEqual(documented.sort(), expected.sort(), "Give each shared web capability one Flutter coverage and verification row.");
