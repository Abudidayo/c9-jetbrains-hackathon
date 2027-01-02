// Writes src/api/limits.ts from the service's OpenAPI schema, so the web app's limits are always the service's own
// (D-024: data shapes and their rules are defined once, in the Python service). `npm run generate:api` runs it after
// the types, and CI fails when the file written differs from the one committed.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const schemaFile = join(here, "../../../service/openapi.json");
const target = join(here, "limits.ts");

type Schema = { maxLength?: number; maxItems?: number; properties?: Record<string, Schema> };
const schemas: Record<string, Schema> = JSON.parse(readFileSync(schemaFile, "utf8")).components.schemas;

/** One number from the schema. A limit the schema no longer has stops the build, never falls back to a guess. */
function limit(path: string, read: () => number | undefined) {
  const value = read();
  if (!Number.isInteger(value)) {
    throw new Error(`service/openapi.json has no ${path} any more. Update src/api/generate-limits.ts to the new schema.`);
  }
  return value as number;
}

const limits = [
  {
    name: "textLimit",
    doc: "The most characters one evaluation text holds (TEXT_LIMIT in service/scouter/store.py).",
    value: limit("BlockText.maxLength", () => schemas.BlockText?.maxLength),
  },
  {
    name: "blockLimit",
    doc: "The most blocks one evaluation holds (BLOCK_LIMIT in service/scouter/store.py).",
    value: limit("EvaluationContent.blocks.maxItems", () => schemas.EvaluationContent?.properties?.blocks?.maxItems),
  },
  {
    name: "snapshotDrawingCount",
    doc: "The most drawings one snapshot keeps (SnapshotDrawings in service/scouter/store.py).",
    value: limit("SnapshotDrawings.maxItems", () => schemas.SnapshotDrawings?.maxItems),
  },
];

writeFileSync(target, [
  "// Generated from service/openapi.json by src/api/generate-limits.ts (`npm run generate:api`). Do not edit by hand.",
  "",
  ...limits.flatMap(({ name, doc, value }) => [`/** ${doc} */`, `export const ${name} = ${value};`]),
  "",
].join("\n"));
