import type { ImportErrorCode } from "./types";

/** The heading the dialog shows for each failure; the sentence under it is `ImportError.message`. */
export const ERROR_HEADINGS: Record<ImportErrorCode, string> = {
  unsupported_file: "This file type is not supported",
  too_large: "This file is too large",
  not_json: "This is not a JSON file",
  invalid_format: "This is not a valid match file",
  unsupported_game_version: "This game version is not supported yet",
  corrupt: "This file could not be read",
  cancelled: "The import was cancelled",
  unknown: "The import failed",
};

/** The one sentence about where a file goes. Shown wherever a file can be chosen or dropped. */
export const PRIVACY_STATEMENT =
  "The file is read in your browser and stays on this device. Nothing is uploaded.";

/** The library's standing line. */
export const STORED_HERE_ONLY = "Stored in this browser only.";
