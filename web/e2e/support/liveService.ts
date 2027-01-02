import { expect, test, type Browser, type Page } from "@playwright/test";

/** The invented people the stand-in for Auth0 in `e2e/local_service.py` signs in. */
const password = "invented password";
const sharer = "owner@example.test";
const assistant = "assistant@example.test";
const game = "practice.1.ascent";
const drawings = { schema_version: 1, updated_at: "2027-01-02T12:00:00Z", content: [] };

type Message = { type: string; [key: string]: unknown };

async function person(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/sign-in");
  const signedIn = await page.request.post("/api/auth/sign-in", { data: { email, password } });
  expect(signedIn.status()).toBe(200);
  return page;
}

/** Opens the live connection from the page itself, through the dev server's `/api/live`, and keeps what arrives. */
async function goLive(page: Page, roomId: string) {
  const ticket = await page.request.post(`/api/rooms/${roomId}/ticket`);
  expect(ticket.status()).toBe(200);
  const { ticket: value, url } = await ticket.json();
  expect(url).toBeNull();
  await page.evaluate((hello) => {
    const live = window as unknown as { heard: unknown[]; closedWith?: number };
    live.heard = [];
    const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live`);
    socket.onopen = () => socket.send(JSON.stringify({ type: "hello", ticket: hello }));
    socket.onmessage = (event) => live.heard.push(JSON.parse(event.data));
    socket.onclose = (event) => { live.closedWith = event.code; };
  }, value);
}

async function heard(page: Page, type: string): Promise<Message> {
  await expect.poll(() => page.evaluate((kind) =>
    (window as unknown as { heard: Message[] }).heard.some((message) => message.type === kind), type)).toBe(true);
  return page.evaluate((kind) =>
    (window as unknown as { heard: Message[] }).heard.find((message) => message.type === kind)!, type);
}

/** Two people in two browsers work on one game through the real dev server: share, invite, accept, live, save, remove. */
export function twoPeopleTest() {
  test("two people work on one game through the live connection", async ({ browser }) => {
    const [owner, guest] = [await person(browser, sharer), await person(browser, assistant)];
    const room = await (await owner.request.post("/api/rooms", { data: { game_id: game, drawings } })).json();
    const invite = await owner.request.post(`/api/rooms/${room.id}/members`, { data: { email: assistant, role: "edit" } });
    const { link, sent } = await invite.json();
    expect(sent).toBe(false);
    const token = link.split("#")[1];
    const opened = await guest.request.post("/api/invites/open", { data: { token } });
    expect(await opened.json()).toEqual({ email: assistant, owner: "Practice Owner", role: "edit", joined: false });
    expect((await guest.request.post("/api/invites/accept", { data: { token } })).status()).toBe(200);

    await goLive(owner, room.id);
    expect((await heard(owner, "welcome")).people).toEqual([]);
    await goLive(guest, room.id);
    const welcome = await heard(guest, "welcome");
    expect((welcome.people as { name: string }[]).map((someone) => someone.name)).toEqual(["Practice Owner"]);
    expect(((await heard(owner, "person")).person as { name: string }).name).toBe("Practice Assistant");

    const saved = await guest.request.put(`/api/rooms/${room.id}/drawings`, { data: drawings });
    expect(saved.status()).toBe(204);
    expect((await heard(owner, "work")).etag).toBe(saved.headers()["etag"]);

    const removed = await owner.request.delete(`/api/rooms/${room.id}/members/${welcome.you}`);
    expect(removed.status()).toBe(200);
    await heard(guest, "closed");
    await expect.poll(() => guest.evaluate(() => (window as unknown as { closedWith?: number }).closedWith)).toBe(4403);
    expect((await heard(owner, "left")).id).toBe(welcome.you);
    await owner.context().close();
    await guest.context().close();
  });
}
