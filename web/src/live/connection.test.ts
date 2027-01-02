import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveConnection, type LiveTicket } from "./connection";
import type { ToPage } from "./messages";
import { FakeSocket } from "./testing";

const welcome: ToPage = { type: "welcome", you: "me", name: "Me", role: "edit", people: [] };

beforeEach(() => {
  FakeSocket.reset();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function connect(ticket = vi.fn(async (): Promise<LiveTicket> => ({ ticket: `t${ticket.mock.calls.length}`, url: null }))) {
  const messages: ToPage[] = [];
  const up = vi.fn();
  const connection = new LiveConnection("room-1", {
    ticket, open: (url) => new FakeSocket(url), location: { protocol: "https:", host: "scouter.test" },
  }, { message: (message) => messages.push(message), connected: up });
  connection.start();
  return { connection, ticket, messages, up };
}

async function opened() {
  await vi.advanceTimersByTimeAsync(0);
  return FakeSocket.last!;
}

it("opens with a ticket on the page's own address, says hello, and takes nothing before welcome", async () => {
  const { connection, ticket, messages, up } = connect();
  const socket = await opened();
  expect(ticket).toHaveBeenCalledWith("room-1");
  expect(socket.url).toBe("wss://scouter.test/api/live");
  expect(socket.sent).toEqual([{ type: "hello", ticket: "t1" }]);
  expect(connection.send({ type: "ping" })).toBe(false);
  socket.receive({ type: "left", id: "x" });
  expect(messages).toEqual([]);

  socket.receive(welcome);
  expect(up).toHaveBeenCalledWith(true);
  expect(messages).toEqual([welcome]);
  expect(connection.send({ type: "ping" })).toBe(true);
});

it("connects where the ticket says when it names an address", async () => {
  connect(vi.fn(async () => ({ ticket: "x", url: "wss://live.scouter.test/live" })));
  expect((await opened()).url).toBe("wss://live.scouter.test/live");
});

it("sends at most 20 cursors a second, the last one always", async () => {
  const { connection } = connect();
  const socket = await opened();
  socket.receive(welcome);
  for (let step = 0; step < 100; step++) {
    connection.cursor({ type: "cursor", cursor: { over: "page", x: step / 100, y: .5 } });
    await vi.advanceTimersByTimeAsync(10);
  }
  await vi.advanceTimersByTimeAsync(100);
  const cursors = socket.of("cursor");
  // A second of moves: about 20, never more than 21.
  expect(cursors.length).toBeGreaterThanOrEqual(18);
  expect(cursors.length).toBeLessThanOrEqual(21);
  expect(cursors.at(-1)!.cursor).toEqual({ over: "page", x: .99, y: .5 });
});

it("sends at most 15 sketches a second", async () => {
  const { connection } = connect();
  const socket = await opened();
  socket.receive(welcome);
  for (let step = 0; step < 100; step++) {
    connection.sketch({ type: "sketch", drawing: { step } });
    await vi.advanceTimersByTimeAsync(10);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(socket.of("sketch").length).toBeLessThanOrEqual(16);
  expect(socket.of("sketch").at(-1)!.drawing).toEqual({ step: 99 });
});

it("pings every 25 seconds", async () => {
  connect();
  const socket = await opened();
  socket.receive(welcome);
  await vi.advanceTimersByTimeAsync(25_000 * 3);
  expect(socket.of("ping")).toHaveLength(3);
});

it("tries again after 1, 2, 4 and 8 seconds and then every 15, each time with a new ticket", async () => {
  const { ticket, up } = connect();
  let socket = await opened();
  socket.receive(welcome);
  const waits: number[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    socket.drop();
    const before = ticket.mock.calls.length;
    let waited = 0;
    while (ticket.mock.calls.length === before) {
      await vi.advanceTimersByTimeAsync(500);
      waited += 500;
    }
    waits.push(waited);
    socket = await opened();
  }
  expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
  expect(up).toHaveBeenCalledWith(false);
  expect(new Set(FakeSocket.all.map((item) => item.sent[0]))).toHaveProperty("size", 7);

  // Back up: the next drop starts again from one second.
  socket.receive(welcome);
  socket.drop();
  const before = ticket.mock.calls.length;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(ticket.mock.calls.length).toBe(before + 1);
});

it("tries again when the ticket can't be had", async () => {
  const ticket = vi.fn(async (): Promise<LiveTicket> => {
    if (ticket.mock.calls.length === 1) throw new Error("offline");
    return { ticket: "ok", url: null };
  });
  connect(ticket);
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeSocket.all).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSocket.all).toHaveLength(1);
});

it("waits for the person to be back on a tab closed for a newer one, instead of taking the place of another", async () => {
  const { connection, ticket, up } = connect();
  const socket = await opened();
  socket.receive(welcome);
  const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  socket.drop(4410);
  expect(up).toHaveBeenLastCalledWith(false);
  await vi.advanceTimersByTimeAsync(600_000);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(ticket).toHaveBeenCalledTimes(1);

  seen.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  expect(ticket).toHaveBeenCalledTimes(2);
  const again = await opened();
  expect(again).not.toBe(socket);

  // Closed once more, and the game left: coming back to the tab opens nothing.
  again.receive(welcome);
  again.drop(4410);
  connection.stop();
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ticket).toHaveBeenCalledTimes(2);
  seen.mockRestore();
});

it("stops for good when the person is taken out of the game", async () => {
  const { ticket, messages } = connect();
  const socket = await opened();
  socket.receive(welcome);
  socket.receive({ type: "closed" });
  expect(messages.at(-1)).toEqual({ type: "closed" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ticket).toHaveBeenCalledTimes(1);
});

it("opens one connection when the game is left and opened again before the first ticket is there", async () => {
  const waiting: ((ticket: LiveTicket) => void)[] = [];
  const { connection } = connect(vi.fn(() => new Promise<LiveTicket>((resolve) => waiting.push(resolve))));
  connection.stop();
  connection.start();
  waiting.forEach((give, index) => give({ ticket: `t${index + 1}`, url: null }));
  await vi.advanceTimersByTimeAsync(0);
  expect(FakeSocket.all).toHaveLength(1);
  expect(FakeSocket.last!.sent).toEqual([{ type: "hello", ticket: "t2" }]);
});

it("tries at once when the computer has the internet again", async () => {
  const { ticket, connection } = connect(vi.fn(async () => { throw new Error("offline"); }));
  await vi.advanceTimersByTimeAsync(20_000);
  const tries = ticket.mock.calls.length;
  window.dispatchEvent(new Event("online"));
  expect(ticket).toHaveBeenCalledTimes(tries + 1);
  await vi.advanceTimersByTimeAsync(0);
  connection.stop();
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ticket).toHaveBeenCalledTimes(tries + 1);
});
