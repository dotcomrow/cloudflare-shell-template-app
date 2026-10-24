import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const tag = process.argv[2]?.trim();
const packageJsonPath = fileURLToPath(new URL("../package.json", import.meta.url));
const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
const expected = `shell-contract-v${packageJson.version}`;

if (tag !== expected) {
  throw new Error(`Release tag ${JSON.stringify(tag)} must exactly match ${expected}.`);
}

console.log(`Release tag ${tag} matches ${packageJson.name}@${packageJson.version}.`);
