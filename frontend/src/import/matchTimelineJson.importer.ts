import type { MatchTimeline } from "@/contract/match-timeline";
import { validateMatchTimeline } from "@/contract/validate";
import { formatBytes, hasExtension } from "./files";
import { ImportError, throwIfAborted, type ImportProgress, type MatchImporter } from "./types";

const EXTENSIONS = [".json"];

/**
 * The largest file this importer opens: 50 MB. A 30-round match at 10 Hz is about 7 MB as JSON (measured on generated
 * data: 6.8 MB), and a 50-round overtime match about 14 MB, so this leaves a margin of several times. Parsing and
 * validating 41 MB took about 85 ms in Node and a worker would hand the result back by structured clone at about the
 * same cost, so the work runs on the main thread, after an asynchronous read, with a yield between stages.
 */
export const MAX_MATCH_JSON_BYTES = 50 * 1000 * 1000;

/** How many schema errors the person sees; `validateMatchTimeline` already caps its own list. */
export const MAX_SHOWN_ERRORS = 5;

/** Lets the browser paint the new stage text and handle a click on Cancel before the next heavy step. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** JSON text to a value, or the `not_json` error. */
export function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ImportError("not_json", "This file is not valid JSON, so it cannot be a match file.", {
      details: error instanceof Error ? [error.message] : [],
      cause: error,
    });
  }
}

/** A parsed value to a validated MatchTimeline, or the `invalid_format` error with the first readable problems. */
export function toMatchTimeline(doc: unknown): MatchTimeline {
  const result = validateMatchTimeline(doc);
  if (!result.ok) {
    const version =
      typeof doc === "object" && doc !== null ? (doc as { schema_version?: unknown }).schema_version : null;
    const versionNote =
      typeof version === "string" && version !== "0.1.0"
        ? ` It uses schema version ${version}; this build reads version 0.1.0.`
        : "";
    const extra = result.errors.length - MAX_SHOWN_ERRORS;
    throw new ImportError(
      "invalid_format",
      `This JSON file is not a valid Motif Scout match (MatchTimeline).${versionNote}`,
      {
        details: [
          ...result.errors.slice(0, MAX_SHOWN_ERRORS),
          ...(extra > 0 ? [`... and ${extra} more ${extra === 1 ? "problem" : "problems"}`] : []),
        ],
      },
    );
  }
  if (result.value.rounds.length === 0) {
    throw new ImportError("invalid_format", "This match has no rounds, so there is nothing to play back.");
  }
  return result.value;
}

/** File text to a MatchTimeline in one step (for tests and callers that do not need stages). */
export function parseMatchTimelineText(text: string): MatchTimeline {
  return toMatchTimeline(parseJsonText(text));
}

const matchTimelineJsonImporter: MatchImporter = {
  id: "match-timeline-json",
  label: "MatchTimeline JSON",
  extensions: EXTENSIONS,
  accepts: (file) => hasExtension(file, EXTENSIONS) || file.type === "application/json",
  async import(file, onProgress: (progress: ImportProgress) => void, signal): Promise<MatchTimeline> {
    throwIfAborted(signal);
    if (file.size > MAX_MATCH_JSON_BYTES) {
      const size = formatBytes(file.size);
      const limit = formatBytes(MAX_MATCH_JSON_BYTES);
      throw new ImportError(
        "too_large",
        size === limit
          ? `"${file.name}" is just over the ${limit} limit for match files.`
          : `"${file.name}" is ${size}. The largest match file this build opens is ${limit}.`,
      );
    }
    onProgress({ stage: "Reading the file", fraction: null });
    let text: string;
    try {
      text = await file.text();
    } catch (error) {
      throw new ImportError(
        "corrupt",
        `"${file.name}" could not be read. It may have been moved or be damaged.`,
        {
          cause: error,
        },
      );
    }
    throwIfAborted(signal);
    onProgress({ stage: "Parsing the file", fraction: null });
    await yieldToBrowser();
    throwIfAborted(signal);
    const doc = parseJsonText(text);
    onProgress({ stage: "Checking the match format", fraction: null });
    await yieldToBrowser();
    throwIfAborted(signal);
    const match = toMatchTimeline(doc);
    onProgress({ stage: "Done", fraction: 1 });
    return match;
  },
};

export default matchTimelineJsonImporter;
