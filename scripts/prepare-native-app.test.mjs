import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

function fixture(t, { symbolicLink = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "suncoast-source-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "shell");
  const appRepo = join(root, "app");
  const checkoutBin = join(root, "bin");
  const project = join(appRepo, "native", "apps", "demo");
  mkdirSync(join(work, "scripts"), { recursive: true });
  mkdirSync(join(project, "store"), { recursive: true });
  mkdirSync(join(project, "legacy-android"));
  mkdirSync(join(work, "native", "android", "reply"), { recursive: true });
  mkdirSync(checkoutBin);
  copyFileSync(new URL("./prepare-native-app.mjs", import.meta.url), join(work, "scripts", "prepare-native-app.mjs"));
  writeFileSync(join(project, "pubspec.yaml"), "name: owner_built_app\n");
  writeFileSync(join(project, "store", "preview.json"), "{\"app\":\"demo\"}\n");
  writeFileSync(join(project, "legacy-android", "settings.gradle.kts"), 'include(":reply")\n');
  writeFileSync(join(work, "native", "android", "reply", "build.gradle.kts"), "// common reply module\n");
  if (symbolicLink) writeFileSync(join(project, "unsafe-link"), "../outside");
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: appRepo, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(["init", "--initial-branch=prod", "--quiet"]);
  git(["add", "."]);
  if (symbolicLink) {
    const blob = git(["hash-object", "native/apps/demo/unsafe-link"]);
    git(["update-index", "--cacheinfo", `120000,${blob},native/apps/demo/unsafe-link`]);
  }
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
    "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Reviewed app"]);
  const commit = git(["rev-parse", "HEAD"]);
  const systemGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(checkoutBin, "git"), `#!/bin/sh
if [ "$1" = clone ]; then
  [ "$*" = "clone --quiet --single-branch --depth 2 --branch prod https://github.com/example/demo.git $9" ] || exit 30
  [ "$GIT_CONFIG_VALUE_1" = false ] || exit 31
  [ -z "$SUNCOAST_NATIVE_APP_SOURCE_TOKEN" ] || exit 32
  [ -f "$GIT_CONFIG_GLOBAL" ] && [ ! -s "$GIT_CONFIG_GLOBAL" ] || exit 33
  [ "$GIT_CONFIG_KEY_2" = core.hooksPath ] && [ -d "$GIT_CONFIG_VALUE_2" ] || exit 34
  exec "$FIXTURE_SYSTEM_GIT" clone --quiet --branch prod "$FIXTURE_APP_REPO" "$9"
fi
exec "$FIXTURE_SYSTEM_GIT" "$@"
`, { mode: 0o700 });
  return {
    commit,
    staged: join(work, "native", "apps", "demo"),
    prepare(app, expected) {
      return spawnSync(process.execPath, [join(work, "scripts", "prepare-native-app.mjs"), app], {
        cwd: work,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: checkoutBin + delimiter + process.env.PATH,
          FIXTURE_APP_REPO: appRepo,
          FIXTURE_SYSTEM_GIT: systemGit,
          SUNCOAST_NATIVE_APP_SOURCES: JSON.stringify({ demo: "example/demo" }),
          SUNCOAST_NATIVE_APP_SOURCE_TOKEN: "fixture-token",
          SUNCOAST_NATIVE_APP_EXPECTED_COMMIT: expected,
        },
      });
    },
  };
}

test("hydrates only the requested app and records its reviewed prod commit", { skip: process.platform === "win32" }, t => {
  const sample = fixture(t);
  assert.equal(sample.prepare("another-app").status, 0);
  assert.equal(existsSync(sample.staged), false);
  const result = sample.prepare("demo", sample.commit);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(sample.staged, ".suncoast-source.json"))), {
    commit: sample.commit,
    categories: { interface: false, android: false, ios: false, macos: false, windows: false },
  });
  assert.equal(existsSync(join(sample.staged, "legacy-android", "reply", "build.gradle.kts")), true);
});

test("rejects a different app commit and source trees containing symbolic links", { skip: process.platform === "win32" }, t => {
  const sample = fixture(t, { symbolicLink: true });
  assert.match(sample.prepare("demo", "a".repeat(40)).stderr, /prod commit changed/);
  assert.match(sample.prepare("demo", "").stderr, /selected after the unsigned build/);
  assert.match(sample.prepare("demo", sample.commit).stderr, /tracked regular files/);
  assert.equal(existsSync(sample.staged), false);
});
