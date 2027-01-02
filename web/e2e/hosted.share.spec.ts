import { expect, test, type Page, type Route } from "@playwright/test";
import { expectRound, pickRound, roundLoaded } from "./support/roundPlayer";
import { coach } from "./support/session";
import { ownerName, room, sharedGame, signInHere, standInSharing } from "./support/sharing";

/**
 * Sharing a game on the hosted site (docs/LIVE_SHARING.md). The sign-in is the hosted service's own, with its stand-in
 * for Auth0; the sharing routes are stand-ins, so this runs before and after the service has them.
 */
const game = `/library/games/${sharedGame}`;
const errorRed = "rgb(255, 107, 107)";

async function shots(page: Page, name: string) {
  const folder = process.env.SHARE_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
}

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

test("Share signs in and comes back to the same round and moment, with the pop-up open and the tab's work kept", async ({ page }) => {
  await standInSharing(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${game}?round=7&seconds=47`);
  await roundLoaded(page);
  // What is kept in the tab: a title in the evaluation. A full page load would lose it, and this mark.
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await page.getByRole("region", { name: "Evaluation" }).getByRole("textbox", { name: "Title", exact: true }).fill("Invented plan");
  await page.evaluate(() => { (window as unknown as { kept: number }).kept = 1; });
  await pickRound(page, 9);

  // The evaluation has a Share of its own until D-069 makes it Copy link.
  const share = page.getByRole("banner").getByRole("button", { name: "Share" });
  await share.click();
  await shots(page, "hosted-1-sign-in");
  await signInHere(page);

  await expect(page).toHaveURL(new RegExp(`${game}\\?round=9&seconds=[\\d.]+$`));
  await expectRound(page, 9);
  const pop = page.getByRole("dialog", { name: "Share" });
  await expect(pop).toBeVisible();
  await expect(pop.getByRole("textbox", { name: "Invite by email" })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1);
  await expect(page.getByText(ownerName, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share).toBeFocused();
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await expect(page.getByRole("region", { name: "Evaluation" }).getByRole("textbox", { name: "Title", exact: true }))
    .toHaveValue("Invented plan");
  // A reload doesn't open the pop-up again.
  await page.reload();
  await roundLoaded(page);
  await expect(pop).toHaveCount(0);
});

test("the owner invites, changes and removes people from the keyboard", async ({ page }) => {
  const service = await standInSharing(page, { sent: false, site: "https://scouter.example.test" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInHere(page);
  const pop = page.getByRole("dialog", { name: "Share" });
  const field = pop.getByRole("textbox", { name: "Invite by email" });
  await expect(field).toBeFocused();

  await page.keyboard.type("not an address");
  await page.keyboard.press("Enter");
  await expect(pop.getByRole("alert")).toHaveText("Check the email address.");
  await expect(pop.getByRole("alert")).toHaveCSS("color", errorRed);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await shots(page, "hosted-2-error");
  await field.fill("");
  await page.keyboard.type(coach.email);
  await page.keyboard.press("Enter");
  await expect(pop.getByRole("alert")).toHaveText("That's your own email.");

  await field.fill("");
  await page.keyboard.type("analyst@example.test");
  await page.keyboard.press("Enter");
  const row = pop.getByRole("listitem").filter({ hasText: "analyst@example.test" });
  await expect(row).toContainText("Invited");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(pop.getByRole("status")).toHaveText("Invite link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/invite#invented-token-/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(service.called("POST", "/rooms")[0].body).toMatchObject({ game_id: sharedGame });
  expect(service.called("POST", "/rooms/room-e2e/members")[0].body).toEqual({ email: "analyst@example.test", role: "edit", keep: true });

  // Tab goes through the choice, then the person's choice, their link and Remove.
  await page.keyboard.press("Tab");
  await expect(pop.getByRole("combobox", { name: "Access", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  const access = pop.getByRole("combobox", { name: "Access for analyst@example.test" });
  await expect(access).toBeFocused();
  await access.selectOption("view");
  await expect.poll(() => service.called("PATCH", "/rooms/room-e2e/members/m-1").length).toBe(1);
  expect(service.called("PATCH", "/rooms/room-e2e/members/m-1")[0].body).toEqual({ role: "view" });
  await page.keyboard.press("Tab");
  await expect(pop.getByRole("button", { name: "Copy invite link for analyst@example.test" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(pop.getByRole("button", { name: "Remove analyst@example.test" })).toBeFocused();
  await shots(page, "hosted-3-invited");

  // Removing can fail. The words by the person say so; their choice of access is not at fault, so it isn't marked.
  const removal = (route: Route) => route.request().method() === "DELETE"
    ? route.fulfill({ status: 500, body: "Internal Server Error" }) : route.fallback();
  await page.route("**/api/rooms/room-e2e/members/m-1", removal);
  await page.keyboard.press("Enter");
  await expect(row.getByRole("alert")).toHaveText("Could not reach Team Scouter. Try again in a minute.");
  await expect(row.getByRole("alert")).toHaveCSS("color", errorRed);
  await expect(access).not.toHaveAttribute("aria-invalid");
  await shots(page, "hosted-4-not-removed");
  await page.unroute("**/api/rooms/room-e2e/members/m-1", removal);
  await pop.getByRole("button", { name: "Remove analyst@example.test" }).focus();
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  await expect(field).toBeFocused();
  expect(service.called("DELETE", "/rooms/room-e2e/members/m-1")).toHaveLength(1);
});

for (const [width, height] of [[1280, 600], [375, 667]]) {
  test(`with many people invited, what happened to an invite stays in sight at ${width}x${height}`, async ({ page }) => {
    const people = Array.from({ length: 19 }, (_, index) =>
      ({ id: `p-${index}`, email: `staff${index}@example.test`, name: null, role: "edit" as const, joined: false }));
    await standInSharing(page, { sent: false, rooms: [room({ members: [...room().members, ...people] })] });
    await page.setViewportSize({ width, height });
    await page.goto(game);
    await roundLoaded(page);
    await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
    await signInHere(page);
    const pop = page.getByRole("dialog", { name: "Share" });
    const field = pop.getByRole("textbox", { name: "Invite by email" });
    await expect(field).toBeFocused();
    await page.keyboard.type("new@example.test");
    await page.keyboard.press("Enter");
    const notice = pop.getByRole("status");
    await expect(notice).toHaveText("Invite link copied. It opens on this computer only");
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(field).toBeInViewport({ ratio: 1 });
    await shots(page, `many-people-${width}`);
    // The list scrolls to its end, and the last person is whole there.
    const last = pop.getByRole("button", { name: "Remove new@example.test" });
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(field).toBeInViewport({ ratio: 1 });
    expect(await pop.evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight])).toEqual([0, 0]);
    // In a browser that gives no clipboard, the link to copy by hand is in sight too.
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("Invented refusal")); });
    await pop.getByRole("button", { name: "Copy invite link for new@example.test" }).click();
    await expect(pop.getByRole("textbox", { name: "Invite link" })).toBeInViewport({ ratio: 1 });
    await expect(field).toBeInViewport({ ratio: 1 });
  });
}

for (const [width, height] of [[1440, 900], [375, 667]]) {
  test(`a long address fits the Share pop-up at ${width}x${height}`, async ({ page }) => {
    await standInSharing(page, { sent: false, site: "https://scouter.example.test" });
    await page.setViewportSize({ width, height });
    await page.goto(game);
    await roundLoaded(page);
    await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
    await signInHere(page);
    const pop = page.getByRole("dialog", { name: "Share" });
    await expect(pop.getByRole("textbox", { name: "Invite by email" })).toBeFocused();
    const email = "practice-avery-montgomery-westminster-1440@example.test";
    await page.keyboard.type(email);
    await page.keyboard.press("Enter");
    const row = pop.getByRole("listitem").filter({ hasText: email });
    // The row shows while the invite goes out, and is drawn again once it is in.
    await expect(row.getByRole("button", { name: `Remove ${email}` })).toBeEnabled();
    await shots(page, `long-address-${width}`);
    expect(await pop.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    const [box, remove] = [(await pop.boundingBox())!, (await row.getByRole("button", { name: `Remove ${email}` }).boundingBox())!];
    expect(remove.x + remove.width).toBeLessThanOrEqual(box.x + box.width);
    // All of it can be read: another address can start the same.
    expect(await row.getByText(email, { exact: true }).evaluate((name) =>
      [name.scrollWidth - name.clientWidth, getComputedStyle(name).textOverflow])).toEqual([0, "clip"]);
  });
}

for (const [width, height] of [[1280, 600], [390, 844]]) {
  test(`a long name fits the invite page at ${width}x${height}`, async ({ page }) => {
    await standInSharing(page, {
      invite: { email: coach.email, owner: "AlexandriaNorthwestThunderboltsAcademy", role: "edit", joined: false },
    });
    await page.setViewportSize({ width, height });
    await page.goto("/invite#invented-token");
    const heading = page.getByRole("heading", { name: /^AlexandriaNorthwestThunderboltsAcademy invited you/ });
    await expect(heading).toBeVisible();
    expect(await heading.evaluate((words) => [words.scrollWidth - words.clientWidth, document.documentElement.scrollWidth - innerWidth]))
      .toEqual([0, 0]);
    const field = (await page.getByLabel("Email").boundingBox())!;
    expect(field.x).toBeGreaterThanOrEqual(0);
    expect(field.x + field.width).toBeLessThanOrEqual(width);
  });
}

test("a new person creates an account on the invite page and is in the game", async ({ page }) => {
  const email = "new.person@example.test";
  await standInSharing(page, {
    invite: { email, owner: ownerName, role: "edit", joined: false },
    accepted: room({ id: "room-theirs", role: "edit", members: [] }),
  });
  await page.route("**/api/auth/create-account", (route) => route.fulfill({ json: { name: "New Person", email } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/invite#invented-token");
  await expect(page.getByRole("heading", { name: `${ownerName} invited you to a game` })).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await shots(page, "hosted-4-invite");
  await page.getByRole("button", { name: "Create account" }).first().click();
  await page.getByLabel("Your name").fill("New Person");
  await page.getByLabel("Password").fill("invented password");
  await page.locator("form").getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(`${game}?room=room-theirs`);
  await roundLoaded(page);
  await expect(page.getByRole("banner").getByRole("button", { name: "Share" })).toHaveCount(0);
  // The token went nowhere else: not in the address, the history or the tab's storage.
  const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state, location.href]));
  expect(kept).not.toContain("invented-token");
  await page.goBack();
  await expect(page).not.toHaveURL(/invented-token/);
});

test("someone with an account signs in on the invite page and is in the game without another click", async ({ page }) => {
  await standInSharing(page, {
    invite: { email: coach.email, owner: "Invented Owner", role: "view", joined: false },
    accepted: room({ id: "room-theirs", role: "view", owner: "Invented Owner", members: [] }),
  });
  await page.goto("/invite#invented-token");
  await expect(page.getByLabel("Email")).toHaveValue(coach.email);
  await page.getByLabel("Password").fill(coach.password);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${game}?room=room-theirs`);
  await roundLoaded(page);
});

test("the invite page says which email it is for when signed in with another, and switches account", async ({ page }) => {
  await standInSharing(page, { invite: { email: "someone.else@example.test", owner: "Invented Owner", role: "edit", joined: false } });
  await page.goto(game);
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInHere(page);
  await expect(page.getByRole("dialog", { name: "Share" })).toBeVisible();

  await page.goto("/invite#invented-token");
  await expect(page.getByText("This invite is for someone.else@example.test.")).toBeVisible();
  await shots(page, "hosted-5-other-account");
  await page.getByRole("button", { name: "Switch account" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("someone.else@example.test");
});

test("an expired invite says so in one sentence, with a way home", async ({ page }) => {
  await standInSharing(page, { invite: null });
  await page.goto("/invite#invented-token");
  await expect(page.getByText("This invite no longer works.")).toBeVisible();
  await shots(page, "hosted-6-expired");
  await page.getByRole("link", { name: "Go to Team Scouter" }).click();
  await roundLoaded(page);
});

test("a game someone shared is in the Library, with their bubble, and opens in their copy", async ({ page }) => {
  await standInSharing(page, { rooms: [room({ id: "room-theirs", role: "view", owner: "Invented Owner", members: [] })] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInHere(page);
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Library", exact: true }).click();
  const cards = page.getByRole("list", { name: "Games" }).getByRole("link");
  const shared = cards.filter({ has: page.locator(".share-owner-bubble") });
  await expect(shared).toHaveCount(1);
  await expect(shared).toHaveAccessibleName(/shared by Invented Owner/);
  await shared.locator(".share-owner-bubble").hover();
  const name = shared.locator(".share-owner-name");
  await expect(name).toBeVisible();
  await expect(name).toHaveText("Invented Owner");
  // It is part of the card, which opens the game.
  await expect(shared.locator(".share-owner-bubble")).toHaveCSS("cursor", "pointer");
  await shots(page, "hosted-7-library");
  // It is searched and counted with the coach's own games.
  await expect(page.locator(".library-count")).toHaveText("3 games");
  await page.getByRole("searchbox", { name: "Search games" }).fill("Sentinels");
  await expect(page.locator(".library-count")).toHaveText("2 of 3 games");
  await expect(shared).toHaveCount(1);
  await shared.click();
  await expect(page).toHaveURL(`${game}?room=room-theirs`);
  await roundLoaded(page);
});

test("a long owner's name stays inside the card in the Library", async ({ page }) => {
  const owner = "AlexandriaNorthwestThunderboltsDevelopmentAcademyAssistantCoachForPractice";
  await standInSharing(page, { rooms: [room({ id: "room-theirs", role: "view", owner, members: [] })] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInHere(page);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const card = page.getByRole("list", { name: "Games" }).getByRole("link", { name: /shared by/ });
    await card.locator(".share-owner-bubble").hover();
    const name = card.locator(".share-owner-name");
    await expect(name).toBeVisible();
    const [inner, outer] = [(await name.boundingBox())!, (await card.boundingBox())!];
    expect(inner.x, `left at ${width}`).toBeGreaterThanOrEqual(outer.x);
    expect(inner.y, `top at ${width}`).toBeGreaterThanOrEqual(outer.y);
    expect(await name.evaluate((words) => words.scrollWidth - words.clientWidth)).toBe(0);
  }
});

test("what a shared game's card says stands clear of its owner's bubble", async ({ page }) => {
  await standInSharing(page, { rooms: [room({ id: "room-theirs", role: "view", owner: "Jo", members: [] })] });
  await page.route("**/api/rooms/room-theirs/evaluation", (route) => route.fulfill({ json: { status: "In progress" } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInHere(page);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  const card = page.getByRole("list", { name: "Games" }).getByRole("link", { name: /shared by/ });
  const label = card.locator(".game-evaluation");
  const bubble = card.locator(".share-owner-bubble");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.mouse.move(0, 0);
    await expect(label).toHaveText(/Drafting/);
    const [words, mark] = [(await label.boundingBox())!, (await bubble.boundingBox())!];
    expect(words.x + words.width, `label's end at ${width}`).toBeLessThan(mark.x);
    // The name takes the label's place, and a short one leaves none of it behind.
    await expect(card.locator(".game-tags")).toHaveCSS("opacity", "1");
    await bubble.hover();
    await expect(card.locator(".share-owner-name")).toBeVisible();
    await expect(card.locator(".game-tags")).toHaveCSS("opacity", "0");
  }
});
