#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const defaultTargets = [".open-next/server-functions/default/handler.mjs"];
const inputTargets = process.argv.slice(2);
const targets = inputTargets.length > 0 ? inputTargets : defaultTargets;

const prefetchHintGuard = 'endsWith("/server/prefetch-hints.json")';
const sriManifestGuard = 'endsWith("/server/subresource-integrity-manifest.json")';
const handleMissingGuard = 'typeof handleMissing<"u"&&handleMissing';
const missingManifestPattern =
  /throw new Error\(`Unexpected loadManifest\(\$\{(path\d+)\}\) call!`\)/;

let patchedFiles = 0;

for (const rawTarget of targets) {
  const targetPath = resolve(rawTarget);

  if (!existsSync(targetPath)) {
    console.error(`[patch-prefetch-hints] Missing file: ${rawTarget}`);
    process.exitCode = 1;
    continue;
  }

  const source = readFileSync(targetPath, "utf8");

  if (
    source.includes(prefetchHintGuard) &&
    source.includes(sriManifestGuard) &&
    source.includes(handleMissingGuard)
  ) {
    console.log(`[patch-prefetch-hints] Already patched: ${rawTarget}`);
    continue;
  }

  let matched = false;
  const patched = source.replace(missingManifestPattern, (match, pathVar) => {
    matched = true;
    return `if(${pathVar}.endsWith("/server/prefetch-hints.json"))return{};if(${pathVar}.endsWith("/server/subresource-integrity-manifest.json"))return{};if(typeof handleMissing<"u"&&handleMissing)return{};${match}`;
  });

  if (!matched) {
    console.error(
      `[patch-prefetch-hints] Could not find loadManifest throw guard in: ${rawTarget}`,
    );
    process.exitCode = 1;
    continue;
  }

  writeFileSync(targetPath, patched, "utf8");
  patchedFiles += 1;
  console.log(`[patch-prefetch-hints] Patched: ${rawTarget}`);
}

if (process.exitCode) {
  process.exit(process.exitCode);
}

if (patchedFiles === 0) {
  console.log("[patch-prefetch-hints] No files needed patching.");
}
