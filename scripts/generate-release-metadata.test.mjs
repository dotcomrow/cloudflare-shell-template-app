import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = new URL("./generate-release-metadata.mjs", import.meta.url).pathname;

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "shell-release-metadata-"));
  const contextPath = join(directory, "context.json");
  const notesPath = join(directory, "notes.md");
  const metadataPath = join(directory, "release-metadata.json");
  const publicMetadataPath = join(directory, "public-release-metadata.json");
  const aiPath = join(directory, "ai.txt");
  const context = {
    schemaVersion: 1,
    version: "prod-42.1",
    commit: "abcdef1234567890",
    builtAt: "2026-11-07T20:00:00Z",
    environment: "production",
    appKey: "www",
    commits: [{
      sha: "abcdef1234567890",
      shortSha: "abcdef123456",
      subject: "fix: keep the update version visible",
      fallbackSummary: "Keep the update version visible",
      category: "fix",
      author: "Example",
      authoredAt: "2026-11-07T19:00:00Z",
      filesChanged: 2,
      additions: 12,
      deletions: 3,
    }],
  };
  writeFileSync(contextPath, JSON.stringify(context), "utf8");
  return { aiPath, contextPath, metadataPath, notesPath, publicMetadataPath };
}

function build(paths) {
  execFileSync(process.execPath, [
    script,
    "build",
    "--context",
    paths.contextPath,
    "--ai-output",
    paths.aiPath,
    "--metadata-output",
    paths.metadataPath,
    "--public-metadata-output",
    paths.publicMetadataPath,
    "--notes-output",
    paths.notesPath,
  ]);
  return JSON.parse(readFileSync(paths.metadataPath, "utf8"));
}

function git(directory, ...args) {
  return execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();
}

function commit(directory, name, contents, message) {
  writeFileSync(join(directory, name), contents, "utf8");
  git(directory, "add", name);
  git(directory, "commit", "-m", message);
  return git(directory, "rev-parse", "HEAD");
}

test("uses complete AI summaries when every commit is represented", () => {
  const paths = fixture();
  writeFileSync(paths.aiPath, JSON.stringify({
    summary: "Improves shell update visibility.",
    commits: [{
      sha: "abcdef1234567890",
      summary: "Shows the target shell version throughout the update flow.",
      category: "feature",
    }],
  }), "utf8");
  const metadata = build(paths);
  assert.equal(metadata.summarySource, "ai");
  assert.equal(metadata.summary, "Improves shell update visibility.");
  assert.equal(metadata.commits[0].category, "feature");
  assert.match(readFileSync(paths.notesPath, "utf8"), /Shows the target shell version/);
});

test("falls back safely when AI output is missing or incomplete", () => {
  const paths = fixture();
  writeFileSync(paths.aiPath, '{"summary":"Incomplete","commits":[]}', "utf8");
  const metadata = build(paths);
  assert.equal(metadata.summarySource, "commit");
  assert.equal(metadata.summary, "Keep the update version visible");
  assert.equal(metadata.commits[0].summary, "Keep the update version visible");
});

test("writes a public-safe record without private repository history", () => {
  const paths = fixture();
  writeFileSync(paths.aiPath, "", "utf8");
  const metadata = build(paths);
  const publicMetadata = JSON.parse(readFileSync(paths.publicMetadataPath, "utf8"));
  assert.equal(metadata.appKey, "www");
  assert.equal(publicMetadata.appKey, "www");
  assert.equal(publicMetadata.version, metadata.version);
  assert.deepEqual(publicMetadata.commits, [{
    summary: "Keep the update version visible",
    category: "fix",
  }]);
  assert.equal("commit" in publicMetadata, false);
  assert.equal("baseRef" in publicMetadata, false);
  assert.equal("compareUrl" in publicMetadata, false);
  assert.equal("summarySource" in publicMetadata, false);
  assert.equal("releaseNotesUrl" in publicMetadata, false);
  assert.equal("sha" in publicMetadata.commits[0], false);
  assert.equal("shortSha" in publicMetadata.commits[0], false);
  assert.equal("author" in publicMetadata.commits[0], false);
  assert.equal("authoredAt" in publicMetadata.commits[0], false);
  assert.equal("filesChanged" in publicMetadata.commits[0], false);
  assert.equal("additions" in publicMetadata.commits[0], false);
  assert.equal("deletions" in publicMetadata.commits[0], false);
});

test("keeps production and preview baselines separate and ignores contract tags", () => {
  const directory = mkdtempSync(join(tmpdir(), "shell-release-range-"));
  git(directory, "init", "--initial-branch=prod");
  git(directory, "config", "user.name", "Release Test");
  git(directory, "config", "user.email", "release-test@example.com");
  git(directory, "config", "commit.gpgsign", "false");
  const productionBase = commit(directory, "one.txt", "one", "feat: production base");
  git(directory, "tag", "shell-contract-v99.0.0");
  git(directory, "tag", "shell-build-prod-2026.11.01.1.1");
  const sharedChange = commit(directory, "two.txt", "two", "fix: shared change");
  git(directory, "tag", "shell-build-preview-2026.11.02.2.1");
  const head = commit(directory, "three.txt", "three", "feat: current change");

  const contextPath = join(directory, "context.json");
  const promptPath = join(directory, "prompt.txt");
  execFileSync(process.execPath, [
    script,
    "context",
    "--output",
    contextPath,
    "--prompt-output",
    promptPath,
  ], {
    cwd: directory,
    env: {
      ...process.env,
      APP_BUILD_VERSION: "prod-2026.11.07.3.1",
      APP_BUILD_COMMIT: head,
      APP_BUILD_TIMESTAMP: "2026-11-07T20:00:00Z",
      RELEASE_ENVIRONMENT: "production",
    },
  });

  const context = JSON.parse(readFileSync(contextPath, "utf8"));
  assert.equal(context.baseRef, "shell-build-prod-2026.11.01.1.1");
  assert.equal(productionBase.length, 40);
  assert.deepEqual(context.commits.map((entry) => entry.sha), [sharedChange, head]);
});
