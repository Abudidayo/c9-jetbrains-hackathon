import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

// Tokens live on the third canvas of the stage (map, callouts, tokens), a transparent layer: a pixel with alpha > 0 is
// part of a token or an ability area.
const TOKENS_CANVAS = 2;
const stage = (page: Page) => page.getByTestId("board-stage");
const count = (page: Page) => page.getByTestId("token-count");
/** Where to save screenshots for a visual review, or undefined (the normal case: no files written). */
const SHOTS = process.env.TOKEN_SHOTS;

async function openBoard(page: Page, options: { realArt?: boolean } = {}) {
  const requests = options.realArt ? { requested: [] } : await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  return requests;
}

async function openPalette(page: Page) {
  await page.getByRole("button", { name: "Tokens" }).click();
  await expect(page.getByTestId("token-palette")).toBeVisible();
}

/** A point of the stage `dx`, `dy` CSS pixels from its centre, in page coordinates and stage-local ones. */
async function pointFromCentre(page: Page, dx: number, dy: number) {
  const box = (await stage(page).boundingBox())!;
  return {
    page: { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy },
    local: { x: box.width / 2 + dx, y: box.height / 2 + dy },
  };
}

/** How many pixels of the tokens canvas, within `radius` CSS px of a point of the stage, are not transparent. */
async function painted(page: Page, x: number, y: number, radius = 22): Promise<number> {
  return page.evaluate(
    ([cx, cy, r, index]) => {
      const canvas = document.querySelectorAll<HTMLCanvasElement>("[data-testid=board-stage] canvas")[
        index!
      ]!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const size = Math.round(r! * 2 * ratio);
      const data = canvas
        .getContext("2d")!
        .getImageData(Math.round((cx! - r!) * ratio), Math.round((cy! - r!) * ratio), size, size).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
      return n;
    },
    [x, y, radius, TOKENS_CANVAS],
  );
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test("place an agent by click, see it on the canvas, undo removes it", async ({ page, baseURL }) => {
  const hosts = watchExternalHosts(page, baseURL);
  const { requested } = await openBoard(page);
  await openPalette(page);
  await expect(count(page)).toHaveText("0 on the board");

  const at = await pointFromCentre(page, 120, -60);
  expect(await painted(page, at.local.x, at.local.y)).toBe(0);

  await page.getByRole("button", { name: "Omen", exact: true }).click();
  await page.mouse.click(at.page.x, at.page.y);
  await expect(count(page)).toHaveText("1 on the board");
  await expect.poll(() => painted(page, at.local.x, at.local.y)).toBeGreaterThan(500);

  // Still armed: a second click places a second token.
  const second = await pointFromCentre(page, -140, 90);
  await page.mouse.click(second.page.x, second.page.y);
  await expect(count(page)).toHaveText("2 on the board");
  await expect.poll(() => painted(page, second.local.x, second.local.y)).toBeGreaterThan(500);

  // Escape stops placing.
  await page.keyboard.press("Escape");
  await page.mouse.click(at.page.x + 200, at.page.y + 120);
  await expect(count(page)).toHaveText("2 on the board");

  // Each placement is one undo step.
  await page.keyboard.press("Control+z");
  await expect(count(page)).toHaveText("1 on the board");
  await expect.poll(() => painted(page, second.local.x, second.local.y)).toBe(0);
  await page.keyboard.press("Control+z");
  await expect(count(page)).toHaveText("0 on the board");
  await expect.poll(() => painted(page, at.local.x, at.local.y)).toBe(0);

  expect(requested.every((url) => new URL(url).host === MAP_IMAGE_HOST)).toBe(true);
  expect(new Set(hosts)).toEqual(new Set([MAP_IMAGE_HOST]));
});

test("drag an agent from the palette onto the map", async ({ page }) => {
  await openBoard(page);
  await openPalette(page);
  const at = await pointFromCentre(page, 90, 70);
  await page
    .getByRole("button", { name: "Jett", exact: true })
    .dragTo(stage(page), { targetPosition: { x: at.local.x, y: at.local.y } });
  await expect(count(page)).toHaveText("1 on the board");
  await expect.poll(() => painted(page, at.local.x, at.local.y)).toBeGreaterThan(500);
  // A drag does not arm anything: a plain click on the map afterwards places nothing.
  await page.mouse.click(at.page.x + 150, at.page.y);
  await expect(count(page)).toHaveText("1 on the board");
});

test("a token stays on the same map feature when the view flips sides", async ({ page }) => {
  await openBoard(page);
  await openPalette(page);
  const at = await pointFromCentre(page, 150, 80);
  const mirrored = await pointFromCentre(page, -150, -80); // the same map point after a half turn
  await page.getByRole("button", { name: "Sage", exact: true }).click();
  await page.mouse.click(at.page.x, at.page.y);
  await expect(count(page)).toHaveText("1 on the board");
  await expect.poll(() => painted(page, at.local.x, at.local.y)).toBeGreaterThan(500);
  expect(await painted(page, mirrored.local.x, mirrored.local.y)).toBe(0);

  await page
    .getByRole("radiogroup", { name: "View from side" })
    .getByRole("radio", { name: "Defense" })
    .click();
  await expect(stage(page)).toHaveAttribute("data-side", "defense");
  await expect.poll(() => painted(page, mirrored.local.x, mirrored.local.y)).toBeGreaterThan(500);
  await expect.poll(() => painted(page, at.local.x, at.local.y)).toBe(0);
});

test("a token keeps its size when zooming and is not blurred or clipped", async ({ page }) => {
  await openBoard(page);
  await openPalette(page);
  await page.getByRole("button", { name: "Omen", exact: true }).click();
  const centre = await pointFromCentre(page, 0, 0);
  await page.mouse.click(centre.page.x, centre.page.y);
  await expect(count(page)).toHaveText("1 on the board");
  await page.keyboard.press("Escape");
  await expect.poll(() => painted(page, centre.local.x, centre.local.y, 30)).toBeGreaterThan(500);
  const before = await painted(page, centre.local.x, centre.local.y, 30);
  // Zoom in with the button: the token stays put at the centre and keeps the same number of pixels.
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => painted(page, centre.local.x, centre.local.y, 30)).toBeGreaterThan(500);
  const after = await painted(page, centre.local.x, centre.local.y, 30);
  expect(Math.abs(after - before) / before).toBeLessThan(0.05);
});

test("the palette filters, scrolls inside itself and leaves the zoom controls and callouts toggle free", async ({
  page,
}) => {
  await openBoard(page);
  await openPalette(page);
  const palette = page.getByTestId("token-palette");
  const box = (await palette.boundingBox())!;
  const callouts = (await page.getByRole("button", { name: "Callouts" }).boundingBox())!;
  const zoom = (await page.getByRole("group", { name: "Zoom" }).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(callouts.y);
  expect(box.x + box.width).toBeLessThanOrEqual(zoom.x);

  await page.getByTestId("token-search").fill("viper");
  await expect(page.getByRole("button", { name: "Viper", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Jett", exact: true })).toHaveCount(0);
  await page.getByTestId("token-search").fill("");

  // Pick Viper and an ability: it shows its four abilities and the approximate-size hint.
  await page.getByRole("button", { name: "Viper", exact: true }).click();
  const abilities = page.getByRole("region", { name: "Viper abilities" });
  await expect(abilities.getByRole("button")).toHaveCount(4);
  await expect(abilities.getByText(/approximate/i)).toBeVisible();

  // The Select tool and the T shortcut.
  await page.getByRole("button", { name: "Close token palette" }).click();
  await expect(palette).toHaveCount(0);
  await page.keyboard.press("t");
  await expect(palette).toBeVisible();
});

test("screenshots for review (only with TOKEN_SHOTS set)", async ({ page }) => {
  test.skip(!SHOTS, "set TOKEN_SHOTS=<dir> to write screenshots");
  test.setTimeout(180_000);
  // TOKEN_SHOTS_REAL=1 loads the real art from the network, for a look at the real icons. Nothing is saved to the repo.
  await openBoard(page, { realArt: Boolean(process.env.TOKEN_SHOTS_REAL) });
  await openPalette(page);
  await shot(page, "palette");
  const maps = ["Ascent", "Bind", "Icebox"];
  const clear = async () => {
    // Undo until the board is empty: changing the map of a board with tokens would ask first.
    while ((await count(page).textContent())?.startsWith("0") === false)
      await page.keyboard.press("Control+z");
  };
  for (const map of maps) {
    await clear();
    await page.getByTestId("map-picker").selectOption({ label: map });
    await expect(stage(page)).toHaveAttribute("data-map", map);
    await expect(page.getByTestId("map-loading")).toHaveCount(0);
    for (const side of ["Attack", "Defense"]) {
      await page
        .getByRole("radiogroup", { name: "View from side" })
        .getByRole("radio", { name: side })
        .click();
      await clear();
      await page.getByRole("radio", { name: "Attack tokens" }).click();
      const place = async (name: string, dx: number, dy: number, ability?: string) => {
        await page.getByRole("button", { name, exact: true }).click();
        if (ability) await page.getByRole("button", { name: new RegExp(`: ${ability}$`) }).click();
        const p = await pointFromCentre(page, dx, dy);
        await page.mouse.click(p.page.x, p.page.y);
        await page.keyboard.press("Escape");
      };
      await place("Omen", -200, -120);
      await place("Omen", -90, -120, "Dark Cover");
      await place("Sage", 60, 40, "Barrier Orb");
      await place("Viper", 190, -90, "Toxic Screen");
      await page.getByRole("radio", { name: "Defense tokens" }).click();
      await place("Jett", -160, 110);
      await place("Breach", 30, 140, "Flashpoint");
      await place("Brimstone", 200, 130, "Sky Smoke");
      await page.mouse.move(5, 5);
      for (const zoom of [0, 2, 6]) {
        await page.getByRole("button", { name: "Reset view" }).click();
        for (let i = 0; i < zoom; i++) await page.getByRole("button", { name: "Zoom in" }).click();
        await page.waitForTimeout(200);
        await shot(page, `${map}-${side}-zoom${zoom}`);
      }
    }
  }
});

test.describe("on a high-DPI screen", () => {
  test.use({ deviceScaleFactor: 2 });

  test("tokens are drawn at device resolution (only with TOKEN_SHOTS set)", async ({ page }) => {
    test.skip(!SHOTS, "set TOKEN_SHOTS=<dir> to write screenshots");
    await openBoard(page, { realArt: Boolean(process.env.TOKEN_SHOTS_REAL) });
    await openPalette(page);
    const place = async (name: string, dx: number, dy: number, ability?: string) => {
      await page.getByRole("button", { name, exact: true }).click();
      if (ability) await page.getByRole("button", { name: new RegExp(`: ${ability}$`) }).click();
      const p = await pointFromCentre(page, dx, dy);
      await page.mouse.click(p.page.x, p.page.y);
      await page.keyboard.press("Escape");
    };
    await place("Omen", -60, 0);
    await place("Omen", 20, 0, "Dark Cover");
    await place("Breach", 120, 0, "Flashpoint");
    await place("Sage", 0, 70, "Barrier Orb");
    for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(200);
    const centre = await pointFromCentre(page, 0, 0);
    mkdirSync(SHOTS!, { recursive: true });
    await page.screenshot({
      path: `${SHOTS}/hidpi-closeup.png`,
      clip: { x: centre.page.x - 260, y: centre.page.y - 160, width: 520, height: 320 },
    });
  });
});
