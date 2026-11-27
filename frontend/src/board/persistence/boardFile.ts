import type { BoardDoc } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import { boardFileName } from "./fileName";
import { migrateBoardDoc } from "./migrations";

/** Largest board file accepted. Real boards are well under 1 MB; this stops a wrong file from freezing the tab. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** How many validation problems an import error lists. */
export const MAX_SHOWN_ERRORS = 5;

/** The exact text of a board file: the BoardDoc and nothing else, indented so it diffs well. */
export function serializeBoard(board: BoardDoc): string {
  return `${JSON.stringify(board, null, 2)}\n`;
}

export type ParseBoardResult =
  { ok: true; board: BoardDoc } | { ok: false; title: string; details: string[] };

/** Rounded up, so a file just over the limit never reads as equal to it. */
const formatSize = (bytes: number) => `${(Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)} MB`;

/** Checks that run before the file is read: its name and its size. Returns an error title, or null when fine. */
export function checkBoardFile(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".json")) {
    return `"${file.name}" is not a .json file. Choose a board file exported from Motif Scout.`;
  }
  if (file.size > MAX_IMPORT_BYTES) {
    return `"${file.name}" is ${formatSize(file.size)}, over the ${formatSize(MAX_IMPORT_BYTES)} limit for a board file.`;
  }
  return null;
}

/** Text of a board file to a validated, current-format BoardDoc. Never throws. */
export function parseBoardText(text: string): ParseBoardResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, title: "This file is not valid JSON.", details: [] };
  }
  const migrated = migrateBoardDoc(raw);
  if (!migrated.ok) return { ok: false, title: migrated.error, details: [] };
  const validated = validateBoardDoc(migrated.doc);
  if (validated.ok) return { ok: true, board: validated.value };
  // The validator already caps its list and ends it with "... and N more"; fold that count into ours.
  const overflow = /^\.\.\. and (\d+) more$/.exec(validated.errors.at(-1) ?? "");
  const lines = overflow ? validated.errors.slice(0, -1) : validated.errors;
  const shown = lines.slice(0, MAX_SHOWN_ERRORS);
  const hidden = lines.length - shown.length + (overflow ? Number(overflow[1]) : 0);
  return {
    ok: false,
    title: "This file is not a valid board.",
    details: [...shown, ...(hidden > 0 ? [`... and ${hidden} more`] : [])],
  };
}

/** Gives the browser a text file to save. */
export function downloadTextFile(fileName: string, text: string, mimeType = "application/json"): void {
  downloadBlob(fileName, new Blob([text], { type: mimeType }));
}

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadBoardFile(board: BoardDoc): string {
  const name = boardFileName(board.name);
  downloadTextFile(name, serializeBoard(board));
  return name;
}
