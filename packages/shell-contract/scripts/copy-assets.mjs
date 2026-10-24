import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const distRoot = join(packageRoot, "dist");
const assetsRoot = join(distRoot, "assets");
const sources = ["schemas", "catalog"];
const entries = [];

await mkdir(assetsRoot, { recursive: true });

for (const source of sources) {
  const sourceRoot = join(packageRoot, source);
  const targetRoot = join(assetsRoot, source);
  await cp(sourceRoot, targetRoot, { recursive: true });
  for (const fileName of (await readdir(sourceRoot)).sort()) {
    if (!fileName.endsWith(".json")) continue;
    const bytes = await readFile(join(sourceRoot, fileName));
    entries.push({
      path: `${source}/${basename(fileName)}`,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
    });
  }
}

await writeFile(
  join(assetsRoot, "assets-manifest.json"),
  `${JSON.stringify({ generatedBy: "@dotcomrow/shell-contract", entries }, null, 2)}\n`,
  "utf8",
);
