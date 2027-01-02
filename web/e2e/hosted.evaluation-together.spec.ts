import { expect, test, type Browser, type Page } from "@playwright/test";
import { evaluationPage, openEvaluation } from "./support/evaluation";
import { roundLoaded } from "./support/roundPlayer";
import { coach } from "./support/session";
import { assistant, notes, person, signInWith } from "./support/together";

/**
 * The coach shares a game with the assistant and brings them in. Each test shares its own game. Other checks share as
 * someone else, so none writes in the same shared evaluation.
 */
async function together(browser: Browser, baseURL: string, gameId: string) {
  const [owner, guest] = [await person(browser, baseURL), await person(browser, baseURL)];
  await owner.goto(`/library/games/${gameId}`);
  await roundLoaded(owner);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInWith(coach, owner);
  const pop = owner.getByRole("dialog", { name: "Share" });
  await pop.getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await owner.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");
  await guest.goto(link);
  await signInWith(assistant, guest);
  await roundLoaded(guest);
  return { owner, guest, pop };
}

/** The note each test writes in: the last one, so a second run on the same service starts afresh. */
const note = (page: Page) => notes(page).last();

/** Puts the caret at the start or the end of the note. */
async function caretAt(page: Page, where: "start" | "end" = "end") {
  await note(page).click();
  await note(page).evaluate((field: HTMLTextAreaElement, start) => {
    const at = start ? 0 : field.value.length;
    field.setSelectionRange(at, at);
  }, where === "start");
}

test("two people typing in the same note at the same time both keep their words", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest } = await together(browser, baseURL!, "practice.1.ascent");
  await (await openEvaluation(owner)).getByRole("button", { name: "Text", exact: true }).click();
  await owner.keyboard.type("First note");
  await openEvaluation(guest);
  await expect(note(guest)).toHaveValue("First note");

  // Each types words of their own. A word both put in at the same place at the same moment goes in once (`mergeText`).
  await Promise.all([caretAt(owner), caretAt(guest)]);
  await Promise.all([
    owner.keyboard.type(" plus A words", { delay: 40 }),
    guest.keyboard.type(" with B notes", { delay: 40 }),
  ]);
  for (const page of [owner, guest]) {
    await expect(note(page)).toHaveValue(/plus A words/);
    await expect(note(page)).toHaveValue(/with B notes/);
  }
  await expect.poll(async () => [await note(owner).inputValue(), await note(guest).inputValue()])
    .toEqual(["First note plus A words with B notes", "First note plus A words with B notes"]);

  // The owner's caret stays after their own words, and moves along when the guest's words come in before it.
  await caretAt(guest, "start");
  await guest.keyboard.type("Guest: ");
  await expect(note(owner)).toHaveValue("Guest: First note plus A words with B notes");
  await owner.keyboard.type(" then A");
  await expect(note(guest)).toHaveValue("Guest: First note plus A words then A with B notes");
  await expect(note(owner)).toHaveValue("Guest: First note plus A words then A with B notes");

  // While the guest types, their bubble is beside the note and the owner can still remove it. What the guest is
  // typing brings it back.
  await caretAt(guest);
  const typing = guest.keyboard.type(" and still typing", { delay: 80 });
  const block = evaluationPage(owner).locator(".evaluation-block").last();
  await expect(block.getByRole("button", { name: /Practice Assistant/ })).toBeVisible();
  await block.hover();
  await block.getByRole("button", { name: "Remove" }).click();
  await typing;
  for (const page of [owner, guest]) await expect(note(page)).toHaveValue(/and still typing$/);
  // The bubble goes about ten seconds after the guest's last key.
  await expect(block.getByRole("button", { name: /Practice Assistant/ })).toHaveCount(0, { timeout: 15_000 });
});

test("words typed just before Can view are saved or put back, and never sent later", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest, pop } = await together(browser, baseURL!, "showmatch.1.ascent");
  await (await openEvaluation(owner)).getByRole("button", { name: "Text", exact: true }).click();
  await owner.keyboard.type("Saved note");
  await openEvaluation(guest);
  await expect(note(guest)).toHaveValue("Saved note");
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  const access = pop.getByRole("combobox", { name: "Access for Practice Assistant" });

  // The guest's save is held on its way until they can only view, so the service refuses it.
  let release = () => {};
  const changed = new Promise<void>(resolve => { release = resolve; });
  await guest.route(/\/evaluation$/, async route => {
    if (route.request().method() === "PUT") await changed;
    await route.continue();
  });
  await caretAt(guest);
  await guest.keyboard.type(" and unsaved words");
  await access.selectOption("view");
  release();
  await expect(evaluationPage(guest).getByRole("alert")).toHaveText("Not saved: you can only view now.");
  await expect(note(guest)).toHaveValue("Saved note");

  // Can edit again: what was not saved is never sent.
  await access.selectOption("edit");
  await expect(note(guest)).not.toHaveAttribute("readonly");
  await guest.waitForTimeout(2_000);
  await expect(note(owner)).toHaveValue("Saved note");
  await expect(note(guest)).toHaveValue("Saved note");
});
