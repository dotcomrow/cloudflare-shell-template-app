#!/usr/bin/env node

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const publicDir = join(repoRoot, "public");
const openNextAssetsDir = join(repoRoot, ".open-next", "assets");

function fail(message) {
  console.error(`[patch-service-worker] ${message}`);
  process.exit(1);
}

function toDisplayPath(filePath) {
  return relative(repoRoot, filePath) || basename(filePath);
}

function readText(filePath) {
  return readFileSync(filePath, "utf8");
}

function assertBrowserSafeWorker(filePath) {
  const source = readText(filePath);
  if (/\brequire\s*\(/.test(source)) {
    fail(`${toDisplayPath(filePath)} contains a CommonJS require() call`);
  }
}

if (!existsSync(publicDir)) {
  fail("Missing public directory. Run the Next/PWA build before this patch.");
}

if (!existsSync(openNextAssetsDir)) {
  fail("Missing .open-next/assets directory. Run opennextjs-cloudflare build first.");
}

const publicSwPath = join(publicDir, "sw.js");
if (!existsSync(publicSwPath)) {
  fail("Missing public/sw.js. next-pwa did not generate a service worker.");
}

const publicAssetNames = readdirSync(publicDir).filter(
  (name) =>
    name === "sw.js" ||
    /^worker-[A-Za-z0-9_.-]+\.js$/.test(name) ||
    /^workbox-[A-Za-z0-9_.-]+\.js$/.test(name),
);

const workerAssetNames = publicAssetNames.filter((name) => /^worker-/.test(name));
const workboxAssetNames = publicAssetNames.filter((name) => /^workbox-/.test(name));

if (workerAssetNames.length === 0) {
  fail("Missing public/worker-*.js. next-pwa did not build the custom push worker.");
}

if (workboxAssetNames.length === 0) {
  fail("Missing public/workbox-*.js. next-pwa did not build the Workbox runtime.");
}

for (const name of publicAssetNames) {
  assertBrowserSafeWorker(join(publicDir, name));
}

mkdirSync(openNextAssetsDir, { recursive: true });

for (const name of readdirSync(openNextAssetsDir)) {
  if (/^worker-[A-Za-z0-9_.-]+\.js(?:\.map)?$/.test(name)) {
    unlinkSync(join(openNextAssetsDir, name));
    console.log(`[patch-service-worker] Removed stale ${name}`);
  }
}

for (const name of publicAssetNames) {
  const source = join(publicDir, name);
  const target = join(openNextAssetsDir, name);
  copyFileSync(source, target);
  console.log(`[patch-service-worker] Copied ${toDisplayPath(source)} -> ${toDisplayPath(target)}`);
}

const openNextSwPath = join(openNextAssetsDir, "sw.js");
const openNextSwSource = readText(openNextSwPath);
const workerImport = openNextSwSource.match(/importScripts\(["']\/?(worker-[^"']+\.js)["']\)/);

if (!workerImport) {
  fail(".open-next/assets/sw.js does not import the custom worker asset.");
}

if (!openNextSwSource.includes("SKIP_WAITING")) {
  fail(".open-next/assets/sw.js does not expose message-triggered update activation.");
}

if (/importScripts\([^)]*\),self\.skipWaiting\(\)/.test(openNextSwSource)) {
  fail(".open-next/assets/sw.js activates updates unconditionally instead of waiting for UpdateService.");
}

const importedWorkerPath = join(openNextAssetsDir, workerImport[1]);
if (!existsSync(importedWorkerPath)) {
  fail(`.open-next/assets/sw.js imports missing asset: ${workerImport[1]}`);
}

for (const name of readdirSync(openNextAssetsDir)) {
  if (name === "sw.js" || /^worker-[A-Za-z0-9_.-]+\.js$/.test(name)) {
    assertBrowserSafeWorker(join(openNextAssetsDir, name));
  }
}

console.log("[patch-service-worker] OpenNext service worker assets are browser-safe.");
