import { Buffer } from "node:buffer";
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
const workerEntryFile = path.resolve(
  cwd,
  process.env.OPENOBSERVE_SOURCEMAP_WORKER_ENTRY || "terraform/.open-next/worker.js",
);
const removePublicMaps = !/^(0|false|no|off)$/i.test(
  (process.env.OPENOBSERVE_SOURCEMAP_REMOVE_PUBLIC || "true").trim(),
);

function toZipPath(filePath) {
  return path.relative(assetDir, filePath).split(path.sep).join("/");
}

const crc32Table = new Uint32Array(256);
for (let index = 0; index < crc32Table.length; index += 1) {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  crc32Table[index] = crc >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crc32Table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  return {
    date: ((year - 1980) << 9) | (month << 5) | day,
    time: (hours << 11) | (minutes << 5) | seconds,
  };
}

async function writeZipArchive(members) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const member of members) {
    const fullPath = path.join(assetDir, member);
    const fileStats = await stat(fullPath);
    const data = await readFile(fullPath);
    if (data.byteLength > 0xffffffff) {
      throw new Error(`OpenObserve source-map archive member is too large for ZIP32: ${member}`);
    }

    const name = Buffer.from(member, "utf8");
    const checksum = crc32(data);
    const { date, time } = dosDateTime(fileStats.mtime);
    const localHeader = Buffer.alloc(30 + name.byteLength);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.byteLength, 18);
    localHeader.writeUInt32LE(data.byteLength, 22);
    localHeader.writeUInt16LE(name.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);
    name.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + name.byteLength);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(data.byteLength, 20);
    centralHeader.writeUInt32LE(data.byteLength, 24);
    centralHeader.writeUInt16LE(name.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    name.copy(centralHeader, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.byteLength + data.byteLength;
  }

  const centralDirectoryOffset = offset;
  const centralDirectory = Buffer.concat(centralParts);
  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
  endOfCentralDirectory.writeUInt16LE(0, 4);
  endOfCentralDirectory.writeUInt16LE(0, 6);
  endOfCentralDirectory.writeUInt16LE(members.length, 8);
  endOfCentralDirectory.writeUInt16LE(members.length, 10);
  endOfCentralDirectory.writeUInt32LE(centralDirectory.byteLength, 12);
  endOfCentralDirectory.writeUInt32LE(centralDirectoryOffset, 16);
  endOfCentralDirectory.writeUInt16LE(0, 20);

  await writeFile(archivePath, Buffer.concat([...localParts, centralDirectory, endOfCentralDirectory]));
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

async function removeSourceMapPrecacheEntries(jsFile) {
  const source = await readFile(jsFile, "utf8");
  let removed = 0;
  const cleaned = source.replace(
    /(,?)\{url:"[^"]+\.map(?:\?[^"]*)?",revision:"[^"]*"\}(,?)/gu,
    (_match, leadingComma, trailingComma) => {
      removed += 1;
      return leadingComma && trailingComma ? leadingComma : "";
    },
  );

  if (cleaned !== source) {
    await writeFile(jsFile, cleaned);
  }
  return removed;
}

async function removeWorkerSourceMapReference() {
  if (!removePublicMaps) {
    return { removed: false, stripped: false };
  }

  const workerMapFile = `${workerEntryFile}.map`;
  let stripped = false;
  let removed = false;

  if (existsSync(workerEntryFile)) {
    stripped = await stripSourceMappingComment(workerEntryFile);
  }
  if (existsSync(workerMapFile)) {
    await rm(workerMapFile, { force: true });
    removed = true;
  }

  return { removed, stripped };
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
const precacheManifestFiles = allFiles.filter((file) => /\.(?:m?js)$/u.test(file));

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
  const workerMapCleanup = await removeWorkerSourceMapReference();
  let sourceMapPrecacheEntriesRemoved = 0;
  if (removePublicMaps) {
    for (const manifestFile of precacheManifestFiles) {
      sourceMapPrecacheEntriesRemoved += await removeSourceMapPrecacheEntries(manifestFile);
    }
    for (const sourceFile of publicSourceFiles) {
      await stripSourceMappingComment(sourceFile);
    }
    for (const mapFile of allMapFiles) {
      await rm(mapFile, { force: true });
    }
  }
  if (workerMapCleanup.removed || workerMapCleanup.stripped) {
    console.log(
      [
        "Cleaned OpenNext Worker source-map artifact",
        `source_map_precache_entries_removed=${sourceMapPrecacheEntriesRemoved}`,
        `worker_map_removed=${workerMapCleanup.removed}`,
        `worker_source_mapping_comment_stripped=${workerMapCleanup.stripped}`,
      ].join(" "),
    );
  }
  process.exit(0);
}

const sortedMembers = [...archiveMembers].sort();
await writeZipArchive(sortedMembers);

let strippedSourceComments = 0;
let removedPublicMaps = 0;
let sourceMapPrecacheEntriesRemoved = 0;
const workerMapCleanup = await removeWorkerSourceMapReference();
if (removePublicMaps) {
  for (const manifestFile of precacheManifestFiles) {
    sourceMapPrecacheEntriesRemoved += await removeSourceMapPrecacheEntries(manifestFile);
  }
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
    `source_map_precache_entries_removed=${sourceMapPrecacheEntriesRemoved}`,
    `worker_map_removed=${workerMapCleanup.removed}`,
    `worker_source_mapping_comment_stripped=${workerMapCleanup.stripped}`,
  ].join(" "),
);
