import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const packageJson = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
const catalog = JSON.parse(await readFile(join(packageRoot, "catalog/contract.catalog.json"), "utf8"));

if (catalog.name !== packageJson.name) {
  throw new Error(`Catalog name ${catalog.name} does not match package name ${packageJson.name}.`);
}
if (catalog.packageVersion !== packageJson.version) {
  throw new Error(`Catalog packageVersion ${catalog.packageVersion} does not match ${packageJson.version}.`);
}

const schemaRoot = join(packageRoot, "schemas");
const schemaFiles = (await readdir(schemaRoot)).filter((file) => file.endsWith(".json")).sort();
if (schemaFiles.length === 0) throw new Error("At least one JSON Schema is required.");

const ids = new Set();
for (const fileName of schemaFiles) {
  const schema = JSON.parse(await readFile(join(schemaRoot, fileName), "utf8"));
  if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
    throw new Error(`${fileName} must use JSON Schema draft 2020-12.`);
  }
  if (typeof schema.$id !== "string" || !schema.$id) throw new Error(`${fileName} is missing $id.`);
  if (ids.has(schema.$id)) throw new Error(`Duplicate schema $id: ${schema.$id}`);
  ids.add(schema.$id);
}

for (const [name, relativePath] of Object.entries(catalog.schemas)) {
  const expectedFile = relativePath.replace("../schemas/", "");
  if (!schemaFiles.includes(expectedFile)) throw new Error(`Catalog schema ${name} points to missing ${relativePath}.`);
}

console.log(`Validated ${schemaFiles.length} schemas and contract catalog ${catalog.contractVersion}.`);
