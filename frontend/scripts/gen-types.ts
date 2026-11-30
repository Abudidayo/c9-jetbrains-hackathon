// Generates src/contract/*.ts from ../contract/*.schema.json (the single source of truth, see docs/API_CONTRACT.md).
//
//   npm run gen:types     write the files
//   npm run check:types   exit 1 if the committed files are stale (used by CI and by a unit test)
//
// Run with Node's built-in TypeScript support; nothing here needs a build step.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compile } from "json-schema-to-typescript";
import { format, resolveConfig } from "prettier";

const frontendDir = fileURLToPath(new URL("..", import.meta.url));
const schemaDir = fileURLToPath(new URL("../../contract/", import.meta.url));

export const TARGETS = [
  { schema: "match-timeline.schema.json", output: "src/contract/match-timeline.ts" },
  { schema: "board-doc.schema.json", output: "src/contract/board-doc.ts" },
  { schema: "utility-dataset.schema.json", output: "src/contract/utility-dataset.ts" },
  { schema: "scout-teams.schema.json", output: "src/contract/scout-teams.ts" },
] as const;

export interface GeneratedFile {
  output: string;
  path: string;
  content: string;
}

export async function generate(): Promise<GeneratedFile[]> {
  const files: GeneratedFile[] = [];
  for (const { schema, output } of TARGETS) {
    const path = `${frontendDir}${output}`;
    const schemaJson = JSON.parse(readFileSync(`${schemaDir}${schema}`, "utf8")) as object;
    const banner = [
      "/**",
      " * GENERATED FILE - DO NOT EDIT.",
      ` * Source: contract/${schema}`,
      " * Regenerate with `npm run gen:types` (from frontend/). CI fails if this file is stale.",
      " */",
    ].join("\n");
    const raw = await compile(schemaJson, schema, {
      bannerComment: banner,
      additionalProperties: false,
      format: false,
      cwd: schemaDir,
    });
    const options = (await resolveConfig(path)) ?? {};
    files.push({ output, path, content: await format(raw, { ...options, parser: "typescript" }) });
  }
  return files;
}

/** Outputs whose committed content differs from what the schemas generate (a missing file counts as stale). */
export async function staleOutputs(): Promise<string[]> {
  const stale: string[] = [];
  for (const file of await generate()) {
    let current: string | null = null;
    try {
      current = readFileSync(file.path, "utf8");
    } catch {
      /* missing */
    }
    if (current !== file.content) stale.push(file.output);
  }
  return stale;
}

async function main() {
  if (process.argv.includes("--check")) {
    const stale = await staleOutputs();
    if (stale.length > 0) {
      console.error(`Generated types are stale: ${stale.join(", ")}. Run \`npm run gen:types\` and commit.`);
      process.exitCode = 1;
      return;
    }
    console.log("Generated types are up to date.");
    return;
  }
  for (const file of await generate()) {
    writeFileSync(file.path, file.content);
    console.log(`wrote ${file.output}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
