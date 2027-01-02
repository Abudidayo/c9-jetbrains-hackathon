import { expect, test, type Locator, type Page } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";

// Mid-round in the invented full match, with players spread over the map.
const game = "/library/games/showmatch.1.ascent?round=1&seconds=60";

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The faces on the map, not the copy of the hovered one drawn over them. */
const faces = (page: Page) => page.locator(".map-board > g:not(.map-player-top) .map-player");

/** Opens the round and waits for all ten players' faces. */
async function openRound(page: Page) {
  await page.goto(game);
  await roundLoaded(page);
  await expect(faces(page)).toHaveCount(10);
}

async function expectBesideFace(page: Page, face: Locator) {
  const card = page.getByRole("tooltip").and(page.locator(".map-card"));
  await expect(card).toBeVisible();
  const [cardBox, faceBox, mapBox] = await Promise.all([card, face, page.locator(".map-view")]
    .map(async element => (await element.boundingBox())!));
  // Inside the map, never over the face, and right beside it.
  expect(cardBox.x).toBeGreaterThanOrEqual(mapBox.x);
  expect(cardBox.y).toBeGreaterThanOrEqual(mapBox.y);
  expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(mapBox.x + mapBox.width);
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(mapBox.y + mapBox.height);
  expect(overlaps(cardBox, faceBox)).toBe(false);
  const apart = Math.max(cardBox.x - (faceBox.x + faceBox.width), faceBox.x - (cardBox.x + cardBox.width),
    cardBox.y - (faceBox.y + faceBox.height), faceBox.y - (cardBox.y + cardBox.height));
  expect(apart).toBeLessThanOrEqual(12);
  return cardBox;
}

test("pointing at a face keeps the plain arrow and shows the player's card beside it, not in the map's corner", async ({ page }) => {
  await openRound(page);
  const map = (await page.locator(".map-view").boundingBox())!;
  // The face nearest the middle of the map.
  const boxes = await faces(page).evaluateAll(elements => elements.map(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));
  const middle = { x: map.x + map.width / 2, y: map.y + map.height / 2 };
  const distance = (box: Box) => Math.hypot(box.x + box.width / 2 - middle.x, box.y + box.height / 2 - middle.y);
  const index = boxes.indexOf(boxes.reduce((best, box) => distance(box) < distance(best) ? box : best));
  const face = faces(page).nth(index);
  const box = boxes[index];
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const cursor = await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor,
    { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(cursor).toBe("default");
  const card = await expectBesideFace(page, face);
  // The old tip sat pinned 8 pixels in from the map's top left corner.
  expect(Math.abs(card.x - map.x - 8) < 2 && Math.abs(card.y - map.y - 8) < 2).toBe(false);
  await expect(page.locator(".map-tip")).toHaveCount(0);
  // The card says who it is, in the same words as the face's label.
  const label = (await face.getAttribute("aria-label"))!;
  await expect(page.getByRole("tooltip")).toContainText(label.split(", ")[0]);
  await page.mouse.move(2, 2);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("the card stays inside the map beside a face at each of its four edges, whatever part the board shows", async ({ page }) => {
  await openRound(page);
  const face = faces(page).first();
  for (const edge of ["left", "right", "top", "bottom"] as const) {
    // Show a part of the map that puts the face at this edge, as zooming in does, then reach it with the keyboard.
    await page.evaluate(({ edge }) => {
      const board = document.querySelector<SVGSVGElement>("svg.map-board")!;
      const map = document.querySelector(".map-view")!.getBoundingClientRect();
      const box = board.getBoundingClientRect();
      const group = document.querySelector(".map-board > g:not(.map-player-top) .map-player")!.closest("g")!;
      const [faceX, faceY] = group.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
      const span = 360;
      const scale = Math.min(box.width, box.height) / span;
      const inset = 48 * scale / 2 + 6;
      // Where the face should land on the screen, and so which part of the map to show.
      const target = {
        x: edge === "left" ? map.left + inset : edge === "right" ? map.right - inset : (map.left + map.right) / 2,
        y: edge === "top" ? map.top + inset : edge === "bottom" ? map.bottom - inset : (map.top + map.bottom) / 2,
      };
      const left = box.left + (box.width - span * scale) / 2;
      const top = box.top + (box.height - span * scale) / 2;
      board.setAttribute("viewBox",
        `${faceX - (target.x - left) / scale} ${faceY - (target.y - top) / scale} ${span} ${span}`);
    }, { edge });
    await page.mouse.move(2, 2);
    await face.focus();
    const card = await expectBesideFace(page, face);
    const faceBox = (await face.boundingBox())!;
    const map = (await page.locator(".map-view").boundingBox())!;
    const room = { left: faceBox.x - map.x, right: map.x + map.width - faceBox.x - faceBox.width, top: faceBox.y - map.y,
      bottom: map.y + map.height - faceBox.y - faceBox.height }[edge];
    expect(room, `the face is at the ${edge} edge`).toBeLessThan(12);
    const side = edge === "left" ? card.x >= faceBox.x + faceBox.width : edge === "right" ? card.x + card.width <= faceBox.x
      : true;
    expect(side, `the card is on the open side of a face at the ${edge} edge`).toBe(true);
    await face.blur();
  }
});

test("nothing on the map is picked up as text", async ({ page }) => {
  await openRound(page);
  expect(await page.locator(".map-board").evaluate(board => getComputedStyle(board).userSelect)).toBe("none");
  // A double click on a site's letter selects nothing.
  const letter = (await page.locator(".map-site-letter").first().boundingBox())!;
  await page.mouse.dblclick(letter.x + letter.width / 2, letter.y + letter.height / 2);
  expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
});

test("little homie never covers a player's card on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library/games/showmatch.1.ascent?round=1&seconds=30");
  await roundLoaded(page);
  await expect(faces(page)).toHaveCount(10);
  const card = page.locator(".map-card");
  const homie = page.locator(".ask-opener");
  let met = 0;
  // The players stand on one spot, so the keyboard goes through them one by one.
  for (const face of await faces(page).all()) {
    await face.focus();
    await expect(card.locator("strong")).toHaveText((await face.getAttribute("aria-label"))!.split(",")[0]);
    const [over, under] = await Promise.all([card, homie].map(async element => (await element.boundingBox())!));
    if (!overlaps(over, under)) continue;
    met += 1;
    // The card takes no pointer, so it is asked what lies on top with its own pointer back.
    expect(await card.evaluate((element, { x, y }) => {
      element.style.pointerEvents = "auto";
      const top = document.elementFromPoint(x, y);
      element.style.pointerEvents = "";
      return element.contains(top);
    }, {
      x: (Math.max(over.x, under.x) + Math.min(over.x + over.width, under.x + under.width)) / 2,
      y: (Math.max(over.y, under.y) + Math.min(over.y + over.height, under.y + under.height)) / 2,
    })).toBe(true);
  }
  expect(met, "a card reached little homie").toBeGreaterThan(0);
});
