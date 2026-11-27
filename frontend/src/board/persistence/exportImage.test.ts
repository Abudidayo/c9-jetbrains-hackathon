import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store";
import { LEGAL_NOTICE } from "@/shell/Footer/Footer";
import * as exportStage from "@/board/stage/exportStage";
import {
  canCopyImage,
  composeBoardImage,
  copyBoardImage,
  fitText,
  renderBoardImage,
  wrapText,
} from "./exportImage";
import { containing, sampleBoard } from "./testSupport";

const measure = (text: string) => text.length * 6;

describe("wrapText", () => {
  it("breaks at word boundaries within the width", () => {
    expect(wrapText("one two three four", 50, measure)).toEqual(["one two", "three", "four"]);
    expect(wrapText("one two three four", 1000, measure)).toEqual(["one two three four"]);
  });

  it("puts a word that is too wide on its own line and ignores extra spaces", () => {
    expect(wrapText("a  verylongwordhere  b", 30, measure)).toEqual(["a", "verylongwordhere", "b"]);
    expect(wrapText("", 30, measure)).toEqual([]);
  });

  it("wraps the Riot notice to the picture width without losing a word", () => {
    const lines = wrapText(LEGAL_NOTICE, 600, measure);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => measure(line) <= 600)).toBe(true);
    expect(lines.join(" ")).toBe(LEGAL_NOTICE);
  });
});

describe("fitText", () => {
  it("leaves short text alone and truncates long text with dots", () => {
    expect(fitText("short", 100, measure)).toBe("short");
    const fitted = fitText("a very long board name", 60, measure);
    expect(fitted.endsWith("...")).toBe(true);
    expect(measure(fitted)).toBeLessThanOrEqual(60);
  });
});

describe("composeBoardImage", () => {
  it("makes a canvas as wide as the picture and taller by the footer band", () => {
    const picture = { width: 2000, height: 1200 } as unknown as HTMLCanvasElement;
    const canvas = composeBoardImage(
      picture,
      { boardName: "Board", mapName: "Ascent", notice: LEGAL_NOTICE },
      2,
    );
    expect(canvas.width).toBe(2000);
    expect(canvas.height).toBeGreaterThan(1200);
    expect(canvas.height - 1200).toBeLessThan(200);
  });

  it("makes the band taller when the picture is narrow and the notice wraps onto more lines", () => {
    const footer = { boardName: "Board", mapName: "Ascent", notice: LEGAL_NOTICE };
    const wide = composeBoardImage({ width: 2400, height: 800 } as unknown as HTMLCanvasElement, footer, 2);
    const narrow = composeBoardImage({ width: 800, height: 800 } as unknown as HTMLCanvasElement, footer, 2);
    expect(narrow.height).toBeGreaterThan(wide.height);
  });
});

describe("renderBoardImage", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    useAppStore.getState().replaceBoard(sampleBoard());
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says so when the board is not on screen", async () => {
    vi.spyOn(exportStage, "exportViewAsDataUrl").mockReturnValue(null);
    await expect(renderBoardImage()).resolves.toMatchObject({
      ok: false,
      message: containing("not on screen"),
    });
  });

  it("explains a blocked (tainted) canvas instead of failing", async () => {
    vi.spyOn(exportStage, "exportViewAsDataUrl").mockImplementation(() => {
      throw new DOMException("tainted", "SecurityError");
    });
    await expect(renderBoardImage()).resolves.toMatchObject({
      ok: false,
      message: containing("blocked the image export"),
    });
  });

  it("reports any other export failure", async () => {
    vi.spyOn(exportStage, "exportViewAsDataUrl").mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(renderBoardImage()).resolves.toMatchObject({
      ok: false,
      message: containing("could not be turned into an image"),
    });
  });

  it("asks the stage for a 2x picture without the tool overlays", async () => {
    const spy = vi.spyOn(exportStage, "exportViewAsDataUrl").mockReturnValue(null);
    await renderBoardImage();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ pixelRatio: 2, mimeType: "image/png", hideLayers: ["overlays"] }),
    );
  });
});

describe("copying", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is available only with the async clipboard and ClipboardItem", () => {
    vi.stubGlobal("ClipboardItem", undefined);
    expect(canCopyImage()).toBe(false);
  });

  it("explains itself when the browser cannot copy images", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    await expect(copyBoardImage()).resolves.toMatchObject({
      ok: false,
      message: containing("cannot copy images"),
    });
  });
});
