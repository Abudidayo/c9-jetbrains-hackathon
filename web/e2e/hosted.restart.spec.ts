import { spawn, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";
import { ports } from "../playwright.config";
import { openEvaluation } from "./support/evaluation";
import { pickRound, roundLoaded } from "./support/roundPlayer";
import { assistant, bubble, drawArrow, drawn, notes, person, sharer, signInWith } from "./support/together";

// A site of its own, so stopping its service leaves the other checks alone.
const apiPort = ports.hostedApi + 30;
const webPort = ports.hostedWeb + 30;
const site = `http://127.0.0.1:${webPort}`;
const running = new Set<ChildProcess>();

function start(command: string, args: string[], env: Record<string, string>) {
  // In a group of its own, so stopping it stops what it started too.
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: "ignore", detached: true });
  running.add(child);
  child.once("exit", () => running.delete(child));
  return child;
}

async function stop(child: ChildProcess) {
  if (!running.has(child)) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  process.kill(-child.pid!, "SIGKILL");
  await gone;
}

async function answers(url: string) {
  await expect.poll(() => fetch(url).then(({ ok }) => ok, () => false), { timeout: 30_000 }).toBe(true);
}

async function startService() {
  const service = start("uv", ["run", "--locked", "--directory", "../service", "python", "../web/e2e/hosted_service.py"],
    { PORT: String(apiPort), SCOUTER_E2E_SECRET: "an invented secret that outlives the service" });
  await answers(`http://127.0.0.1:${apiPort}/games`);
  return service;
}

test.afterEach(async () => {
  await Promise.all([...running].map(stop));
});

test("two people carry on in the same game, with all their work, after the hosted site restarts", async ({ browser }) => {
  test.setTimeout(120_000);
  const web = ["vite", "--host", "127.0.0.1", "--port", String(webPort), "--strictPort", "--bypass-lock"];
  start("npx", web, {
    SCOUTER_API_PORT: String(apiPort), SCOUTER_VITE_CACHE: `node_modules/.vite-e2e-${webPort}`,
    VITE_SCOUTER_HOSTED: "1", VITE_SCOUTER_DEMO: "1",
  });
  const [service] = await Promise.all([startService(), answers(site)]);
  const [owner, guest] = [await person(browser, site), await person(browser, site)];

  await owner.goto("/library/games/showmatch.1.ascent");
  await roundLoaded(owner);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInWith(sharer, owner);
  const pop = owner.getByRole("dialog", { name: "Share" });
  await pop.getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await owner.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");
  await guest.goto(link);
  await signInWith(assistant, guest);
  await roundLoaded(guest);

  // Each makes something, and both have both.
  await pickRound(owner, 1);
  await pickRound(guest, 1);
  const before = await drawn(guest).count();
  await drawArrow(owner, [.4, .4], [.55, .55]);
  await expect(drawn(guest)).toHaveCount(before + 1);
  await (await openEvaluation(guest)).getByRole("button", { name: "Text", exact: true }).click();
  await guest.keyboard.type("They smoke mid first");
  await openEvaluation(owner);
  await expect(notes(owner)).toHaveValue("They smoke mid first");

  // The site restarts, as Render's free plan does. Nobody does anything to come back.
  await stop(service);
  await expect(bubble(owner, "Practice Assistant")).toHaveCount(0);
  // Both go on working meanwhile.
  await notes(owner).fill("They smoke mid first, on every gun round");
  await drawArrow(guest, [.3, .6], [.4, .7]);
  await owner.waitForTimeout(3_000);
  await startService();
  await expect(bubble(owner, "Practice Assistant")).toBeVisible({ timeout: 40_000 });
  await expect(bubble(guest, "Practice Owner")).toBeVisible({ timeout: 40_000 });
  for (const page of [owner, guest]) {
    await expect(drawn(page)).toHaveCount(before + 2);
    await expect(notes(page)).toHaveValue("They smoke mid first, on every gun round");
  }

  // And what each does next still reaches the other.
  await notes(owner).fill("They smoke mid first, then wait");
  await expect(notes(guest)).toHaveValue("They smoke mid first, then wait");
  await drawArrow(guest, [.5, .3], [.6, .45]);
  await expect(drawn(owner)).toHaveCount(before + 3);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await expect(pop.getByRole("listitem")).toContainText("Practice Assistant");

  // A reload opens the same game, with the work of both.
  await guest.reload();
  await roundLoaded(guest);
  await expect(bubble(owner, "Practice Assistant")).toBeVisible();
  await pickRound(guest, 1);
  await expect(drawn(guest)).toHaveCount(before + 3);
});
