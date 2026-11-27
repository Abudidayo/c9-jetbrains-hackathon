import type { MatchTimeline } from "@/contract/match-timeline";

/**
 * Why an import failed. The dialog maps each code to a heading; `ImportError.message` is the sentence shown under it.
 *  - `unsupported_file`: no importer takes this file (wrong type, several files at once, a format not built yet)
 *  - `too_large`: over the importer's size limit
 *  - `not_json`: a JSON importer got something that is not JSON
 *  - `invalid_format`: readable, but not a valid match (schema errors go in `details`)
 *  - `unsupported_game_version`: a replay from a game build newer than the converter knows
 *  - `corrupt`: the file could not be read or is damaged
 *  - `cancelled`: the person cancelled; never shown as an error
 *  - `unknown`: anything else
 */
export type ImportErrorCode =
  | "unsupported_file"
  | "too_large"
  | "not_json"
  | "invalid_format"
  | "unsupported_game_version"
  | "corrupt"
  | "cancelled"
  | "unknown";

export class ImportError extends Error {
  readonly code: ImportErrorCode;
  /** Readable specifics (for example the first schema errors), shown as a short list under the message. */
  readonly details: readonly string[];
  constructor(
    code: ImportErrorCode,
    message: string,
    options?: { details?: readonly string[]; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = "ImportError";
    this.code = code;
    this.details = options?.details ?? [];
  }
}

export interface ImportProgress {
  /** Plain words for what is happening now ("Reading the file", "Checking the match format"). */
  stage: string;
  /** 0 to 1, or null when the stage has no measurable progress. */
  fraction: number | null;
}

/**
 * One way to turn a file into a MatchTimeline. Importers are discovered from `*.importer.ts` files (see `registry.ts`)
 * and do nothing else: choosing the file, showing progress, asking about the board and storing the result are the
 * import flow's job.
 *
 * Rules for an importer:
 *  - read the file in this browser only; never send it or anything derived from it over the network;
 *  - report progress through `onProgress`, and stop with `ImportError("cancelled", ...)` soon after `signal` aborts;
 *  - throw `ImportError` for every expected failure (anything else is shown as `unknown`);
 *  - return a document that already passed `validateMatchTimeline`, with `synthetic: false` unless it is a fixture.
 */
export interface MatchImporter {
  /** Stable id, for example "match-timeline-json" or "vrf". Registering the same id again replaces the importer. */
  id: string;
  /** Shown in the dialog's list of accepted types, for example "MatchTimeline JSON". */
  label: string;
  /** Lower-case extensions with the dot, for the picker's `accept` list and the dialog. */
  extensions: string[];
  /** A short note shown beside the label ("not supported yet in this build"). */
  note?: string;
  /** Cheap check on name and type only; must not read the file. */
  accepts(file: File): boolean;
  import(
    file: File,
    onProgress: (progress: ImportProgress) => void,
    signal: AbortSignal,
  ): Promise<MatchTimeline>;
}

export function cancelledError(): ImportError {
  return new ImportError("cancelled", "The import was cancelled.");
}

/** Throws the `cancelled` error once the signal has aborted. Importers call it between stages. */
export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw cancelledError();
}
