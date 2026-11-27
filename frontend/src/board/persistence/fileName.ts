const MAX_BASE_LENGTH = 80;

// Characters that no common file system accepts in a name, plus control characters.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A name that is safe as a file name on every system: no separators, no control characters, bounded length. */
export function sanitizeFileName(name: string, fallback = "board"): string {
  let clean = name
    .normalize("NFC")
    .replace(FORBIDDEN, "-")
    .replace(/\s+/g, " ")
    .replace(/^[\s.-]+|[\s.-]+$/g, "");
  if (clean.length > MAX_BASE_LENGTH) clean = clean.slice(0, MAX_BASE_LENGTH).replace(/[\s.-]+$/g, "");
  if (clean === "") return fallback;
  return WINDOWS_RESERVED.test(clean) ? `_${clean}` : clean;
}

export const BOARD_FILE_SUFFIX = ".motifboard.json";

export const boardFileName = (boardName: string) => `${sanitizeFileName(boardName)}${BOARD_FILE_SUFFIX}`;

export const imageFileName = (boardName: string, mapName: string) =>
  `${sanitizeFileName(`${sanitizeFileName(boardName)}-${sanitizeFileName(mapName, "map")}`)}.png`;
