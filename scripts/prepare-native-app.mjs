import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const app = process.argv[2];
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(app ?? "")) {
  throw new Error("A valid managed app key is required.");
}

const sources = JSON.parse(process.env.SUNCOAST_NATIVE_APP_SOURCES || "{}");
if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
  throw new Error("Native app sources must be an object keyed by app.");
}
const repository = Object.hasOwn(sources, app) ? sources[app] : undefined;
const expected = process.env.SUNCOAST_NATIVE_APP_EXPECTED_COMMIT;
if (repository === undefined) {
  if (expected) throw new Error("The app source used for the build is missing.");
  process.exit(0);
}
if (typeof repository !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(repository)) {
  throw new Error("Native app source must be a GitHub owner and repository.");
}
if (expected && !/^[a-f0-9]{40}$/.test(expected)) {
  throw new Error("Invalid expected native app commit.");
}
if (expected === "") {
  throw new Error("An external source was selected after the unsigned build.");
}

const token = process.env.SUNCOAST_NATIVE_APP_SOURCE_TOKEN;
if (!token) throw new Error("The native app repository requires a Contents-read credential.");
const destination = join(root, "native", "apps", app);
if (existsSync(destination)) throw new Error("The app's source destination is already occupied.");

function runGit(args, env) {
  const result = spawnSync("git", args, { encoding: "utf8", env, timeout: 120000 });
  if (result.status !== 0) {
    const action = args[0] === "clone" ? "clone" : args[2];
    const failure = result.error?.code ?? result.status ?? "interrupted";
    throw new Error(`Could not check out the app's reviewed prod source (git ${action}: ${failure}).`);
  }
  return result.stdout.trim();
}

function requireRegularTree(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) requireRegularTree(join(dir, entry.name));
    else if (!entry.isFile()) throw new Error("Native app source must contain only directories and regular files.");
  }
}

const scratch = mkdtempSync(join(tmpdir(), "suncoast-native-source-"));
const checkout = join(scratch, "checkout");
const globalConfig = join(scratch, "gitconfig");
const hooks = join(scratch, "hooks");
const stage = mkdtempSync(join(root, ".suncoast-native-stage-"));
try {
  // Use regular files and directories since Git for Windows may reject device paths.
  writeFileSync(globalConfig, "", { mode: 0o600 });
  mkdirSync(hooks);
  const gitEnv = {
    ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1",
  };
  delete gitEnv.SUNCOAST_NATIVE_APP_SOURCE_TOKEN;
  const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
  runGit(["clone", "--quiet", "--single-branch", "--depth", "2", "--branch", "prod",
    `https://github.com/${repository}.git`, checkout], {
    ...gitEnv,
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    GIT_CONFIG_KEY_1: "http.followRedirects",
    GIT_CONFIG_VALUE_1: "false",
    GIT_CONFIG_KEY_2: "core.hooksPath",
    GIT_CONFIG_VALUE_2: hooks,
  });
  const commit = runGit(["-C", checkout, "rev-parse", "HEAD"], gitEnv);
  if (!/^[a-f0-9]{40}$/.test(commit) || (expected && expected !== commit)) {
    throw new Error("The native app prod commit changed after the build started.");
  }

  const source = join(checkout, "native", "apps", app);
  // Validate the project and its ancestors before following any checkout paths.
  const tracked = runGit(["-C", checkout, "ls-tree", "-r", "HEAD", "--", `native/apps/${app}`], gitEnv);
  if (!tracked.split("\n").some(line => line.endsWith(`\tnative/apps/${app}/pubspec.yaml`))
      || tracked.split("\n").some(line => line && !line.startsWith("100"))) {
    throw new Error("Native app source must contain only tracked regular files.");
  }
  requireRegularTree(source);
  const hasProfile = ["preview", "production"].some(channel => existsSync(join(source, "store", `${channel}.json`)));
  if (!existsSync(join(source, "pubspec.yaml")) || !hasProfile) {
    throw new Error("The repository does not contain the selected Flutter app and store profile.");
  }
  const staged = join(stage, app);
  cpSync(source, staged, { recursive: true, errorOnExist: true, force: false });
  const legacyAndroid = join(staged, "legacy-android");
  if (existsSync(legacyAndroid)) {
    cpSync(join(root, "native", "android", "reply"), join(legacyAndroid, "reply"), {
      recursive: true, errorOnExist: true, force: false,
    });
  }
  const changed = runGit(["-C", checkout, "log", "-1", "--diff-merges=first-parent",
    "--format=", "--name-only", "--", `native/apps/${app}/`], gitEnv);
  const changes = changed.split("\n").filter(path => path.startsWith(`native/apps/${app}/`))
    .map(path => path.slice(`native/apps/${app}/`.length));
  const categories = {
    interface: changes.some(path => /^(lib|modules|assets)\//.test(path)),
    android: changes.some(path => /^android\//.test(path)),
    ios: changes.some(path => /^ios\//.test(path)),
    macos: changes.some(path => /^macos\//.test(path)),
    windows: changes.some(path => /^windows\//.test(path)),
  };
  writeFileSync(join(staged, ".suncoast-source.json"), JSON.stringify({ commit, categories }) + "\n");
  mkdirSync(dirname(destination), { recursive: true });
  renameSync(staged, destination);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `commit=${commit}\n`);
  process.stdout.write(`Prepared reviewed native app source at ${commit}.\n`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
  rmSync(stage, { recursive: true, force: true });
}
