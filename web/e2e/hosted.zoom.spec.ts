import { expect, test, type Locator, type Page } from "@playwright/test";
import { drawingTools, pickRound, roundLoaded } from "./support/roundPlayer";

/**
 * Zooming the map (D-067): only the map's content zooms, every control keeps its place and size, and whatever turns a
 * point on screen into a point of the map stays right. Invented sample only.
 */
const game = "/library/games/practice.1.ascent";
/** A full match, with ten players and many uses of each ability. */
const fullGame = "/library/games/showmatch.1.ascent";
const board = (page: Page) => page.locator(".review-map .map-board");

async function openMap(page: Page, address = game) {
  await page.goto(address);
  await roundLoaded(page);
  await expect(drawingTools(page).getByRole("button", { name: "Move" })).toBeEnabled();
}

type Box = { x: number; y: number; width: number; height: number };

/** The part of the board the live map shows, from its viewBox. */
async function viewBox(page: Page): Promise<Box> {
  const [x, y, width, height] = (await board(page).getAttribute("viewBox"))!.split(" ").map(Number);
  return { x, y, width, height };
}

const zoomOf = async (page: Page) => 1024 / (await viewBox(page)).width;

/** Waits until the viewBox stops changing (a button's zoom glides). */
async function settled(page: Page) {
  let last = "";
  await expect.poll(async () => {
    const now = await board(page).getAttribute("viewBox");
    const same = now === last;
    last = now ?? "";
    return same;
  }, { intervals: [60, 60, 60, 120] }).toBe(true);
}

/** The point of the board under a point on screen. */
const boardAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const svg = document.querySelector<SVGSVGElement>(".review-map .map-board")!;
  const point = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!.inverse());
  return { x: point.x, y: point.y };
}, [x, y]);

/** Where a point of the board is on screen. */
const screenAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const svg = document.querySelector<SVGSVGElement>(".review-map .map-board")!;
  const point = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
  return { x: point.x, y: point.y };
}, [x, y]);

async function zoomInTimes(page: Page, times: number) {
  for (let step = 0; step < times; step += 1) await page.getByRole("button", { name: "Zoom in" }).click();
  await settled(page);
}

/** Everything on screen outside the map's content: each must keep its place and size while the map zooms. */
function controls(page: Page): Record<string, Locator> {
  return {
    header: page.locator("header").first(),
    tabs: page.getByRole("tab", { name: "Replay" }),
    evaluation: page.getByRole("tab", { name: "Evaluation" }),
    tools: drawingTools(page),
    zoom: page.getByRole("group", { name: "Zoom" }),
    zoomIn: page.getByRole("button", { name: "Zoom in" }),
    homie: page.locator(".ask-opener"),
    camera: page.getByRole("button", { name: "Take a snapshot" }),
    player: page.getByRole("group", { name: "What happened" }),
    play: page.getByRole("button", { name: /^(Play|Pause)$/ }),
    gear: page.getByRole("button", { name: "Settings", exact: true }),
    side: page.locator(".review-side-column"),
    mapArea: page.locator(".review-map"),
  };
}

async function boxes(page: Page) {
  const found: Record<string, Box | null> = {};
  for (const [name, locator] of Object.entries(controls(page))) found[name] = await locator.boundingBox();
  return found;
}

for (const [width, height] of [[1440, 900], [1920, 1080]] as const) {
  test(`the wheel zooms towards the pointer and nothing else moves at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openMap(page);
    const before = await boxes(page);
    const area = (await board(page).boundingBox())!;

    // From the whole map the map stays in the middle across while it is narrower than its box, so only the height
    // follows the pointer until it fills the box.
    const pointer = { x: area.x + area.width * .55, y: area.y + area.height * .6 };
    await page.mouse.move(pointer.x, pointer.y);
    const start = await boardAt(page, pointer.x, pointer.y);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.1);
    expect((await boardAt(page, pointer.x, pointer.y)).y).toBeCloseTo(start.y, 0);

    // Once it fills the box, the map under the pointer stays under it both ways.
    for (let notch = 0; notch < 4; notch += 1) await page.mouse.wheel(0, -100);
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(2);
    await settled(page);
    const held = await boardAt(page, pointer.x, pointer.y);
    for (let notch = 0; notch < 3; notch += 1) await page.mouse.wheel(0, -100);
    await settled(page);
    const after = await boardAt(page, pointer.x, pointer.y);
    expect(await zoomOf(page)).toBeGreaterThan(3);
    expect(Math.abs(after.x - held.x)).toBeLessThan(.5);
    expect(Math.abs(after.y - held.y)).toBeLessThan(.5);

    // Nothing outside the map's content moved or changed size. The "Whole map" button joined the zoom buttons.
    const now = await boxes(page);
    for (const [name, box] of Object.entries(before)) {
      if (name === "zoom") continue;
      expect(now[name], name).toEqual(box);
    }
    expect(now.zoom!.x).toBe(before.zoom!.x);
    expect(now.zoom!.y).toBe(before.zoom!.y);
    await expect(page.getByRole("button", { name: "Whole map" })).toBeVisible();
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

    // It zooms no further than six times, and back out to the whole map.
    for (let notch = 0; notch < 12; notch += 1) await page.mouse.wheel(0, -200);
    await settled(page);
    expect(await zoomOf(page)).toBeCloseTo(6, 5);
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    for (let notch = 0; notch < 20; notch += 1) await page.mouse.wheel(0, 200);
    await settled(page);
    expect(await viewBox(page)).toEqual({ x: 0, y: 0, width: 1024, height: 1024 });
    await expect(page.getByRole("button", { name: "Whole map" })).toHaveCount(0);
  });
}

test("the buttons and keys zoom, the Move tool drags the map, and Whole map goes back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const area = (await board(page).boundingBox())!;
  // At the whole map nothing moves, so there is no grab hand.
  await expect(board(page)).toHaveCSS("cursor", "auto");
  await expect(page.getByRole("button", { name: "Zoom out" })).toBeDisabled();

  await zoomInTimes(page, 2);
  expect(await zoomOf(page)).toBeCloseTo(2.25, 5);
  await expect(board(page)).toHaveCSS("cursor", "grab");

  // A drag on an empty spot with the Move tool moves the map with the pointer.
  const from = { x: area.x + area.width * .5, y: area.y + area.height * .5 };
  const under = await boardAt(page, from.x, from.y);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 120, from.y - 80, { steps: 6 });
  await page.mouse.up();
  const moved = await boardAt(page, from.x - 120, from.y - 80);
  expect(Math.abs(moved.x - under.x)).toBeLessThan(1);
  expect(Math.abs(moved.y - under.y)).toBeLessThan(1);

  // However far it is dragged, the map stays in sight.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3000, from.y + 3000, { steps: 8 });
  await page.mouse.up();
  const corner = await viewBox(page);
  const shown = await boardAt(page, area.x + 1, area.y + 1);
  expect(shown.x).toBeGreaterThanOrEqual(-1);
  expect(shown.y).toBeGreaterThanOrEqual(-1);
  expect(corner.x).toBeLessThan(200);

  // The keys, when nothing is being typed: + zooms in, - zooms out, 0 shows the whole map.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  const level = await zoomOf(page);
  await page.keyboard.press("+");
  await settled(page);
  expect(await zoomOf(page)).toBeCloseTo(level * 1.5, 3);
  await page.keyboard.press("-");
  await settled(page);
  expect(await zoomOf(page)).toBeCloseTo(level, 3);
  await page.keyboard.press("0");
  await settled(page);
  expect(await viewBox(page)).toEqual({ x: 0, y: 0, width: 1024, height: 1024 });

  await zoomInTimes(page, 1);
  await page.getByRole("button", { name: "Whole map" }).click();
  await settled(page);
  expect(await viewBox(page)).toEqual({ x: 0, y: 0, width: 1024, height: 1024 });
  await expect(page.getByRole("button", { name: "Whole map" })).toHaveCount(0);
});

test("the keyboard stops only on players in sight, and keeps its place when Whole map goes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page, fullGame);
  await pickRound(page, 1);
  const stops = () => page.locator(".review-map .map-player:not([inert]):not([tabindex='-1'])");
  await expect(stops()).toHaveCount(10);
  await page.getByRole("button", { name: "Zoom in" }).focus();
  await page.keyboard.press("Enter");
  await settled(page);
  await page.keyboard.press("Enter");
  await settled(page);
  const area = (await board(page).boundingBox())!;
  for (const face of await page.locator(".review-map .map-player:not([inert])").all()) {
    const box = (await face.boundingBox())!;
    const [x, y] = [box.x + box.width / 2 - area.x, box.y + box.height / 2 - area.y];
    const inSight = x >= 0 && y >= 0 && x <= area.width && y <= area.height;
    expect(await face.evaluate((node: HTMLElement) => node.tabIndex)).toBe(inSight ? 0 : -1);
  }
  expect(await stops().count()).toBeLessThan(10);

  // Whole map goes with its own press, and Zoom out turns off: Zoom in takes the keyboard's place.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Whole map" })).toBeFocused();
  await page.keyboard.press("Enter");
  await settled(page);
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeFocused();
  await expect(stops()).toHaveCount(10);
  await page.keyboard.press("Enter");
  await settled(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await settled(page);
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeFocused();

  // After a click with the mouse, Space still plays the round.
  await zoomInTimes(page, 1);
  await page.getByRole("button", { name: "Whole map" }).click();
  await settled(page);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("the marks of uses grow gently on a zoomed Utility map, as the faces do", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page, fullGame);
  await page.getByRole("tab", { name: "Utility", exact: true }).click();
  await page.locator(".utility-face").nth(1).click();
  await page.locator(".utility-ability").nth(1).click();
  const mark = page.locator(".review-map .utility-mark").first();
  await expect(mark).toBeVisible();
  const before = (await mark.boundingBox())!.width;
  await zoomInTimes(page, 3);
  expect((await mark.boundingBox())!.width / before).toBeCloseTo(Math.sqrt(1.5 ** 3), 1);
});

/** Opens the Utility map of the full match at 1280 by 720, and the list of the first mark that stacks several uses. */
async function openUses(page: Page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openMap(page, fullGame);
  await page.getByRole("tab", { name: "Utility", exact: true }).click();
  await page.locator(".review-map .utility-mark[aria-expanded]").first().click();
  const list = page.locator(".utility-uses");
  await expect(list.getByRole("button").first()).toBeFocused();
  return list;
}

test("the wheel over a mark's list of uses scrolls the list to its last use, and leaves the map as it is", async ({ page }) => {
  const list = await openUses(page);
  const [height, shown] = await list.evaluate((node) => [node.scrollHeight, node.clientHeight]);
  expect(height).toBeGreaterThan(shown);
  const before = await viewBox(page);
  await list.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => list.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(1);
  expect(await viewBox(page)).toEqual(before);
});

test("Tab never scrolls the zoomed map away from its controls, with a list of uses zoomed out of sight", async ({ page }) => {
  const list = await openUses(page);
  await page.mouse.move(140, 310);
  for (let notch = 0; notch < 4; notch += 1) await page.mouse.wheel(0, -480);
  await settled(page);
  const map = (await page.locator(".review-map").boundingBox())!;
  expect((await list.boundingBox())!.x).toBeGreaterThan(map.x + map.width);
  await page.keyboard.press("Tab");
  expect(await page.locator(".review-map").evaluate((node) => [node.scrollLeft, node.scrollTop])).toEqual([0, 0]);
  // The focus goes on to a control in sight, never to a use that can't be seen.
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".utility-uses")))).toBe(false);
  for (const name of ["Zoom in", "Move"]) await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
});

test("with a drawing tool, the middle button moves the map and a drag draws", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await zoomInTimes(page, 2);
  await drawingTools(page).getByRole("button", { name: "Arrow" }).click();
  const area = (await board(page).boundingBox())!;
  const before = await viewBox(page);
  const at = { x: area.x + area.width * .5, y: area.y + area.height * .5 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  const after = await viewBox(page);
  expect(after.x).toBeLessThan(before.x);
  expect(after.y).toBeLessThan(before.y);
  await expect(page.locator("[data-drawing='Arrow']")).toHaveCount(0);
});

test("a drawing made while zoomed lands where it was drawn and stays there at the whole map", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const area = (await board(page).boundingBox())!;
  await page.mouse.move(area.x + area.width * .45, area.y + area.height * .45);
  for (let notch = 0; notch < 6; notch += 1) await page.mouse.wheel(0, -100);
  await settled(page);
  expect(await zoomOf(page)).toBeGreaterThan(2.5);

  await drawingTools(page).getByRole("button", { name: "Arrow" }).click();
  const start = { x: area.x + area.width * .4, y: area.y + area.height * .5 };
  const end = { x: area.x + area.width * .6, y: area.y + area.height * .35 };
  const from = await boardAt(page, start.x, start.y);
  const to = await boardAt(page, end.x, end.y);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  const arrow = page.locator("polyline[data-drawing='Arrow']");
  await expect(arrow).toHaveCount(1);
  const points = async () => (await arrow.getAttribute("points"))!.split(" ").map((pair) => pair.split(",").map(Number));
  const [first, second] = await points();
  expect(Math.abs(first[0] - from.x)).toBeLessThan(1);
  expect(Math.abs(first[1] - from.y)).toBeLessThan(1);
  expect(Math.abs(second[0] - to.x)).toBeLessThan(1);
  expect(Math.abs(second[1] - to.y)).toBeLessThan(1);

  // Back at the whole map it is on the same place of the map, drawn where that place now is.
  await page.getByRole("button", { name: "Whole map" }).click();
  await settled(page);
  const [whole] = await points();
  expect(whole).toEqual(first);
  const spot = await screenAt(page, from.x, from.y);
  const line = (await arrow.boundingBox())!;
  expect(spot.x).toBeGreaterThan(line.x - 4);
  expect(spot.x).toBeLessThan(line.x + line.width + 4);
  expect(spot.y).toBeGreaterThan(line.y - 4);
  expect(spot.y).toBeLessThan(line.y + line.height + 4);
});

test("the heat map names the square pointed at while zoomed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await page.getByRole("tab", { name: "Heatmap" }).click();
  const spot = page.locator(".heat-slot[data-on='true'] circle").first();
  await expect(spot.or(page.getByText("Heat needs the map picture"))).toBeAttached();
  test.skip(await spot.count() === 0, "The map's picture is not installed, so there is no heat");
  const centre = { x: Number(await spot.getAttribute("cx")), y: Number(await spot.getAttribute("cy")) };

  const tip = page.locator(".heat-tip");
  const pointAt = async () => {
    const at = await screenAt(page, centre.x, centre.y);
    await page.mouse.move(at.x + 30, at.y + 30);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await expect(tip).toBeVisible();
    return at;
  };
  await pointAt();
  const words = await tip.textContent();
  expect(words).toContain("Near");

  const area = (await board(page).boundingBox())!;
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  for (let notch = 0; notch < 7; notch += 1) await page.mouse.wheel(0, -100);
  await settled(page);
  expect(await zoomOf(page)).toBeGreaterThan(3);
  // Zooming closes the details; the square is still there to point at, wherever it is now.
  await expect(tip).toBeHidden();
  const drag = await screenAt(page, centre.x, centre.y);
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width / 2 - (drag.x - area.x - area.width / 2),
    area.y + area.height / 2 - (drag.y - area.y - area.height / 2), { steps: 6 });
  await page.mouse.up();
  const at = await pointAt();
  expect(await tip.textContent()).toBe(words);
  const square = (await page.locator(".heat-square").boundingBox())!;
  expect(at.x).toBeGreaterThan(square.x);
  expect(at.x).toBeLessThan(square.x + square.width);
  expect(at.y).toBeGreaterThan(square.y);
  expect(at.y).toBeLessThan(square.y + square.height);
});

test("a snapshot of a box on the zoomed map keeps that part, and a click still takes the whole map", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await zoomInTimes(page, 2);
  const area = (await board(page).boundingBox())!;
  const a = { x: area.x + area.width * .35, y: area.y + area.height * .3 };
  const b = { x: area.x + area.width * .65, y: area.y + area.height * .75 };
  const from = await boardAt(page, a.x, a.y);
  const to = await boardAt(page, b.x, b.y);

  await page.getByRole("button", { name: "Take a snapshot" }).click();
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  const note = page.getByRole("dialog").filter({ has: page.locator(".map-board") });
  const picture = note.locator(".map-board").first();
  await expect(picture).toBeVisible();
  const [x, y, width, height] = (await picture.getAttribute("viewBox"))!.split(" ").map(Number);
  expect(Math.abs(x - from.x)).toBeLessThan(1.5);
  expect(Math.abs(y - from.y)).toBeLessThan(1.5);
  expect(Math.abs(x + width - to.x)).toBeLessThan(1.5);
  expect(Math.abs(y + height - to.y)).toBeLessThan(1.5);
  // The picture of a snapshot never zooms: it shows the box, not the live zoom.
  expect(await zoomOf(page)).toBeCloseTo(2.25, 5);
  await note.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Take a snapshot" }).click();
  await page.mouse.click(area.x + area.width / 2, area.y + area.height / 2);
  const whole = page.getByRole("dialog").filter({ has: page.locator(".map-board") }).locator(".map-board").first();
  await expect(whole).toHaveAttribute("viewBox", "0 0 1024 1024");
});

test("the zoom stays across tabs, rounds and playback", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const area = (await board(page).boundingBox())!;
  await page.mouse.move(area.x + area.width * .4, area.y + area.height * .7);
  for (let notch = 0; notch < 6; notch += 1) await page.mouse.wheel(0, -100);
  await settled(page);
  const kept = await viewBox(page);

  for (const tab of ["Utility", "Heatmap", "Stats", "Replay"]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(board(page)).toBeVisible();
    // The heat map's board sits between its notes and its scale, so the same zoom shows a little less height there.
    if (tab === "Heatmap") expect(await zoomOf(page)).toBeCloseTo(1024 / kept.width, 5);
    else expect(await viewBox(page), tab).toEqual(kept);
  }
  await pickRound(page, 2);
  await roundLoaded(page);
  expect(await viewBox(page)).toEqual(kept);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  expect(await viewBox(page)).toEqual(kept);
  await page.getByRole("slider", { name: "Time in round" }).fill("20");
  expect(await viewBox(page)).toEqual(kept);
});

test("turning the map keeps the same spot in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const area = (await board(page).boundingBox())!;
  await zoomInTimes(page, 3);
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 90, middle.y + 60, { steps: 5 });
  await page.mouse.up();
  const before = await boardAt(page, middle.x, middle.y);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  await gear.click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("group", { name: "View from" }).getByRole("button", { pressed: false }).click();
  await page.keyboard.press("Escape");
  await settled(page);
  const after = await boardAt(page, middle.x, middle.y);
  // Half a turn: the same spot is where the map's middle mirrors it.
  expect(Math.abs(after.x - (1024 - before.x))).toBeLessThan(1);
  expect(Math.abs(after.y - (1024 - before.y))).toBeLessThan(1);
  expect(await zoomOf(page)).toBeCloseTo(3.375, 3);
});

test("on a narrow screen the wheel still scrolls the page, and a pinch zooms", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const area = (await board(page).boundingBox())!;
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop)).toBeGreaterThan(0);
  expect(await viewBox(page)).toEqual({ x: 0, y: 0, width: 1024, height: 1024 });

  await page.evaluate(() => window.scrollTo(0, 0));
  const box = (await board(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // A trackpad pinch reaches the page as a wheel with Ctrl held.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.3);
  const zoom = await zoomOf(page);
  // Zoomed, a plain wheel still scrolls the page and leaves the zoom.
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollTop)).toBeGreaterThan(0);
  expect(await zoomOf(page)).toBeCloseTo(zoom, 5);
  await expect(page.getByRole("group", { name: "Zoom" })).toBeVisible();
});

test("the line above the map stays readable when the zoomed map reaches it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library/games/showmatch.1.ascent");
  await page.getByRole("tab", { name: "Utility", exact: true }).click();
  const line = page.locator(".review-map .map-notices").locator(".utility-key [aria-hidden]");
  await expect(line).toBeVisible();
  const before = await line.boundingBox();
  await zoomInTimes(page, 3);
  expect(await line.boundingBox()).toEqual(before);
  // What is painted on top at the line's ends and middle is the line itself, not the map.
  expect(await line.evaluate((element) => {
    const { left, width, top, height } = element.getBoundingClientRect();
    return [.05, .5, .95].every((part) => element.contains(document.elementFromPoint(left + width * part, top + height / 2)));
  })).toBe(true);
});
