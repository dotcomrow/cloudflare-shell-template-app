import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ShellStartupSplash from "../../app/ShellStartupSplash";
import {
  accessReadyForHydration,
  startupSurfaceReady,
} from "../../app/startupReadiness";
import {
  buildAppleStartupImages,
  cmsSplashImageRouteUrl,
} from "./splash-screen";

const content = {
  contentHash: "v1-splash",
  headSplashImageUrl: "/assets/splash.svg",
  slug: "home",
};

test("the shell renders the configured SVG as an active startup overlay", () => {
  const markup = renderToStaticMarkup(
    <ShellStartupSplash imageUrl={content.headSplashImageUrl} label="Starting Test" />,
  );

  assert.match(markup, /class="shell-startup-splash"/);
  assert.match(markup, /data-active="true"/);
  assert.match(markup, /src="\/assets\/splash\.svg"/);
  assert.doesNotMatch(markup, /data-standalone/);
});

test("the startup overlay is visible in regular browser and installed display modes", async () => {
  const styles = await readFile("src/app/globals.css", "utf8");

  assert.match(styles, /\.shell-startup-splash\s*\{[^}]*display:\s*grid/s);
  assert.match(styles, /\.shell-startup-splash\[data-active="true"\]\s*\{[^}]*visibility:\s*visible/s);
  assert.doesNotMatch(styles, /data-standalone/);
  assert.doesNotMatch(styles, /shell-startup-failsafe/);
  assert.match(styles, /shell-startup-content-reveal/);
});

test("startup remains covered until access and modules are ready", () => {
  const base = { imageSettled: true, minimumElapsed: true };
  assert.equal(startupSurfaceReady({ ...base, accessState: "pending", modulesState: "loading" }), false);
  assert.equal(startupSurfaceReady({ ...base, accessState: "ready", modulesState: "loading" }), false);
  assert.equal(startupSurfaceReady({ ...base, accessState: "pending", modulesState: "ready" }), false);
  assert.equal(startupSurfaceReady({ ...base, accessState: "ready", modulesState: "ready" }), true);
  assert.equal(startupSurfaceReady({ ...base, accessState: "blocked", modulesState: "waiting-access" }), true);
  assert.equal(startupSurfaceReady({ ...base, minimumElapsed: false, accessState: "ready", modulesState: "ready" }), false);
});

test("protected modules wait for the completed access gate", () => {
  assert.equal(accessReadyForHydration(false, null), true);
  assert.equal(accessReadyForHydration(true, null), false);
  assert.equal(accessReadyForHydration(true, "pending"), false);
  assert.equal(accessReadyForHydration(true, "blocked"), false);
  assert.equal(accessReadyForHydration(true, "ready"), true);
});

test("platform-specific raster launch images are derived from the SVG endpoint", () => {
  const endpoint = cmsSplashImageRouteUrl(content);
  const startupImages = buildAppleStartupImages(content);

  assert.equal(endpoint, "/api/cms/splash-image?cmsv=v1-splash&slug=home");
  assert.ok(startupImages.length > 0);
  assert.ok(startupImages.every(({ url }) =>
    url.startsWith(`${endpoint}&width=`) && url.includes("&height="),
  ));
});
