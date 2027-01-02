import { expect, test, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import { drawingTools, expectRound, openRounds, openSettings, roundButton, roundLoaded } from "./support/roundPlayer";
import { coach } from "./support/session";

/**
 * Working on a game together (docs/LIVE_SHARING.md): the others' bubbles, their cursors, take control, and what Can view
 * takes away. These checks play the service: the signed-in person, their shared game and its live connection. Invented
 * sample only. Two people on the real service are in hosted.together.spec.ts and local.together.spec.ts.
 */
const game = "/library/games/showmatch.1.ascent";

type Spot = {
  tab: "Replay" | "Utility" | "Heatmap" | "Stats"; round_number: number | null; seconds: number; playing: boolean;
  speed: number; evaluation: "closed" | "open" | "full"; zoom?: { x: number; y: number; scale: number } | null;
  following?: string | null;
};
type Message = { type: string; [key: string]: unknown };

const person = (id: string, name: string, colour: number, spot: Spot) =>
  ({ id, name, role: "edit", colour, spot, spot_age: 0, cursor: null, typing: null });

/** Plays the service: answers hello with welcome, and keeps everything the page sends. */
async function liveService(page: Page, people: (mine: Spot) => ReturnType<typeof person>[]) {
  const sent: Message[] = [];
  let socket: WebSocketRoute | null = null;
  await page.route("**/api/rooms/room-1/ticket", (route) => route.fulfill({ json: { ticket: "ticket-1", url: null } }));
  // The room's saved work, kept here as the service keeps it, with a version for each save.
  const saved: Record<string, { content: unknown[]; version: number } | undefined> = {};
  await page.route(/\/api\/rooms\/room-1\/(drawings|evaluation)$/, async (route) => {
    const kind = route.request().url().split("/").at(-1)!;
    if (route.request().method() === "PUT") {
      const version = (saved[kind]?.version ?? 0) + 1;
      saved[kind] = { content: route.request().postDataJSON().content, version };
      return route.fulfill({ status: 204, headers: { ETag: `"${version}"` } });
    }
    const work = saved[kind];
    if (!work) return route.fulfill({ status: 404, json: { detail: "No saved work here yet." } });
    return route.fulfill({
      json: { schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content: work.content },
      headers: { ETag: `"${work.version}"` },
    });
  });
  await page.routeWebSocket(/\/api\/live$/, (route) => {
    socket = route;
    route.onMessage((data) => {
      const message = JSON.parse(String(data)) as Message;
      sent.push(message);
      if (message.type === "ping") route.send(JSON.stringify({ type: "pong" }));
    });
  });
  const lastSpot = () => [...sent].reverse().find((message) => message.type === "spot")?.spot as Spot | undefined;
  return {
    sent,
    saved,
    lastSpot,
    /** Lets the page in once it said hello, with the people made from where the page is. */
    async welcome(role: "owner" | "edit" | "view" = "edit") {
      await expect.poll(() => Boolean(socket && sent.some((message) => message.type === "hello"))).toBe(true);
      const name = await roundButton(page).getAttribute("aria-label");
      const mine: Spot = {
        tab: "Replay", round_number: Number(/^Round (\d+)/.exec(name ?? "")![1]), seconds: 0, playing: false, speed: 1,
        evaluation: "closed",
      };
      socket!.send(JSON.stringify({ type: "welcome", you: "me", name: "Alex", role, people: people(mine) }));
      await expect.poll(() => Boolean(lastSpot())).toBe(true);
    },
    send(message: Message) {
      socket!.send(JSON.stringify(message));
    },
  };
}

async function openShared(page: Page, role: "owner" | "edit" | "view" = "edit", width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => window.localStorage.setItem("scouter:signed-in", "1"));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { name: "Practice Coach", email: coach.email } }));
  await page.route(/\/api\/rooms$/, (route) => route.fulfill({
    json: [{ id: "room-1", game_id: "showmatch.1.ascent", role, owner: "Ann", members: [], grant: "invented" }],
  }));
  await page.goto(`${game}?room=room-1`);
  await roundLoaded(page);
  await expect(page.locator(".review-map .map-player").first()).toBeVisible();
}

const bubbles = (page: Page) => page.getByRole("group", { name: "People here" });
const board = (page: Page) => page.locator(".review-map .map-board");
const arrowOf = (page: Page, id: string) => page.locator(`.live-cursor[data-person="${id}"]`);

/** Where the tip of someone's arrow is on screen, once it stops gliding. */
async function tipOf(page: Page, id: string) {
  let last = "";
  await expect.poll(async () => {
    const now = await arrowOf(page, id).evaluate((node) => (node as HTMLElement).style.transform);
    const same = now === last && now !== "";
    last = now;
    return same;
  }, { intervals: [120, 120, 120, 240] }).toBe(true);
  const box = (await arrowOf(page, id).locator("svg").boundingBox())!;
  return { x: box.x + 1.5, y: box.y + 1.5 };
}

const boardAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const svg = document.querySelector<SVGSVGElement>(".review-map .map-board")!;
  const point = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!.inverse());
  return { x: point.x, y: point.y };
}, [x, y]);

const screenAt = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const svg = document.querySelector<SVGSVGElement>(".review-map .map-board")!;
  const point = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
  return { x: point.x, y: point.y };
}, [x, y]);

/** Waits until the map stops gliding after a zoom or a turn. */
async function settled(page: Page) {
  let last = "";
  await expect.poll(async () => {
    const now = await board(page).getAttribute("viewBox");
    const same = now === last;
    last = now ?? "";
    return same;
  }, { intervals: [60, 60, 60, 120] }).toBe(true);
}

/** The game point the page sends for a point on screen over the map. */
async function gamePointUnder(page: Page, live: Awaited<ReturnType<typeof liveService>>, x: number, y: number) {
  const before = live.sent.length;
  await page.mouse.move(x - 3, y - 3);
  await page.mouse.move(x, y);
  await expect.poll(() => live.sent.slice(before).some((message) => message.type === "cursor")).toBe(true);
  await page.waitForTimeout(120);
  const cursor = [...live.sent].reverse().find((message) => message.type === "cursor")!.cursor as { over: string; x: number; y: number };
  expect(cursor.over).toBe("map");
  return { x: cursor.x, y: cursor.y };
}

const near = (a: { x: number; y: number }, b: { x: number; y: number }, within = 2) => {
  expect(Math.abs(a.x - b.x), `x ${a.x} near ${b.x}`).toBeLessThan(within);
  expect(Math.abs(a.y - b.y), `y ${a.y} near ${b.y}`).toBeLessThan(within);
};

test("the others show as bubbles in the top bar; pointing at one names them and where they are", async ({ page }) => {
  const live = await liveService(page, (mine) => [
    person("sam", "Sam", 2, { ...mine }),
    person("lee", "Lee", 5, { ...mine, tab: "Utility" }),
  ]);
  await openShared(page);
  await live.welcome();
  const sam = bubbles(page).getByRole("button", { name: /^Take control: Sam, Round \d+$/ });
  await expect(sam).toBeVisible();
  await expect(bubbles(page).getByRole("button", { name: "Take control: Lee, Utility" })).toBeVisible();
  await expect(sam).toHaveText("S");
  await expect(sam).toHaveCSS("cursor", "pointer");
  await sam.hover();
  const tip = page.locator(".live-tip");
  await expect(tip).toContainText("Sam");
  await expect(tip).toContainText(/Round \d+/);
  // Right beside the bubble, and fully on screen.
  const [bubble, tipBox] = [(await sam.boundingBox())!, (await tip.boundingBox())!];
  expect(tipBox.y).toBeGreaterThanOrEqual(bubble.y + bubble.height);
  expect(tipBox.y - (bubble.y + bubble.height)).toBeLessThan(12);
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(1440);

  live.send({ type: "left", id: "lee" });
  await expect(bubbles(page).getByRole("button", { name: /Lee/ })).toHaveCount(0);
});

test("a cursor points at the same spot of the map whatever the zoom and the side the map is seen from", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const area = (await board(page).boundingBox())!;
  const point = { x: area.x + area.width * .42, y: area.y + area.height * .58 };
  const spot = await gamePointUnder(page, live, point.x, point.y);
  const onBoard = await boardAt(page, point.x, point.y);
  // Sam points there, and my own pointer moves away from the map.
  await page.mouse.move(5, 5);
  live.send({ type: "cursor", id: "sam", cursor: { over: "map", ...spot } });
  near(await tipOf(page, "sam"), point);

  // Zoomed in and moved: still on the same spot of the map.
  for (let step = 0; step < 3; step += 1) await page.getByRole("button", { name: "Zoom in" }).click();
  await settled(page);
  live.send({ type: "cursor", id: "sam", cursor: { over: "map", x: spot.x, y: spot.y + .0001 } });
  near(await tipOf(page, "sam"), await screenAt(page, onBoard.x, onBoard.y));

  // Seen from the other side: the map turns, the cursor stays on the spot.
  const settings = await openSettings(page);
  await settings.getByRole("group", { name: "View from" }).getByRole("button", { pressed: false }).click();
  await page.keyboard.press("Escape");
  await settled(page);
  live.send({ type: "cursor", id: "sam", cursor: { over: "map", x: spot.x, y: spot.y + .0002 } });
  near(await tipOf(page, "sam"), await screenAt(page, 1024 - onBoard.x, 1024 - onBoard.y));
  // It never catches the pointer.
  await expect(page.locator(".live-cursors")).toHaveCSS("pointer-events", "none");

  // Somewhere else, it is not shown.
  live.send({ type: "spot", id: "sam", spot: { ...live.lastSpot()!, tab: "Utility" } });
  await expect(arrowOf(page, "sam")).toBeHidden();
});

test("take control follows the other page, shows their frame, and ends on the X, Escape or when they leave", async ({ page }) => {
  let round = 0;
  const live = await liveService(page, (mine) => {
    round = mine.round_number === 1 ? 2 : 1;
    return [person("sam", "Sam", 2, { ...mine, round_number: round, seconds: 20, playing: false, speed: 2 })];
  });
  await openShared(page);
  await live.welcome();
  const sam = bubbles(page).getByRole("button", { name: /Sam/ });
  await sam.click();
  await expectRound(page, round);
  const frame = page.locator(".live-frame");
  await expect(frame).toBeVisible();
  await expect(frame).toHaveCSS("pointer-events", "none");
  // With high contrast colours, which take shadows away, the frame is still there.
  await page.emulateMedia({ forcedColors: "active" });
  await expect(frame).toHaveCSS("border-top-style", "solid");
  await expect(frame).toHaveCSS("border-top-width", "3px");
  await page.emulateMedia({ forcedColors: "none" });
  await expect.poll(() => live.lastSpot()).toMatchObject({ round_number: round, speed: 2, following: "sam" });
  await expect(page.getByRole("button", { name: "Fast forward, 2x" })).toBeVisible();

  // The X shows when pointing at the bubble, and ends it.
  await sam.hover();
  await expect(sam).toHaveAccessibleName("Stop taking control of Sam");
  await expect(page.locator(".live-tip")).toContainText("Stop taking control");
  await sam.click();
  await expect(frame).toHaveCount(0);
  await expect.poll(() => live.lastSpot()?.following ?? null).toBeNull();

  // Escape ends it too.
  await page.mouse.move(5, 400);
  await sam.click();
  await expect(frame).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(frame).toHaveCount(0);

  // They play on: the page plays with them. Then they leave, and a short notice says so.
  await sam.click();
  live.send({ type: "spot", id: "sam", spot: { ...live.lastSpot()!, following: null, round_number: round, seconds: 30, playing: true, speed: 2 } });
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  live.send({ type: "left", id: "sam" });
  await expect(page.getByRole("status").filter({ hasText: "Sam left" })).toBeVisible();
  await expect(frame).toHaveCount(0);
});

test("on the timeline and in the list of rounds, bubbles show where each person is", async ({ page }) => {
  const live = await liveService(page, (mine) => [
    person("sam", "Sam", 2, { ...mine, seconds: 20 }),
    person("lee", "Lee", 5, { ...mine, seconds: 20 }),
  ]);
  await openShared(page);
  await live.welcome();
  const row = page.getByRole("group", { name: "People in this round" });
  const [sam, lee] = [row.getByRole("button", { name: /Sam/ }), row.getByRole("button", { name: /Lee/ })];
  await expect(sam).toBeVisible();
  await expect(lee).toBeVisible();
  // Two at the same moment both stay clickable, and no bubble covers a kill.
  const [a, b] = [(await sam.boundingBox())!, (await lee.boundingBox())!];
  expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(a.width);
  const kills = await page.locator(".round-player-mark[data-kind='kill']").evaluateAll((marks) =>
    marks.map((mark) => mark.getBoundingClientRect().toJSON() as DOMRect));
  expect(kills.length).toBeGreaterThan(0);
  for (const box of [a, b]) {
    for (const kill of kills) {
      const apart = box.x >= kill.right || box.x + box.width <= kill.left || box.y >= kill.bottom || box.y + box.height <= kill.top;
      expect(apart, "a bubble covers a kill mark").toBe(true);
    }
  }
  await lee.click();
  await expect(page.locator(".live-frame")).toBeVisible();
  await page.keyboard.press("Escape");

  const round = live.lastSpot()!.round_number!;
  const rounds = await openRounds(page);
  const chip = rounds.locator(".review-round").filter({ has: page.locator(".live-round-people") });
  await expect(chip).toHaveCount(1);
  await expect(rounds.getByRole("radio", { name: new RegExp(`^Round ${round},`) })).toBeChecked();
});

test("someone's drawing shows while they make it, then once saved, only on their round", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const round = live.lastSpot()!.round_number!;
  const arrow = {
    id: "sam-1", kind: "Arrow", colour: "White", size: "Medium", place: `Replay:${round}`,
    points: [{ x: 0, y: 0 }, { x: 1500, y: 1500 }],
  };
  const arrows = page.locator(".review-map .coach-drawings > g:not(.draw-aim)");
  const before = await arrows.count();
  live.send({ type: "sketch", id: "sam", drawing: arrow });
  await expect(arrows).toHaveCount(before + 1);
  // Saved: the page reads the drawings again, and the arrow is there once.
  live.saved.drawings = { content: [arrow], version: 1 };
  live.send({ type: "sketch", id: "sam", drawing: null });
  live.send({ type: "work", kind: "drawings", etag: "\"1\"", by: "sam" });
  await expect(arrows).toHaveCount(before + 1);
  await page.waitForTimeout(400);
  await expect(arrows).toHaveCount(before + 1);
  // On another round it is not shown.
  await page.getByRole("button", { name: "Next round" }).click();
  await expectRound(page, round + 1);
  await expect(arrows).toHaveCount(before);
});

test("with Can view the drawing tools and the camera are gone", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page, "view");
  await live.welcome("view");
  await expect(bubbles(page)).toBeVisible();
  await expect(drawingTools(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Take a snapshot" })).toHaveCount(0);
  // The small cameras on a part of the page are a snapshot too.
  const cameras = page.getByRole("button", { name: /^Snapshot:/ });
  const shown = { Replay: ".review-roster-team", Heatmap: ".heat-panel" };
  for (const [tab, part] of Object.entries(shown)) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(page.locator(part).first(), tab).toBeVisible();
    await expect(cameras, tab).toHaveCount(0);
    live.send({ type: "role", role: "edit" });
    await expect(cameras.first(), tab).toBeAttached();
    live.send({ type: "role", role: "view" });
    await expect(cameras, tab).toHaveCount(0);
  }
  expect(live.sent.some((message) => message.type === "sketch")).toBe(false);
});

test("a snapshot's note with words stays when another camera is used, while following and after Can view", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine, round_number: 2 })]);
  await openShared(page);
  await live.welcome();
  const cameras = page.getByRole("button", { name: /^Snapshot: .* players$/ });
  const note = page.getByRole("dialog", { name: /^Replay - / });
  const field = note.getByRole("textbox", { name: "Note" });
  const title = note.locator(".snapshot-note-title");
  await cameras.first().click();
  await field.fill("Hold A");
  const first = await title.innerText();

  // Taking control of Sam, and Sam moving on, leave the note as it is; so does another camera.
  await bubbles(page).getByRole("button", { name: /Sam/ }).click();
  await expect(page.locator(".live-frame")).toBeVisible();
  live.send({ type: "spot", id: "sam", spot: { ...live.lastSpot()!, following: null, round_number: 3, seconds: 30 } });
  await expectRound(page, 3);
  await cameras.last().click();
  await expect(title).toHaveText(first);
  await expect(field).toHaveValue("Hold A");
  await expect(field).toBeFocused();

  // Away with Can view, back with Can edit, and still kept.
  live.send({ type: "role", role: "view" });
  await expect(note).toHaveCount(0);
  live.send({ type: "role", role: "edit" });
  await expect(field).toHaveValue("Hold A");
  await cameras.last().click();
  await expect(title).toHaveText(first);
  await expect(field).toBeFocused();

  // Empty, it gives way.
  await field.fill("");
  await cameras.last().click();
  await expect(title).not.toHaveText(first);
});

test("nothing of someone's cursor covers the top bar or the words on the tabs", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const area = (await board(page).boundingBox())!;
  const spot = await gamePointUnder(page, live, area.x + area.width * .3, area.y + area.height * .4);
  const last = () => [...live.sent].reverse().find((message) => message.type === "cursor")!.cursor;
  const library = (await page.getByRole("link", { name: "Library" }).boundingBox())!;
  await page.mouse.move(library.x + 8, library.y + 8);
  await expect.poll(last).toBeNull();

  // Over the map the name goes with the arrow; over the tabs and other controls the arrow goes alone.
  live.send({ type: "cursor", id: "sam", cursor: { over: "map", ...spot } });
  await expect(arrowOf(page, "sam").getByText("Sam")).toBeVisible();
  live.send({ type: "cursor", id: "sam", cursor: { over: "page", x: .5, y: .15 } });
  await expect(arrowOf(page, "sam").getByText("Sam")).toBeHidden();
  await expect(arrowOf(page, "sam").locator("svg")).toBeVisible();

  // Zoom in and the drawing tools lie over the map, but are controls: they are sent as such, for the arrow alone.
  for (const name of ["Zoom in", "Arrow"]) {
    const sent = live.sent.length;
    await page.getByRole("button", { name, exact: true }).hover();
    await expect.poll(() => live.sent.slice(sent).some((message) => message.type === "cursor")).toBe(true);
    await expect.poll(() => (last() as { over: string }).over, name).toBe("page");
  }
});

/** How far someone's arrow is from a point of an element on screen, once it stops gliding. */
async function tipFrom(page: Page, id: string, element: Locator, x: number, y: number) {
  const tip = await tipOf(page, id);
  const box = (await element.boundingBox())!;
  return Math.hypot(tip.x - box.x - box.width * x, tip.y - box.y - box.height * y);
}

test("take control goes on as each view settles after it opens", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const spot = live.lastSpot()!;
  for (const tab of ["Stats", "Heatmap", "Utility", "Replay"] as const) {
    live.send({ type: "spot", id: "sam", spot: { ...spot, tab, following: null } });
    await bubbles(page).getByRole("button", { name: /^Take control: Sam/ }).click();
    await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
    await page.waitForTimeout(900);
    await expect(page.locator(".live-frame"), tab).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".live-frame")).toHaveCount(0);
  }
});

/** How many frames a second the page draws, over three seconds. */
const framesASecond = (page: Page) => page.evaluate(() => new Promise<number>((done) => {
  let frames = 0;
  const start = performance.now();
  const count = (now: number) => {
    frames += 1;
    if (now - start < 3000) requestAnimationFrame(count);
    else done(frames / ((now - start) / 1000));
  };
  requestAnimationFrame(count);
}));

test("at 4x with three people moving their cursors the page keeps 60 frames a second", async ({ page }) => {
  const others = ["sam", "lee", "kit"];
  const live = await liveService(page, (mine) => others.map((id, index) => person(id, id, index + 1, { ...mine })));
  await openShared(page);
  await live.welcome();
  const fast = page.getByRole("button", { name: /^Fast forward/ });
  await fast.click();
  await fast.click();
  await expect(fast).toHaveAccessibleName("Fast forward, 4x");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const spot = live.lastSpot()!;
  const area = (await board(page).boundingBox())!;
  const middle = await gamePointUnder(page, live, area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.move(2, 2);
  // A slow machine, such as GitHub's, doesn't reach 60 even without the cursors, so it can't say what they cost.
  const alone = await framesASecond(page);
  test.skip(alone < 57, `This machine draws ${alone.toFixed(1)} frames a second without the cursors.`);
  // Each sends 20 cursors a second, the most the service passes on, round and round over the map.
  const sending = (async () => {
    for (let tick = 0; tick < 80; tick += 1) {
      others.forEach((id, index) => live.send({
        type: "cursor", id, cursor: {
          over: "map", x: middle.x + 1500 * Math.cos(tick / 6 + index * 2), y: middle.y + 1500 * Math.sin(tick / 6 + index * 2),
        },
      }));
      await page.waitForTimeout(50);
    }
  })();
  const fps = await framesASecond(page);
  await sending;
  expect(spot.round_number).not.toBeNull();
  console.log(`frames a second: ${fps.toFixed(1)}, without the cursors ${alone.toFixed(1)}`);
  expect(fps).toBeGreaterThan(57);
});

const shots = process.env.LIVE_SHOTS;

/** Whether all of `part` can be seen: on screen, and with nothing over it. */
async function inSight(page: Page, part: Locator) {
  const [box, size] = [(await part.boundingBox())!, page.viewportSize()!];
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height);
  return box;
}

test("a bubble in the first row of the rounds names its person above the list", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const rounds = await openRounds(page);
  await rounds.getByRole("button", { name: /^Take control: Sam/ }).hover();
  const tip = page.locator(".live-tip");
  await expect(tip).toContainText("Sam");
  await inSight(page, tip);
  // The list doesn't cut it off: what is at its corners is the tip or nothing of the list.
  const clipped = await tip.evaluate((node) => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (/auto|scroll|hidden/.test(getComputedStyle(parent).overflowY) && parent !== document.body && parent !== document.documentElement) return true;
    }
    return false;
  });
  expect(clipped).toBe(false);
});

test("someone's cursor stays on the same player when they are at another moment of the round", async ({ page }) => {
  const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
  await openShared(page);
  await live.welcome();
  const row = page.locator(".review-roster-player").nth(3);
  const name = row.locator(".review-roster-identity strong");
  await name.hover();
  const pointed = () => [...live.sent].reverse().find((message) => message.type === "cursor")?.cursor as
    { over: string; item?: { key: string } | null } | undefined;
  await expect.poll(() => pointed()?.item?.key ?? "").toMatch(/^item:\d+:/);
  const cursor = pointed()!;
  // My page goes to the end of the round, where players have died and abilities are used.
  const abilities = page.locator(".review-roster-players").first();
  const before = await abilities.textContent();
  await page.mouse.move(5, 5);
  await page.getByRole("slider", { name: "Time in round" }).press("End");
  await expect.poll(() => abilities.textContent()).not.toBe(before);
  live.send({ type: "cursor", id: "sam", cursor });
  const tip = await tipOf(page, "sam");
  const box = (await row.boundingBox())!;
  expect(tip.y).toBeGreaterThan(box.y);
  expect(tip.y).toBeLessThan(box.y + box.height);
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  test("the tip of the bubble you follow stays on screen, with the X on it", async ({ page }) => {
    const live = await liveService(page, (mine) => [person("sam", "Practice Assistant", 2, { ...mine })]);
    await openShared(page, "edit", 375, 667);
    await live.welcome();
    const bubble = bubbles(page).getByRole("button", { name: /Practice Assistant/ });
    await expect(bubble).toHaveText("P");
    await bubble.tap();
    await expect(page.locator(".live-frame")).toBeVisible();
    await expect(page.locator(".live-tip")).toContainText("Stop taking control");
    await inSight(page, page.locator(".live-tip"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    // A finger can't point at it first, so the X is there without that, also after a tap elsewhere.
    await page.locator("#tab-Replay").tap();
    await expect(bubble.locator("svg")).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/phone-followed.png` });
    await bubble.tap();
    await expect(page.locator(".live-frame")).toHaveCount(0);
  });

  test("someone's cursor goes with the row it is on when what is above it grows", async ({ page }) => {
    const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
    await openShared(page, "edit", 390, 844);
    await live.welcome();
    const row = page.locator(".review-view-panel:not([hidden]) li").first();
    live.send({ type: "cursor", id: "sam", cursor: { over: "panel", x: .5, y: 90, item: { key: "item:0", x: .5, y: .5 } } });
    expect(await tipFrom(page, "sam", row, .5, .5)).toBeLessThan(4);
    const before = (await row.boundingBox())!.y;
    await page.locator(".round-player").evaluate((player) => { player.style.paddingBottom = "60px"; });
    expect((await row.boundingBox())!.y).toBeGreaterThan(before + 20);
    await expect.poll(() => tipFrom(page, "sam", row, .5, .5)).toBeLessThan(4);
  });

  test("the way out of take control stays in the frame's corner once the top bar has scrolled away", async ({ page }) => {
    const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
    await openShared(page, "edit", 390, 600);
    await live.welcome();
    await bubbles(page).getByRole("button", { name: /Sam/ }).tap();
    await expect(page.locator(".live-frame")).toBeVisible();
    const wayOut = page.locator(".live-way-out").getByRole("button", { name: "Stop taking control of Sam" });
    await expect(wayOut).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bubbles(page)).not.toBeInViewport();
    await expect(wayOut).toBeInViewport({ ratio: 1 });
    if (shots) await page.screenshot({ path: `${shots}/phone-way-out.png` });
    await wayOut.tap();
    await expect(page.locator(".live-frame")).toHaveCount(0);
    await expect(wayOut).toHaveCount(0);
  });

  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [568, 320], [667, 375], [844, 390]]) {
    test(`at ${width}x${height} the way out of take control covers nothing a finger can use`, async ({ page }) => {
      const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
      await openShared(page, "edit", width, height);
      await live.welcome();
      const spot = { ...live.lastSpot()!, following: null };
      await bubbles(page).getByRole("button", { name: /Sam/ }).tap();
      await expect(page.locator(".live-frame")).toBeVisible();
      const wayOut = page.locator(".live-way-out");
      // Once the top bar has scrolled away, the way out lies on a solid bar across the window, so what it lies on can't
      // be seen or tapped by mistake. What the page scrolls to comes out below that bar.
      const clearOfIt = async (part: Locator) => {
        const top = (await part.boundingBox())!.y;
        const people = await bubbles(page).boundingBox();
        if (people && people.y + people.height > 0) {
          expect(top).toBeGreaterThanOrEqual(0);
          return;
        }
        await expect(wayOut).toBeVisible();
        const bar = (await wayOut.boundingBox())!;
        expect([bar.x, bar.y, bar.width]).toEqual([0, 0, width]);
        expect(await wayOut.evaluate((node) => getComputedStyle(node).backgroundColor)).toMatch(/^rgb\(/);
        const bubble = (await wayOut.getByRole("button", { name: "Stop taking control of Sam" }).boundingBox())!;
        expect(bubble.y + bubble.height).toBeLessThanOrEqual(bar.height);
        expect(top).toBeGreaterThanOrEqual(bar.height);
      };
      live.send({ type: "spot", id: "sam", spot: { ...spot, evaluation: "open" } });
      const title = page.locator(".review-evaluation-side").getByRole("textbox", { name: "Title", exact: true });
      await expect(title).toBeInViewport();
      await clearOfIt(title);
      live.send({ type: "spot", id: "sam", spot: { ...spot, evaluation: "closed" } });
      await expect(title).toBeHidden();
      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      await expect(zoomIn).toBeInViewport({ ratio: 1 });
      await clearOfIt(zoomIn);
      if (shots) await page.screenshot({ path: `${shots}/phone-way-out-${width}x${height}.png` });
      const row = page.locator(".review-view-panel:not([hidden]) li").last();
      await row.evaluate((node) => node.scrollIntoView({ block: "start", behavior: "instant" }));
      await clearOfIt(row);
      await zoomIn.evaluate((node) => node.scrollIntoView({ block: "start", behavior: "instant" }));
      await clearOfIt(zoomIn);
      const box = (await zoomIn.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page.getByRole("button", { name: "Zoom out" })).toBeEnabled();
    });
  }

  test("the evaluation comes into view when the person you follow opens it", async ({ page }) => {
    const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
    await openShared(page, "edit", 375, 667);
    await live.welcome();
    const spot = { ...live.lastSpot()!, following: null };
    await bubbles(page).getByRole("button", { name: /Sam/ }).tap();
    const panel = page.locator(".review-evaluation-side");
    for (const evaluation of ["open", "full"] as const) {
      live.send({ type: "spot", id: "sam", spot: { ...spot, evaluation } });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("textbox", { name: "Title", exact: true })).toBeInViewport({ ratio: 1 });
      if (shots) await page.screenshot({ path: `${shots}/phone-evaluation-${evaluation}.png` });
      await expect(page.locator(".live-frame")).toBeVisible();
      live.send({ type: "spot", id: "sam", spot: { ...spot, evaluation: "closed" } });
      await expect(panel).toBeHidden();
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  });

  test("a finger has room for the small bubbles on the round player and in the list of rounds", async ({ page }) => {
    const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine, seconds: 60 })]);
    await openShared(page, "edit", 390, 844);
    await live.welcome();
    const reach = (bubble: Locator) => bubble.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const hit = (dx: number, dy: number) => node.contains(document.elementFromPoint(x + dx, y + dy));
      const run = (dx: number, dy: number) => { let at = 0; while (at < 40 && hit(dx * (at + 1), dy * (at + 1))) at += 1; return at; };
      return { width: run(-1, 0) + run(1, 0), height: run(0, -1) + run(0, 1) };
    });
    const line = await reach(page.getByRole("group", { name: "People in this round" }).getByRole("button"));
    expect(line.width, "on the line").toBeGreaterThanOrEqual(26);
    expect(line.height, "on the line").toBeGreaterThanOrEqual(30);
    const rounds = await openRounds(page);
    const chip = await reach(rounds.getByRole("button", { name: /^Take control: Sam/ }));
    expect(chip.width, "in the list").toBeGreaterThanOrEqual(26);
    expect(chip.height, "in the list").toBeGreaterThanOrEqual(26);
  });
});
for (const [width, height, touch] of [[1440, 900, false], [768, 1024, false], [390, 844, true]] as const) {
  test.describe(`writing in a line at ${width}x${height}`, () => {
    test.use({ hasTouch: touch, isMobile: touch });

    test("the bubble of the person writing sits beside the line's Remove, never over it or off the page", async ({ page }) => {
      const live = await liveService(page, (mine) => [person("sam", "Sam", 2, { ...mine })]);
      await openShared(page, "edit", width, height);
      await live.welcome();
      await page.getByRole("tab", { name: "Evaluation" }).click();
      await page.locator(".evaluation-end").getByRole("button", { name: "Text", exact: true }).click();
      await page.keyboard.type("Hold the site and wait for the flash before anyone swings out of the door");
      const block = page.locator(".evaluation-block").last();
      await expect.poll(() => live.sent.some((message) => message.type === "typing" && message.block)).toBe(true);
      const id = await block.getAttribute("data-id");
      await page.locator(".evaluation-text.is-title").click();
      live.send({ type: "typing", id: "sam", block: id });
      const bubble = block.getByRole("button", { name: /^Take control: Sam/ });
      await expect(bubble).toBeVisible();
      await block.scrollIntoViewIfNeeded();
      await block.hover();
      const remove = block.getByRole("button", { name: "Remove" });
      // Every point of Remove is Remove's, and the whole bubble is on the page.
      const under = await remove.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const points: boolean[] = [];
        for (const x of [0.1, 0.5, 0.9]) for (const y of [0.1, 0.5, 0.9]) {
          points.push(node.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)));
        }
        return points;
      });
      expect(under).not.toContain(false);
      const place = (await bubble.boundingBox())!;
      const removePlace = (await remove.boundingBox())!;
      expect(place.x + place.width).toBeLessThanOrEqual(removePlace.x);
      expect(place.x + place.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      if (shots) await page.screenshot({ path: `${shots}/line-bubble-${width}.png` });
    });
  });
}

for (const [width, height] of [[1440, 900], [1920, 1080], [1024, 768], [768, 1024], [390, 844]]) {
  test(`the bubbles fit the top bar at ${width}x${height}`, async ({ page }) => {
    const names = ["Sam", "Lee", "Kit", "Ray", "Noor", "Ada"];
    const live = await liveService(page, (mine) => names.map((name, index) =>
      person(name.toLowerCase(), name, index, { ...mine, seconds: 8 + index * 9, tab: index === 3 ? "Utility" : mine.tab })));
    // The owner's top bar has Share as well, so it is the fullest.
    await openShared(page, "owner", width, height);
    await live.welcome("owner");
    const group = bubbles(page);
    // Four show, and one on a phone.
    const more = group.getByRole("button", { name: width < 500 ? "5 more" : "2 more" });
    await expect(more).toBeVisible();
    const box = (await group.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    // Nothing in the top bar or on the score's line is under them.
    const people = (await page.locator(".app-header-people").boundingBox())!;
    for (const part of [".app-nav", ".app-mark", ".review-scoreline", ".app-sign-out"]) {
      const other = (await page.locator(part).first().boundingBox())!;
      const apart = people.x >= other.x + other.width || people.x + people.width <= other.x
        || people.y >= other.y + other.height || people.y + people.height <= other.y;
      expect(apart, `the people cover ${part}`).toBe(true);
    }
    // The account stays on one line.
    const lineOf = async (part: Locator) => {
      const place = (await part.boundingBox())!;
      return place.y + place.height / 2;
    };
    const header = page.locator(".app-header");
    const sections = await lineOf(header.getByRole("navigation"));
    for (const name of ["About", "Sign out"]) {
      expect(Math.abs(await lineOf(header.getByRole("button", { name })) - sections), name).toBeLessThan(3);
    }
    const area = (await board(page).boundingBox())!;
    live.send({ type: "cursor", id: "sam", cursor: { over: "page", x: .5, y: .5 } });
    const spot = await gamePointUnder(page, live, area.x + area.width * .3, area.y + area.height * .4);
    await page.mouse.move(2, height - 2);
    live.send({ type: "cursor", id: "lee", cursor: { over: "map", ...spot } });
    await tipOf(page, "lee");
    if (shots) await page.screenshot({ path: `${shots}/live-${width}x${height}.png` });
    await more.click();
    await expect(page.getByRole("dialog", { name: "More people" })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/live-more-${width}x${height}.png` });
    await page.keyboard.press("Escape");
    await group.getByRole("button", { name: /^Take control: Sam/ }).click();
    await expect(page.locator(".live-frame")).toBeVisible();
    await group.getByRole("button", { name: /Sam/ }).hover();
    if (shots) await page.screenshot({ path: `${shots}/live-control-${width}x${height}.png` });
  });
}
