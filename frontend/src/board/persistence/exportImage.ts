import { exportViewAsDataUrl } from "@/board/stage/exportStage";
import { LEGAL_NOTICE } from "@/shell/Footer/Footer";
import { useAppStore } from "@/store";
import { downloadBlob } from "./boardFile";
import { imageFileName } from "./fileName";

/** Export resolution: output pixels per CSS pixel of the board. */
export const IMAGE_PIXEL_RATIO = 2;
/** Layers that are tools' feedback rather than board content (selection handles, previews). */
const HIDDEN_LAYERS = ["overlays"] as const;

export interface FooterText {
  boardName: string;
  mapName: string;
  notice: string;
}

/** Greedy word wrap for canvas text. A word wider than the line is placed alone on its own line. */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (line !== "" && measure(candidate) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/** Truncates with an ellipsis so `text` fits `maxWidth`. */
export function fitText(text: string, maxWidth: number, measure: (text: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}...`) > maxWidth) end--;
  return `${text.slice(0, end).trimEnd()}...`;
}

const cssVar = (name: string, fallback: string) =>
  (typeof document !== "undefined" &&
    getComputedStyle(document.documentElement).getPropertyValue(name).trim()) ||
  fallback;

/** The colours and font of the app, read from the design tokens (a canvas cannot use `var()`). */
function theme() {
  return {
    background: cssVar("--color-board", "#0e1218"),
    band: cssVar("--color-surface-1", "#11151c"),
    line: cssVar("--color-border", "#262d3a"),
    text: cssVar("--color-text", "#e8ebf1"),
    muted: cssVar("--color-text-muted", "#9aa4b5"),
    font: cssVar("--font-sans", "system-ui, sans-serif"),
  };
}

/**
 * Draws the board picture and, below it, a band with the board name, the map name and the Riot notice (wrapped to the
 * picture's width). `scale` is the pixel ratio of the picture, so the band's type is the size it has in the app.
 */
export function composeBoardImage(
  picture: CanvasImageSource & { width: number; height: number },
  footer: FooterText,
  scale: number,
): HTMLCanvasElement {
  const colors = theme();
  const pad = 14 * scale;
  const titleSize = 14 * scale;
  const noticeSize = 11 * scale;
  const gap = 6 * scale;

  const measuring = document.createElement("canvas").getContext("2d");
  if (!measuring) throw new Error("A 2D canvas is not available.");
  const fontOf = (size: number, weight: number) => `${weight} ${size}px ${colors.font}`;

  measuring.font = fontOf(noticeSize, 400);
  const noticeLines = wrapText(
    footer.notice,
    picture.width - pad * 2,
    (text) => measuring.measureText(text).width,
  );
  const bandHeight = pad * 2 + titleSize + gap + noticeLines.length * noticeSize * 1.4;

  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = Math.ceil(picture.height + bandHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("A 2D canvas is not available.");

  context.drawImage(picture, 0, 0);
  context.fillStyle = colors.band;
  context.fillRect(0, picture.height, canvas.width, canvas.height - picture.height);
  context.fillStyle = colors.line;
  context.fillRect(0, picture.height, canvas.width, Math.max(1, scale));

  context.textBaseline = "top";
  const top = picture.height + pad;
  const half = (canvas.width - pad * 2) / 2;

  // Board name on the left (bold), map name on the right; each truncates rather than overlapping the other.
  context.font = fontOf(titleSize, 700);
  context.fillStyle = colors.text;
  context.textAlign = "left";
  const mapName = fitText(footer.mapName, half * 0.6, (text) => context.measureText(text).width);
  context.font = fontOf(titleSize, 400);
  const mapWidth = context.measureText(mapName).width;
  context.font = fontOf(titleSize, 700);
  const boardName = fitText(
    footer.boardName,
    canvas.width - pad * 2 - mapWidth - pad,
    (text) => context.measureText(text).width,
  );
  context.fillText(boardName, pad, top);

  context.font = fontOf(titleSize, 400);
  context.fillStyle = colors.muted;
  context.textAlign = "right";
  context.fillText(mapName, canvas.width - pad, top);

  context.font = fontOf(noticeSize, 400);
  context.textAlign = "left";
  noticeLines.forEach((line, index) =>
    context.fillText(line, pad, top + titleSize + gap + index * noticeSize * 1.4),
  );
  return canvas;
}

export type ImageResult = { ok: true; blob: Blob; fileName: string } | { ok: false; message: string };

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The exported picture could not be read back."));
    image.src = url;
  });

const canvasToBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));

/** The current view as a PNG with the footer band, or the reason it could not be made. Never throws. */
export async function renderBoardImage(): Promise<ImageResult> {
  const board = useAppStore.getState().board;
  if (!board) return { ok: false, message: "There is no board to export." };

  let dataUrl: string | null;
  try {
    dataUrl = exportViewAsDataUrl({
      pixelRatio: IMAGE_PIXEL_RATIO,
      mimeType: "image/png",
      hideLayers: HIDDEN_LAYERS,
      background: theme().background,
    });
  } catch (error) {
    const blocked = error instanceof DOMException && error.name === "SecurityError";
    return {
      ok: false,
      message: blocked
        ? "The browser blocked the image export because the map picture came from another site without permission. The board file export still works."
        : "The board view could not be turned into an image.",
    };
  }
  if (dataUrl === null) {
    return { ok: false, message: "The board is not on screen, so there is nothing to turn into an image." };
  }

  try {
    const picture = await loadImage(dataUrl);
    const canvas = composeBoardImage(
      picture,
      { boardName: board.name, mapName: board.map.name, notice: LEGAL_NOTICE },
      IMAGE_PIXEL_RATIO,
    );
    const blob = await canvasToBlob(canvas);
    if (!blob)
      return {
        ok: false,
        message: "The image is too large for this browser to create. Zoom out and try again.",
      };
    return { ok: true, blob, fileName: imageFileName(board.name, board.map.name) };
  } catch {
    return { ok: false, message: "The image could not be created." };
  }
}

export async function downloadBoardImage(): Promise<ImageResult> {
  const result = await renderBoardImage();
  if (result.ok) downloadBlob(result.fileName, result.blob);
  return result;
}

/** True when the browser can put an image on the clipboard. The Copy image command is hidden otherwise. */
export function canCopyImage(): boolean {
  return (
    typeof ClipboardItem !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function"
  );
}

/**
 * Copies the board image. The clipboard item is handed over as a promise, which keeps the click's permission to write
 * while the image is still being drawn (Safari requires this).
 */
export async function copyBoardImage(): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!canCopyImage())
    return { ok: false, message: "This browser cannot copy images. Use Export image instead." };
  let failure = "The image could not be copied.";
  const blob = renderBoardImage().then((result) => {
    if (!result.ok) {
      failure = result.message;
      throw new Error(result.message);
    }
    return result.blob;
  });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return { ok: true };
  } catch {
    return { ok: false, message: failure };
  }
}
