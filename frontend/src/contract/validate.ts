import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import boardDocSchema from "@schemas/board-doc.schema.json";
import matchTimelineSchema from "@schemas/match-timeline.schema.json";
import type { BoardDoc } from "./board-doc";
import type { MatchTimeline } from "./match-timeline";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/** Errors listed per failed validation; the rest are summarised ("... and 12 more"). */
const MAX_ERRORS = 10;

// Both schemas are draft 2020-12 and use `format: date-time`, so formats are on.
const ajv = new Ajv2020({ allErrors: true, strict: true, discriminator: true });
addFormats(ajv);

/**
 * The schemas model events and board items as `oneOf` of objects that each pin a `const` tag (`type`, `kind`). Marking
 * that tag as the discriminator (in memory; the schema files stay untouched) makes Ajv check only the branch the tag
 * selects, so an error names the real problem instead of every branch that did not match.
 */
function withDiscriminator<S extends object>(schema: S, union: (schema: S) => object, tag: string): S {
  const copy = structuredClone(schema);
  Object.assign(union(copy), { type: "object", discriminator: { propertyName: tag } });
  return copy;
}

const matchTimelineValidator = ajv.compile<MatchTimeline>(
  withDiscriminator(matchTimelineSchema, (s) => s.$defs.Event, "type"),
);
const boardDocValidator = ajv.compile<BoardDoc>(
  withDiscriminator(boardDocSchema, (s) => s.properties.items.items, "kind"),
);

/** `/rounds/0/events/2/t_ms` -> `rounds[0].events[2].t_ms`; the document root is `(document)`. */
function describePath(instancePath: string): string {
  if (instancePath === "") return "(document)";
  return instancePath
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce((path, part) => (/^\d+$/.test(part) ? `${path}[${part}]` : path ? `${path}.${part}` : part), "");
}

function describeError(error: ErrorObject): string {
  const where = describePath(error.instancePath);
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "additionalProperties":
      return `${where}: unknown field "${String(params.additionalProperty)}"`;
    case "required":
      return `${where}: missing required field "${String(params.missingProperty)}"`;
    case "enum":
      return `${where}: ${error.message ?? "invalid value"} (${(params.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(", ")})`;
    default:
      return `${where}: ${error.message ?? "is invalid"}`;
  }
}

/**
 * Turns Ajv errors into short, deduplicated lines. For a nullable object (`anyOf` object or null) a failure reports the
 * object's problems; the "must be null" and "must match a schema in anyOf" lines add nothing and are dropped.
 */
export function formatErrors(errors: readonly ErrorObject[]): string[] {
  const unionPaths = new Set(
    errors.filter((e) => e.keyword === "anyOf" || e.keyword === "oneOf").map((e) => e.instancePath),
  );
  const isNullBranch = (e: ErrorObject) =>
    e.keyword === "type" &&
    (e.params as { type?: unknown }).type === "null" &&
    unionPaths.has(e.instancePath);
  const relevant = errors.filter((e) => e.keyword !== "anyOf" && e.keyword !== "oneOf" && !isNullBranch(e));
  const lines = [...new Set((relevant.length > 0 ? relevant : errors).map(describeError))];
  if (lines.length <= MAX_ERRORS) return lines;
  return [...lines.slice(0, MAX_ERRORS), `... and ${lines.length - MAX_ERRORS} more`];
}

function run<T>(validate: ValidateFunction<T>, doc: unknown): ValidationResult<T> {
  if (validate(doc)) return { ok: true, value: doc };
  return { ok: false, errors: formatErrors(validate.errors ?? []) };
}

export function validateMatchTimeline(doc: unknown): ValidationResult<MatchTimeline> {
  return run(matchTimelineValidator, doc);
}

export function validateBoardDoc(doc: unknown): ValidationResult<BoardDoc> {
  return run(boardDocValidator, doc);
}
