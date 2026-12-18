import { execFile as execFileCallback } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, cp, writeFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFile = promisify(execFileCallback);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const packageJson = JSON.parse(
  await readFile(path.join(projectRoot, "package.json"), "utf8"),
);

const DEFAULT_VERSION = "0.4.1";
const DEST_DIR = path.join(projectRoot, "public", "openobserve");
const PUBLIC_BASE_PATH = "/openobserve/";
const PACKAGES = [
  {
    cacheName: "openobserve-browser-rum",
    name: "@openobserve/browser-rum",
    bundleFile: "openobserve-rum.js",
    copy: "bundle",
  },
  {
    cacheName: "openobserve-browser-logs",
    name: "@openobserve/browser-logs",
    bundleFile: "openobserve-logs.js",
    copy: "file",
  },
];

function log(message) {
  console.log(`[openobserve-vendor] ${message}`);
}

function readDependencyVersion(packageName) {
  const raw =
    packageJson.dependencies?.[packageName] ??
    packageJson.devDependencies?.[packageName] ??
    "";
  const match = String(raw).match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
  return match?.[0] ?? "";
}

function resolveVersion() {
  return (
    process.env.OPENOBSERVE_BROWSER_RUM_VERSION?.trim() ||
    process.env.APP_LOG_OPENOBSERVE_BROWSER_RUM_VERSION?.trim() ||
    readDependencyVersion("@openobserve/browser-rum") ||
    DEFAULT_VERSION
  );
}

function resolveSourcePreference() {
  const normalized = (process.env.OPENOBSERVE_BROWSER_SDK_SOURCE ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "registry" || normalized === "node_modules") {
    return normalized;
  }
  return process.env.CI ? "registry" : "auto";
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function copyDirectoryContents(sourceDir, destinationDir) {
  await mkdir(destinationDir, { recursive: true });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    await cp(path.join(sourceDir, entry.name), path.join(destinationDir, entry.name), {
      recursive: true,
    });
  }
}

async function patchRumBundleChunkPublicPath(bundleFile) {
  const source = await readFile(bundleFile, "utf8");
  const patched = source.replace(
    /import\("\.\/"\+([A-Za-z_$][\w$]*\.u\([^)]+\))\)/g,
    `import("${PUBLIC_BASE_PATH}"+$1)`,
  );

  if (patched === source) {
    throw new Error(
      `Unable to patch lazy OpenObserve RUM chunk imports in ${path.relative(
        projectRoot,
        bundleFile,
      )}`,
    );
  }

  await writeFile(bundleFile, patched);
  log(
    `Patched ${path.relative(
      projectRoot,
      bundleFile,
    )} lazy chunk imports to ${PUBLIC_BASE_PATH}`,
  );
}

async function resolveTarballUrl(packageName, version) {
  const { stdout } = await execFile(
    "npm",
    ["view", `${packageName}@${version}`, "dist.tarball", "--silent"],
    { cwd: projectRoot, timeout: 30_000 },
  );
  const tarballUrl = stdout.trim();
  if (!tarballUrl) {
    throw new Error(`No tarball URL found for ${packageName}@${version}`);
  }
  return tarballUrl;
}

async function download(url, destinationFile, redirectsRemaining = 5) {
  await mkdir(path.dirname(destinationFile), { recursive: true });
  const get = url.startsWith("http://") ? httpGet : httpsGet;

  await new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      const statusCode = response.statusCode ?? 0;
      const location = response.headers.location;

      if (statusCode >= 300 && statusCode < 400 && location) {
        response.resume();
        if (redirectsRemaining <= 0) {
          reject(new Error(`Too many redirects while downloading ${url}`));
          return;
        }
        download(new URL(location, url).href, destinationFile, redirectsRemaining - 1)
          .then(resolve)
          .catch(reject);
        return;
      }

      if (statusCode < 200 || statusCode >= 300) {
        response.resume();
        reject(new Error(`Download failed for ${url}: HTTP ${statusCode}`));
        return;
      }

      const output = createWriteStream(destinationFile);
      response.pipe(output);
      output.on("finish", () => {
        output.close(resolve);
      });
      output.on("error", reject);
    });

    request.on("error", reject);
  });
}

async function extractPackageFromRegistry(packageSpec, version) {
  const cacheDir = path.join(homedir(), ".cache", packageSpec.cacheName);
  const cacheTarball = path.join(cacheDir, `${version}.tgz`);
  if (!(await exists(cacheTarball))) {
    const tarballUrl = await resolveTarballUrl(packageSpec.name, version);
    log(`Downloading ${packageSpec.name}@${version}`);
    await download(tarballUrl, cacheTarball);
  } else {
    log(`Using cached ${packageSpec.name}@${version}`);
  }

  const extractDir = path.join(tmpdir(), `${packageSpec.cacheName}-${process.pid}`);
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  await execFile("tar", ["-xzf", cacheTarball, "-C", extractDir], {
    cwd: projectRoot,
    timeout: 30_000,
  });
  return path.join(extractDir, "package", "bundle");
}

async function resolvePackageBundleDir(packageSpec, version, sourcePreference) {
  if (sourcePreference !== "node_modules") {
    try {
      return await extractPackageFromRegistry(packageSpec, version);
    } catch (error) {
      if (sourcePreference === "registry") {
        throw error;
      }
      log(
        `Registry download failed for ${packageSpec.name}@${version}; falling back to node_modules.`,
      );
    }
  }

  const bundleDir = path.join(projectRoot, "node_modules", packageSpec.name, "bundle");
  if (!(await exists(bundleDir))) {
    throw new Error(`Missing local bundle directory: ${bundleDir}`);
  }
  return bundleDir;
}

async function vendorPackage(packageSpec, version, sourcePreference) {
  const bundleDir = await resolvePackageBundleDir(packageSpec, version, sourcePreference);
  const bundleFile = path.join(bundleDir, packageSpec.bundleFile);
  if (!(await exists(bundleFile))) {
    throw new Error(`Expected bundle file not found: ${bundleFile}`);
  }

  if (packageSpec.copy === "bundle") {
    await copyDirectoryContents(bundleDir, DEST_DIR);
    await patchRumBundleChunkPublicPath(path.join(DEST_DIR, packageSpec.bundleFile));
    // Publish the SDK's own worker as an asset so its runtime need not create a blob script URL.
    const deflateModule = await readFile(
      path.join(bundleDir, "../esm/domain/deflate/deflateWorker.mjs"),
      "utf8",
    );
    const encodedWorker = deflateModule.match(/new Blob\(\[("(?:[^"\\]|\\.)*")\]\)/)?.[1];
    if (!encodedWorker) throw new Error("The OpenObserve SDK did not expose its embedded deflate worker.");
    await writeFile(path.join(DEST_DIR, "openobserve-rum-worker.js"), JSON.parse(encodedWorker));
    return;
  }

  await cp(bundleFile, path.join(DEST_DIR, packageSpec.bundleFile));
}

const version = resolveVersion();
const sourcePreference = resolveSourcePreference();
log(`Vendoring OpenObserve browser SDK assets from ${sourcePreference} at version ${version}`);

await rm(DEST_DIR, { recursive: true, force: true });
await mkdir(DEST_DIR, { recursive: true });

for (const packageSpec of PACKAGES) {
  await vendorPackage(packageSpec, version, sourcePreference);
}

log(`Wrote assets to ${path.relative(projectRoot, DEST_DIR)}`);
