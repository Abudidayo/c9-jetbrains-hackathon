import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

const ATTACKER = [255, 138, 61] as const; // src/playback/layer/sideColors.ts
const DEFENDER = [47, 208, 196] as const;

const clock = (page: Page) => page.getByTestId("playback-time");
const strip = (page: Page) => page.getByRole("region", { name: "Timeline" });

/** Seconds from the "m:ss.s" readout. */
async function seconds(page: Page): Promise<number> {
  const text = (await clock(page).textContent()) ?? "0:00.0";
  const [m, s] = text.split(":");
  return Number(m) * 60 + Number(s);
}

async function open(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(page.getByTestId("board-stage")).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await expect(clock(page)).toHaveText("0:00.0");
}

/**
 * Pixels of the playback layer's canvas (the third: map, callouts, playback) close to a colour: how many, and where
 * their centre is, in CSS pixels of the stage.
 */
async function dotsOf(page: Page, rgb: readonly number[]) {
  return page.evaluate((target) => {
    const canvas = document.querySelectorAll<HTMLCanvasElement>("[data-testid=board-stage] canvas")[2]!;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    const { data, width, height } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    let sx = 0;
    let sy = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (
          data[i + 3]! > 200 &&
          Math.abs(data[i]! - target[0]!) < 14 &&
          Math.abs(data[i + 1]! - target[1]!) < 14 &&
          Math.abs(data[i + 2]! - target[2]!) < 14
        ) {
          count++;
          sx += x;
          sy += y;
        }
      }
    }
    return { count, x: count ? sx / count / ratio : 0, y: count ? sy / count / ratio : 0 };
  }, rgb);
}

async function scrubTo(page: Page, fraction: number) {
  const box = (await page.getByTestId("scrubber").boundingBox())!;
  await page.mouse.click(box.x + box.width * fraction, box.y + 40);
}

test("plays, pauses and scrubs the sample round", async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  const hosts = watchExternalHosts(page, baseURL);
  await open(page);

  // Play: the readout advances.
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect.poll(() => seconds(page)).toBeGreaterThan(1);
  await page.getByRole("radio", { name: "4x" }).click();
  const fast = await seconds(page);
  await expect.poll(() => seconds(page)).toBeGreaterThan(fast + 2);

  // Pause: it stops.
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const paused = await seconds(page);
  await page.waitForTimeout(500);
  expect(await seconds(page)).toBe(paused);

  // Scrub by click: halfway through an 88 s round.
  await scrubTo(page, 0.5);
  await expect.poll(() => seconds(page)).toBeGreaterThan(43);
  expect(await seconds(page)).toBeLessThan(45);

  // Scrub by keyboard: exact.
  await page.getByRole("slider", { name: "Round time" }).focus();
  await page.keyboard.press("Home");
  await expect(clock(page)).toHaveText("0:00.0");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(clock(page)).toHaveText("0:06.0");
  await expect(page.getByRole("slider", { name: "Round time" })).toHaveAttribute("aria-valuenow", "6000");

  expect([...new Set(hosts)]).toEqual([MAP_IMAGE_HOST]);
  expect(consoleErrors).toEqual([]);
});

test("switches round, jumps to an event, and steps through events and rounds with the keyboard", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId("playback-round")).toHaveText("Round 1 of 3");
  await page.getByRole("button", { name: /^Round 2,/ }).click();
  await expect(page.getByTestId("playback-round")).toHaveText("Round 2 of 3");
  await expect(page.getByTestId("playback-duration")).toHaveText("1:36.0");
  await expect(clock(page)).toHaveText("0:00.0");
  await expect(page.getByRole("button", { name: /^Round 2,/ })).toHaveAttribute("aria-current", "true");

  // An event tick jumps to its moment (round 2: the plant at 55 s).
  await page.getByRole("button", { name: /Spike planted at B/ }).click();
  await expect(clock(page)).toHaveText("0:55.0");

  await page.keyboard.press("."); // next event: the kill at 64 s
  await expect(clock(page)).toHaveText("1:04.0");
  await page.keyboard.press(",");
  await expect(clock(page)).toHaveText("0:55.0");
  await page.keyboard.press("]");
  await expect(page.getByTestId("playback-round")).toHaveText("Round 3 of 3");
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  await expect(page.getByTestId("playback-round")).toHaveText("Round 1 of 3");
});

test("the map shows both sides' players and they move with the clock", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Tab"); // focus leaves the page body; keys below go to the window
  const slider = page.getByRole("slider", { name: "Round time" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await dotsOf(page, ATTACKER)).count).toBeGreaterThan(200);
  await expect.poll(async () => (await dotsOf(page, DEFENDER)).count).toBeGreaterThan(200);

  const early = await dotsOf(page, ATTACKER);
  await scrubTo(page, 0.4);
  await expect(clock(page)).not.toHaveText("0:00.0");
  await expect
    .poll(async () =>
      Math.hypot((await dotsOf(page, ATTACKER)).x - early.x, (await dotsOf(page, ATTACKER)).y - early.y),
    )
    .toBeGreaterThan(30);

  // At the very end of round 1 the attackers still stand and the defenders were all eliminated or unknown.
  await page.getByRole("button", { name: "Show" }).click();
  await page.getByRole("checkbox", { name: /Team Beta/ }).uncheck();
  await expect.poll(async () => (await dotsOf(page, DEFENDER)).count).toBe(0);
  expect((await dotsOf(page, ATTACKER)).count).toBeGreaterThan(200);
});

test("Space plays and pauses, but a Space + drag pan does not", async ({ page }) => {
  await open(page);
  await page.getByTestId("board-stage").hover();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  const before = await seconds(page); // the play / pause above ran for a moment, so it is not exactly 0
  const box = (await page.getByTestId("board-stage").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(await seconds(page)).toBe(before);
});

test("the strip keeps its height whatever it shows", async ({ page }) => {
  await open(page);
  const height = async () => (await strip(page).boundingBox())!.height;
  const base = await height();
  expect(base).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Show" }).click();
  expect(await height()).toBe(base);
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "4x" }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("slider", { name: "Round time" }).focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("next-round-offer")).toBeVisible();
  expect(await height()).toBe(base);
  await page.getByTestId("next-round-offer").click();
  await expect(page.getByTestId("playback-round")).toHaveText("Round 2 of 3");
  expect(await height()).toBe(base);
});

test("frame time while playing at 4x", async ({ page }, testInfo) => {
  await open(page);
  await page.getByRole("radio", { name: "4x" }).click();
  await page.getByRole("button", { name: "Show" }).click();
  await page.getByRole("checkbox", { name: "Movement trails" }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const frames = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const deltas: number[] = [];
        let last = performance.now();
        const start = last;
        const step = (now: number) => {
          deltas.push(now - last);
          last = now;
          if (now - start < 4000) requestAnimationFrame(step);
          else resolve(deltas);
        };
        requestAnimationFrame(step);
      }),
  );
  const sorted = [...frames.slice(5)].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  testInfo.annotations.push({
    type: "frame time",
    description: `${frames.length} frames, median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, worst ${sorted.at(-1)!.toFixed(1)} ms`,
  });
  console.log(testInfo.annotations.at(-1)!.description);
  expect(median).toBeLessThan(25);
  expect(p95).toBeLessThan(50);
});
