import { expect, test, type Browser, type Page } from "@playwright/test";
import { drawingTools, expectRound, pickRound, roundLoaded } from "./support/roundPlayer";
import { assistant, bubble, drawArrow, person, sharer, signInWith } from "./support/together";

// One invented game that no other local check opens, as a shared game stays shared on the coach's own service. The
// checks here take turns in it, and each takes out the people it invited.
const game = "ex2-haven.1.haven";
test.describe.configure({ mode: "serial" });
/** Pictures along the way, when a folder is named. */
const shotsIn = process.env.E2E_TOGETHER_SHOTS;
async function shot(page: Page, name: string) {
  if (shotsIn) await page.screenshot({ path: `${shotsIn}/${name}.png` });
}

const share = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Share" });
const sharePop = (page: Page) => page.getByRole("dialog", { name: "Share" });

async function openAs(page: Page, account: typeof sharer, gameId: string) {
  await page.goto("/sign-in");
  await signInWith(account, page);
  await expect(page).not.toHaveURL(/sign-in/);
  await page.goto(`/library/games/${gameId}`);
  await roundLoaded(page);
}

/** The owner invites someone from the open game, with the access given, and gets the link, as no email goes out. */
async function invite(owner: Page, email: string, access: "edit" | "view" = "edit") {
  if (!await sharePop(owner).isVisible()) await share(owner).click();
  await sharePop(owner).getByRole("combobox", { name: "Access", exact: true }).selectOption(access);
  await sharePop(owner).getByRole("textbox", { name: "Invite by email" }).fill(email);
  await owner.keyboard.press("Enter");
  await expect(sharePop(owner).getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");
  return link;
}

async function join(page: Page, link: string, account: typeof sharer) {
  await page.goto(link);
  await signInWith(account, page);
  await roundLoaded(page);
}

/** A person of their own for this check, with an account made on the spot: the stand-in for Auth0 takes any. */
async function newcomer(browser: Browser, baseURL: string, name: string, viewport?: { width: number; height: number }) {
  const page = await person(browser, baseURL);
  if (viewport) await page.setViewportSize(viewport);
  const account = { email: `${name.toLowerCase().slice(0, 20)}-${Date.now()}@example.test`, password: sharer.password };
  const made = await page.request.post("/api/auth/create-account", { data: { ...account, name } });
  expect(made.ok()).toBe(true);
  return { page, account };
}

test("a second window of the owner keeps the Share list right, and sending an invite again keeps their access", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const first = await person(browser, baseURL!);
  const guest = await person(browser, baseURL!);
  await openAs(first, sharer, game);
  await join(guest, await invite(first, assistant.email), assistant);
  await expect(drawingTools(guest)).toBeVisible();

  // The owner's second window, with its Share list open while the first changes the guest to Can view.
  const second = await first.context().newPage();
  await second.goto(`/library/games/${game}`);
  await roundLoaded(second);
  await share(second).click();
  const row = (page: Page) => sharePop(page).getByRole("combobox", { name: "Access for Practice Assistant" });
  await expect(row(second)).toHaveValue("edit");
  await share(first).click();
  await row(first).selectOption("view");
  await expect(drawingTools(guest)).toHaveCount(0);
  await expect(row(second)).toHaveValue("view");
  // Opened again, it still says so.
  await second.keyboard.press("Escape");
  await share(second).click();
  await expect(row(second)).toHaveValue("view");

  // Sending the invite again from the second window, with nothing picked there: Can view stays Can view.
  await sharePop(second).getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await second.keyboard.press("Enter");
  await expect(sharePop(second).getByRole("status")).toContainText(/Invite link copied|Invite sent again/);
  await guest.waitForTimeout(500);
  await expect(drawingTools(guest)).toHaveCount(0);
  await expect(row(second)).toHaveValue("view");
  await expect(row(first)).toHaveValue("view");
  for (const size of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
    await second.setViewportSize(size);
    await shot(second, `share-second-window-${size.width}`);
  }
  await second.setViewportSize({ width: 1440, height: 900 });

  // Someone the first window takes out goes from the second window's list too.
  await sharePop(first).getByRole("button", { name: "Remove Practice Assistant" }).click();
  await expect(sharePop(second).getByRole("listitem")).toHaveCount(0);
});

test("the person is where the device they use now is: drawing on the laptop brings whoever follows them there", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const owner = await person(browser, baseURL!);
  const laptop = await person(browser, baseURL!);
  await openAs(owner, sharer, game);
  await join(laptop, await invite(owner, assistant.email), assistant);
  const phone = await laptop.context().newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`/library/games/${game}`);
  await roundLoaded(phone);

  await pickRound(laptop, 1);
  await pickRound(phone, 3);
  await expect(bubble(owner, "Practice Assistant")).toHaveAccessibleName(/Round 3$/);
  await bubble(owner, "Practice Assistant").click();
  await expectRound(owner, 3);

  // Drawing on the laptop: the owner goes to round 1 with them, and sees the drawing being made there.
  await drawArrow(laptop, [.4, .4], [.55, .55]);
  await expectRound(owner, 1);
  await expect(owner.locator(".live-frame")).toBeVisible();
  await share(owner).click();
  await sharePop(owner).getByRole("button", { name: "Remove Practice Assistant" }).click();
  await expect(sharePop(owner).getByRole("listitem")).toHaveCount(0);
});

test("in a circle of take control, the one who stays ends it by picking a round; a long name never pushes the round out on a phone", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, baseURL!);
  const guest = await person(browser, baseURL!);
  const longName = "Maximilianbartholomewvonwittelsbachschneider";
  const { page: third, account } = await newcomer(browser, baseURL!, longName);
  await openAs(owner, sharer, game);
  await join(guest, await invite(owner, assistant.email), assistant);
  await third.goto(await invite(owner, account.email));
  await third.getByRole("button", { name: "Join" }).click();
  await roundLoaded(third);
  const pages = [owner, guest, third];
  const names = ["Practice Owner", "Practice Assistant", longName];
  for (const page of pages) await expect(page.locator(".live-people .live-person, .live-people .live-more")).not.toHaveCount(0);

  // On a phone the owner sees one bubble and the rest behind "+1": a long name is cut short, and its round shows.
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.locator(".live-more").click();
  const more = owner.locator(".live-more-pop");
  await expect(more).toBeVisible();
  const sizes = await more.evaluate((box) => ({ scroll: box.scrollWidth, client: box.clientWidth }));
  expect(sizes.scroll).toBeLessThanOrEqual(sizes.client);
  const row = more.getByRole("button").first();
  const words = row.locator("span").last();
  await expect(words).toHaveText(/Round \d+/);
  const [rowBox, wordsBox] = [(await row.boundingBox())!, (await words.boundingBox())!];
  expect(wordsBox.x + wordsBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  await expect(more.locator("b[title]")).toHaveCount(1);
  await shot(owner, "more-people-long-name-390");
  await owner.keyboard.press("Escape");
  await owner.setViewportSize({ width: 1440, height: 900 });

  // Who stays in a circle is the first by ID, as every page works it out.
  await pickRound(owner, 1);
  await pickRound(guest, 2);
  await pickRound(third, 3);
  const rooms = await owner.request.get("/api/rooms");
  const members: { id: string; email: string }[] = (await rooms.json()).find((room: { game_id: string }) => room.game_id === game).members;
  const idOf = (email: string) => members.find((member) => member.email.toLowerCase() === email.toLowerCase())!.id;
  const order = [sharer.email, assistant.email, account.email].map(idOf);
  const stays = order.indexOf([...order].sort()[0]);

  // Owner follows the assistant, the assistant the newcomer, the newcomer the owner.
  await bubble(owner, names[1]).click();
  await bubble(guest, names[2]).click();
  await bubble(third, names[0]).click();
  for (const page of pages) await expect(page.locator(".live-frame")).toBeVisible();

  // The one who stays picks a round: take control ends there, and they stay on it.
  const picked = 5;
  await pickRound(pages[stays], picked);
  await expect(pages[stays].locator(".live-frame")).toHaveCount(0);
  await pages[stays].waitForTimeout(600);
  await expectRound(pages[stays], picked);
  await share(owner).click();
  for (const name of names.slice(1)) await sharePop(owner).getByRole("button", { name: `Remove ${name}` }).click();
  await expect(sharePop(owner).getByRole("listitem")).toHaveCount(0);
});
