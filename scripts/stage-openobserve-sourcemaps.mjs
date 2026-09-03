import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const cwd = process.cwd();
const assetDir = path.resolve(
  cwd,
  process.env.OPENOBSERVE_SOURCEMAP_ASSET_DIR || "terraform/.open-next/assets",
);
const stagingDir = path.resolve(
  cwd,
  process.env.OPENOBSERVE_SOURCEMAP_STAGING_DIR || "terraform/.open-next/sourcemaps",
);
const archivePath = path.resolve(
  cwd,
  process.env.OPENOBSERVE_SOURCEMAP_ARCHIVE || path.join(stagingDir, "sourcemaps.zip"),
);
const removePublicMaps = !/^(0|false|no|off)$/i.test(
  (process.env.OPENOBSERVE_SOURCEMAP_REMOVE_PUBLIC || "true").trim(),
);

function toZipPath(filePath) {
  return path.relative(assetDir, filePath).split(path.sep).join("/");
}

async function collectFiles(root) {
  const files = [];

  async function visit(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }

  await visit(root);
  return files;
}

function stripSourceMappingUrl(source) {
  let next = source;
  let previous = "";
  while (next !== previous) {
    previous = next;
    next = next
      .replace(/(?:\r?\n)?\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?$/u, "\n")
      .replace(/(?:\r?\n)?\/\*# sourceMappingURL=.*?\*\/(?:\r?\n)?$/su, "\n");
  }
  return next;
}

async function stripSourceMappingComment(jsFile) {
  const source = await readFile(jsFile, "utf8");
  const stripped = stripSourceMappingUrl(source);
  if (stripped !== source) {
    await writeFile(jsFile, stripped);
    return true;
  }
  return false;
}

if (!existsSync(assetDir)) {
  throw new Error(`OpenObserve source-map asset directory does not exist: ${assetDir}`);
}

const assetStats = await stat(assetDir);
if (!assetStats.isDirectory()) {
  throw new Error(`OpenObserve source-map asset path is not a directory: ${assetDir}`);
}

await mkdir(stagingDir, { recursive: true });
await rm(archivePath, { force: true });

const allFiles = await collectFiles(assetDir);
const allMapFiles = allFiles.filter((file) => /\.map$/u.test(file));
const mapFiles = allMapFiles.filter((file) => /\.(?:m?js)\.map$/u.test(file));
const archiveMembers = new Set();
const sourceFiles = new Set();
const publicSourceFiles = new Set();

for (const mapFile of allMapFiles) {
  const sourceFile = mapFile.slice(0, -".map".length);
  if (existsSync(sourceFile)) {
    if (/\.(?:m?js|css)$/u.test(sourceFile)) {
      publicSourceFiles.add(sourceFile);
    }
    if (/\.(?:m?js)$/u.test(sourceFile)) {
      archiveMembers.add(toZipPath(sourceFile));
      sourceFiles.add(sourceFile);
    }
  }
  if (/\.(?:m?js)\.map$/u.test(mapFile)) {
    archiveMembers.add(toZipPath(mapFile));
  }
}

const metadata = {
  archive: path.relative(cwd, archivePath),
  assetDir: path.relative(cwd, assetDir),
  generatedAt: new Date().toISOString(),
  javascriptMapFileCount: mapFiles.length,
  publicMapFileCount: allMapFiles.length,
  sourceFileCount: sourceFiles.size,
  publicMapsRemoved: removePublicMaps,
};
await writeFile(
  path.join(stagingDir, "metadata.json"),
  `${JSON.stringify(metadata, null, 2)}\n`,
);

if (mapFiles.length === 0) {
  console.log(`No JavaScript source maps found under ${path.relative(cwd, assetDir)}.`);
  if (removePublicMaps) {
    for (const sourceFile of publicSourceFiles) {
      await stripSourceMappingComment(sourceFile);
    }
    for (const mapFile of allMapFiles) {
      await rm(mapFile, { force: true });
    }
  }
  process.exit(0);
}

const sortedMembers = [...archiveMembers].sort();
const zip = spawnSync("zip", ["-q", "-@", archivePath], {
  cwd: assetDir,
  encoding: "utf8",
  input: `${sortedMembers.join("\n")}\n`,
});
if (zip.status !== 0) {
  const stderr = zip.stderr ? `\n${zip.stderr.trim()}` : "";
  throw new Error(`Failed to create OpenObserve source-map archive with zip.${stderr}`);
}

let strippedSourceComments = 0;
let removedPublicMaps = 0;
if (removePublicMaps) {
  for (const sourceFile of publicSourceFiles) {
    if (await stripSourceMappingComment(sourceFile)) {
      strippedSourceComments += 1;
    }
  }
  for (const mapFile of allMapFiles) {
    await rm(mapFile, { force: true });
    removedPublicMaps += 1;
  }
}

console.log(
  [
    `Created ${path.relative(cwd, archivePath)}`,
    `js_maps=${mapFiles.length}`,
    `sources=${sourceFiles.size}`,
    `removed_public_maps=${removedPublicMaps}`,
    `stripped_source_mapping_comments=${strippedSourceComments}`,
  ].join(" "),
);
