import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

const stage = (page: Page) => page.getByTestId("board-stage");
const summary = (page: Page) => page.getByTestId("board-summary");

/** Red is the default drawing colour. */
const RED = [255, 70, 85] as const;

async function openBoard(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
}

async function centreOf(page: Page) {
  const box = await stage(page).boundingBox();
  if (!box) throw new Error("no stage");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface Xy {
  x: number;
  y: number;
}

async function drag(page: Page, from: Xy, to: Xy, options: { steps?: number; shift?: boolean } = {}) {
  if (options.shift) await page.keyboard.down("Shift");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: options.steps ?? 8 });
  await page.mouse.up();
  if (options.shift) await page.keyboard.up("Shift");
}

/**
 * The colours of every layer canvas around a CSS position of the stage (a 5 x 5 pixel patch, so a diagonal stroke's
 * anti-aliased edge does not matter): the drawings sit on one of the canvases.
 */
async function layersAt(page: Page, at: Xy): Promise<number[][]> {
  return page.evaluate(({ x, y }) => {
    const host = document.querySelector("[data-testid=board-stage]")!;
    const rect = host.getBoundingClientRect();
    const out: number[][] = [];
    for (const canvas of host.querySelectorAll("canvas")) {
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const size = Math.round(5 * ratio);
      const px = canvas
        .getContext("2d")!
        .getImageData(
          Math.round((x - rect.left) * ratio) - (size >> 1),
          Math.round((y - rect.top) * ratio) - (size >> 1),
          size,
          size,
        ).data;
      for (let i = 0; i < px.length; i += 4) out.push([px[i]!, px[i + 1]!, px[i + 2]!, px[i + 3]!]);
    }
    return out;
  }, at);
}

const near = (a: number[], b: readonly number[], tolerance = 6) =>
  b.every((v, i) => Math.abs(a[i]! - v) <= tolerance);

/** Whether some layer shows `rgb` fully opaque near the point (an ink pixel; the map underneath is another colour). */
async function inkAt(page: Page, at: Xy, rgb: readonly number[] = RED): Promise<boolean> {
  return (await layersAt(page, at)).some((px) => px[3] === 255 && near(px, rgb));
}

test.describe("drawing tools", () => {
  test("draw an arrow and a freehand stroke, then undo and redo with buttons and shortcuts", async ({
    page,
    baseURL,
  }) => {
    const external = watchExternalHosts(page, baseURL);
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");

    await page.keyboard.press("a");
    await expect(page.getByRole("button", { name: "Arrow" })).toHaveAttribute("aria-pressed", "true");
    await drag(page, { x: x - 200, y: y - 100 }, { x: x + 40, y: y - 100 });
    await expect(summary(page)).toHaveAttribute("data-drawings", "1");
    await expect.poll(() => inkAt(page, { x: x - 80, y: y - 100 })).toBe(true);
    // The tool stays active after drawing (whiteboard behaviour).
    await expect(page.getByRole("button", { name: "Arrow" })).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("p");
    await drag(page, { x: x - 150, y: y + 60 }, { x: x + 120, y: y + 100 }, { steps: 24 });
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");
    // Each stroke is one undo step.
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "2");

    const undo = page.getByRole("button", { name: "Undo" });
    const redo = page.getByRole("button", { name: "Redo" });
    await expect(redo).toBeDisabled();
    await undo.click();
    await expect(summary(page)).toHaveAttribute("data-drawings", "1");
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");

    await page.keyboard.press("ControlOrMeta+z");
    await expect(summary(page)).toHaveAttribute("data-drawings", "1");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");
    await expect(undo).toBeDisabled();
    await expect.poll(() => inkAt(page, { x: x - 80, y: y - 100 })).toBe(false);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");
    await expect.poll(() => inkAt(page, { x: x - 80, y: y - 100 })).toBe(true);

    expect(new Set(external)).toEqual(new Set([MAP_IMAGE_HOST]));
  });

  test("a click without a drag draws nothing, and Escape cancels a stroke in progress", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("r");
    await page.mouse.click(x, y);
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "0");

    await page.mouse.move(x - 100, y - 50);
    await page.mouse.down();
    await page.mouse.move(x + 100, y + 50, { steps: 6 });
    await expect(summary(page)).toHaveAttribute("data-drawings", "1");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "0");
  });

  test("Shift draws a straight 45 degree line and a square", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("l");
    await drag(page, { x: x - 100, y: y + 100 }, { x: x + 60, y: y - 40 }, { shift: true });
    // Snapped to 45 degrees: the line runs along the diagonal from the start, not along the raw pointer path
    // (which passes 24 px above this point).
    await expect.poll(() => inkAt(page, { x: x - 20, y: y + 20 })).toBe(true);
    await expect.poll(() => inkAt(page, { x: x + 20, y: y - 20 })).toBe(true);

    await page.keyboard.press("r");
    await drag(page, { x: x + 100, y: y + 100 }, { x: x + 220, y: y + 160 }, { shift: true });
    // A square: 120 px each way, so the far corner is at +220, +220.
    await expect.poll(() => inkAt(page, { x: x + 220, y: y + 190 })).toBe(true);
  });

  test("select, move and delete a drawing; moving is one undo step", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("l");
    await drag(page, { x: x - 150, y: y - 80 }, { x: x + 150, y: y - 80 });
    await page.keyboard.press("v");

    await page.mouse.click(x, y - 80);
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
    // Clicking empty map clears it (above the pin bar, which floats at the bottom while something is selected).
    await page.mouse.click(x, y + 120);
    await expect(summary(page)).toHaveAttribute("data-selected", "0");

    await drag(page, { x, y: y - 80 }, { x, y: y + 20 });
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "2");
    await expect.poll(() => inkAt(page, { x: x - 100, y: y + 20 })).toBe(true);
    await expect.poll(() => inkAt(page, { x: x - 100, y: y - 80 })).toBe(false);

    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => inkAt(page, { x: x - 100, y: y - 80 })).toBe(true);

    await page.keyboard.press("Delete");
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");
    await expect(summary(page)).toHaveAttribute("data-selected", "0");
  });

  test("duplicate, nudge and select all with the keyboard", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("c");
    await drag(page, { x: x - 60, y: y }, { x: x - 60, y: y - 70 });
    await page.keyboard.press("v");
    await page.mouse.click(x - 60, y - 70);
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
    await page.keyboard.press("ControlOrMeta+d");
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ControlOrMeta+a");
    await expect(summary(page)).toHaveAttribute("data-selected", "2");
    await page.keyboard.press("Escape");
    await expect(summary(page)).toHaveAttribute("data-selected", "0");
  });

  test("a marquee with Shift selects what it touches, and a plain drag on empty map still pans", async ({
    page,
  }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("l");
    await drag(page, { x: x - 120, y: y - 120 }, { x: x - 40, y: y - 120 });
    await drag(page, { x: x + 40, y: y + 120 }, { x: x + 120, y: y + 120 });
    await page.keyboard.press("v");
    await drag(page, { x: x - 200, y: y - 160 }, { x: x + 10, y: y - 80 }, { shift: true });
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
    const before = await layersAt(page, { x: x + 100, y: y + 120 });
    // Plain drag on empty map pans: the second line is no longer where it was.
    await drag(page, { x: x + 200, y: y - 60 }, { x: x + 200, y: y - 180 });
    await expect.poll(() => layersAt(page, { x: x + 100, y: y + 120 })).not.toEqual(before);
    await expect(summary(page)).toHaveAttribute("data-selected", "1");
  });

  test("the eraser removes what the pointer crosses, in one undo step", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("l");
    await drag(page, { x: x - 100, y: y - 60 }, { x: x + 100, y: y - 60 });
    await drag(page, { x: x - 100, y: y + 20 }, { x: x + 100, y: y + 20 });
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");
    await page.keyboard.press("e");
    await drag(page, { x, y: y - 120 }, { x, y: y + 80 }, { steps: 20 });
    await expect(summary(page)).toHaveAttribute("data-drawings", "0");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(summary(page)).toHaveAttribute("data-drawings", "2");
  });

  test("place a text note, edit it with a double click, and delete it by emptying it", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("n");
    await page.mouse.click(x - 120, y - 60);
    const editor = page.getByTestId("note-editor");
    await expect(editor).toBeFocused();
    await page.keyboard.type("Smoke here");
    await page.keyboard.press("Enter");
    await page.keyboard.type("then peek");
    await expect(editor).toHaveValue("Smoke here\nthen peek");
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(summary(page)).toHaveAttribute("data-notes", "1");
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "1");

    await page.keyboard.press("v");
    await page.mouse.dblclick(x - 120 + 30, y - 60 + 12);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("Smoke here\nthen peek");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Edited");
    // Clicking away commits.
    await page.mouse.click(x + 200, y + 150);
    await expect(editor).toHaveCount(0);
    await expect(summary(page)).toHaveAttribute("data-notes", "1");
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "2");

    // The relabelled note is hit-testable once the canvas has redrawn, a frame after the commit.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await page.mouse.dblclick(x - 120 + 20, y - 60 + 12);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("Edited");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(summary(page)).toHaveAttribute("data-notes", "0");

    // A note left empty is never created.
    await page.keyboard.press("n");
    await page.mouse.click(x, y);
    await page.keyboard.press("Escape");
    await expect(summary(page)).toHaveAttribute("data-notes", "0");
  });

  test("colour and width restyle the selection, and set the next drawing otherwise", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.getByRole("radio", { name: "Green" }).click();
    await page.getByRole("radio", { name: "Thick stroke" }).click();
    await page.keyboard.press("l");
    await drag(page, { x: x - 100, y: y - 40 }, { x: x + 100, y: y - 40 });
    await expect.poll(() => inkAt(page, { x: x, y: y - 40 }, [61, 220, 132])).toBe(true);

    await page.keyboard.press("v");
    await page.mouse.click(x, y - 40);
    await page.getByRole("radio", { name: "Cyan" }).click();
    await expect.poll(() => inkAt(page, { x, y: y - 40 }, [46, 197, 255])).toBe(true);
    await expect(summary(page)).toHaveAttribute("data-undo-steps", "2");
    await expect(page.getByRole("radio", { name: "Cyan" })).toHaveAttribute("aria-checked", "true");
  });

  test("a drawing stays on the same map feature when the side is flipped", async ({ page }) => {
    await openBoard(page);
    const { x, y } = await centreOf(page);
    await page.keyboard.press("l");
    await drag(page, { x: x - 160, y: y - 90 }, { x: x - 40, y: y - 90 });
    await expect.poll(() => inkAt(page, { x: x - 100, y: y - 90 })).toBe(true);
    await expect(stage(page)).toHaveAttribute("data-rotation", "90");

    await page.getByRole("radio", { name: "Defense" }).click();
    await expect(stage(page)).toHaveAttribute("data-rotation", "270");
    // The view turned half a turn about its centre, so the same map point is at the mirrored screen position.
    await expect.poll(() => inkAt(page, { x: x + 100, y: y + 90 })).toBe(true);
    await expect.poll(() => inkAt(page, { x: x - 100, y: y - 90 })).toBe(false);
  });
});

// Screenshots for visual review: `DRAWING_SHOTS=/some/dir npx playwright test drawing.spec.ts -g screenshots`.
const SHOTS = process.env.DRAWING_SHOTS;

/** A busy 256 px square (rings and noise), so strokes are checked against more than a flat colour. */
function busyPng(): Buffer {
  const size = 256;
  const rows: Buffer[] = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let yy = 0; yy < size; yy++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let xx = 0; xx < size; xx++) {
      const ring = Math.sin(Math.hypot(xx - 128, yy - 128) / 6) * 0.5 + 0.5;
      const tile = ((xx >> 5) + (yy >> 5)) % 2 === 0 ? 0.25 : 0;
      const v = 70 + ring * 90 + tile * 120 + rnd() * 28;
      row.set([v * 0.9, v * 0.95, v], 1 + xx * 3);
    }
    rows.push(row);
  }
  const chunk = (type: string, body: Buffer) => {
    const typed = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const out = Buffer.alloc(typed.length + 8);
    out.writeUInt32BE(body.length, 0);
    typed.copy(out, 4);
    out.writeUInt32BE(crc32(typed), typed.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("screenshots", () => {
  test.skip(!SHOTS, "set DRAWING_SHOTS to a directory to write them");
  test.use({ deviceScaleFactor: 2 });

  for (const map of ["Ascent", "Icebox"]) {
    for (const side of ["Attack", "Defense"]) {
      test(`${map} ${side}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.route(`https://${MAP_IMAGE_HOST}/**`, (route) =>
          route.fulfill({
            status: 200,
            contentType: "image/png",
            headers: { "access-control-allow-origin": "*" },
            body: busyPng(),
          }),
        );
        await page.goto("/");
        await expect(stage(page)).toBeVisible();
        await page.getByTestId("map-picker").selectOption({ label: map });
        await page.getByRole("radio", { name: side }).click();
        await expect(page.getByTestId("map-loading")).toHaveCount(0);
        const { x, y } = await centreOf(page);

        const colours = ["Red", "Yellow", "Cyan", "White", "Black", "Green"];
        const pick = (i: number) => page.getByRole("radio", { name: colours[i % colours.length]! }).click();
        let i = 0;
        const shape = async (key: string, from: Xy, to: Xy, steps = 10) => {
          await pick(i++);
          await page.keyboard.press(key);
          await drag(page, from, to, { steps });
        };
        await page.getByRole("radio", { name: "Medium stroke" }).click();
        await shape("a", { x: x - 220, y: y - 150 }, { x: x - 60, y: y - 120 });
        await shape("l", { x: x - 220, y: y - 60 }, { x: x - 60, y: y - 20 });
        await shape("r", { x: x + 20, y: y - 170 }, { x: x + 170, y: y - 90 });
        await shape("c", { x: x + 100, y: y - 20 }, { x: x + 170, y: y - 20 });
        await page.getByRole("radio", { name: "Thick stroke" }).click();
        await pick(i++);
        await page.keyboard.press("p");
        await page.mouse.move(x - 200, y + 60);
        await page.mouse.down();
        for (let k = 1; k <= 60; k++) {
          const t = k / 60;
          await page.mouse.move(x - 200 + t * 180, y + 110 + Math.sin(t * Math.PI * 3) * 40);
        }
        await page.mouse.up();
        await page.getByRole("radio", { name: "Thin stroke" }).click();
        await shape("a", { x: x + 20, y: y + 80 }, { x: x + 200, y: y + 160 });
        await page.getByRole("radio", { name: "White" }).click();
        await page.keyboard.press("n");
        await page.mouse.click(x - 40, y + 40);
        await page.keyboard.type("Hold angle\nutility first");
        await page.keyboard.press("Escape");
        await page.keyboard.press("v");
        await page.mouse.click(x - 140, y - 135);
        await page.mouse.move(x + 260, y + 200);

        for (const [label, wheel] of [
          ["100", 0],
          ["50", -3],
          ["300", 5],
        ] as const) {
          await page.getByRole("button", { name: "Reset view" }).click();
          for (let k = 0; k < Math.abs(wheel); k++) await page.keyboard.press(wheel < 0 ? "-" : "+");
          await page.waitForTimeout(150);
          await stage(page).screenshot({ path: join(SHOTS!, `${map}-${side}-${label}.png`) });
        }

        // The inline editor, and a selected note and freehand stroke.
        await page.getByRole("button", { name: "Reset view" }).click();
        await page.getByRole("radio", { name: "Yellow" }).click();
        await page.keyboard.press("n");
        await page.mouse.click(x + 60, y + 190);
        await page.keyboard.type("Rotate B on\nthe smoke");
        await page.waitForTimeout(100);
        await stage(page).screenshot({ path: join(SHOTS!, `${map}-${side}-editor.png`) });
        await page.keyboard.press("Escape");
        await page.keyboard.press("v");
        await page.mouse.click(x - 40 + 10, y + 40 + 10);
        await page.keyboard.down("Shift");
        await page.mouse.click(x - 100, y + 118);
        await page.keyboard.up("Shift");
        await page.mouse.move(x + 260, y - 200);
        await page.waitForTimeout(150);
        await stage(page).screenshot({ path: join(SHOTS!, `${map}-${side}-selected.png`) });
      });
    }
  }
  test.beforeAll(() => {
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  });
});
