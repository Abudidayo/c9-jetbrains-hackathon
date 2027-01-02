import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LivePerson, LiveSpot } from "./messages";
import { LiveRoom, landingFor, lostAfter } from "./room";
import { FakeSocket } from "./testing";

const spot = (change: Partial<LiveSpot> = {}): LiveSpot => ({
  tab: "Replay", round_number: 3, seconds: 10, playing: false, speed: 1, evaluation: "closed", ...change,
});
const person = (id: string, change: Partial<LivePerson> = {}): LivePerson => ({
  id, name: id.toUpperCase(), role: "edit", colour: 1, spot: spot(), spot_age: null, cursor: null, typing: null, ...change,
});
const arrow = { id: "d1", kind: "Arrow", colour: "White", size: "Medium", points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], place: "Replay:3" };

beforeEach(() => {
  FakeSocket.reset();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

async function join(people: LivePerson[], you = "me") {
  const hooks = { role: vi.fn(), closed: vi.fn(), work: vi.fn() };
  const room = new LiveRoom("room-1", {
    ticket: async () => ({ ticket: "t", url: null }), open: (url) => new FakeSocket(url),
    location: { protocol: "http:", host: "localhost" },
  }, hooks);
  room.start();
  await vi.advanceTimersByTimeAsync(0);
  FakeSocket.last!.receive({ type: "welcome", you, name: "Me", role: "edit", people });
  return { room, socket: FakeSocket.last!, hooks };
}

it("follows the person chosen, and their own spot says whom they follow", async () => {
  const { room, socket } = await join([person("sam")]);
  room.setSpot(spot());
  room.takeControl("sam");
  expect(room.leader()?.id).toBe("sam");
  expect(socket.of("spot").at(-1)!.spot.following).toBe("sam");
  room.stopControl();
  expect(room.leader()).toBeNull();
  expect(socket.of("spot").at(-1)!.spot.following).toBeNull();
});

it("never loops when two people follow each other: the first by ID stays, the other follows", async () => {
  // "ann" follows "me" while "me" takes control of "ann".
  const first = await join([person("ann", { spot: spot({ following: "me" }) })], "me");
  first.room.takeControl("ann");
  // "ann" comes before "me", so this page follows ann, and ann's page stays.
  expect(first.room.leader()?.id).toBe("ann");

  const second = await join([person("me", { spot: spot({ following: "ann" }) })], "ann");
  second.room.takeControl("me");
  expect(second.room.leader()).toBeNull();
});

it("never loops round a circle of three", async () => {
  const people = [person("bo", { spot: spot({ following: "cy" }) }), person("cy", { spot: spot({ following: "me" }) })];
  const { room } = await join(people, "me");
  room.takeControl("bo");
  // bo < cy < me: bo's page stays, so this one follows.
  expect(room.leader()?.id).toBe("bo");
  const other = await join([person("cy", { spot: spot({ following: "me" }) }), person("me", { spot: spot({ following: "bo" }) })], "bo");
  other.room.takeControl("cy");
  expect(other.room.leader()).toBeNull();
});

it("follows along a chain to someone who follows nobody", async () => {
  const { room } = await join([person("bo", { spot: spot({ following: "cy" }) }), person("cy")], "me");
  room.takeControl("bo");
  expect(room.leader()?.id).toBe("bo");
});

it("ends take control with a short notice when the person leaves and stays away", async () => {
  const { room, socket } = await join([person("sam")]);
  room.takeControl("sam");
  socket.receive({ type: "left", id: "sam" });
  expect(room.people.size).toBe(0);
  expect(room.leader()).toBeNull();
  await vi.advanceTimersByTimeAsync(4_900);
  expect(room.notice).toBeNull();
  await vi.advanceTimersByTimeAsync(200);
  expect(room.following).toBeNull();
  expect(room.notice).toBe("SAM left");
});

it("goes on following someone who refreshes their page, and someone not back yet after this page's own drop", async () => {
  const { room, socket } = await join([person("sam")]);
  room.takeControl("sam");
  socket.receive({ type: "left", id: "sam" });
  await vi.advanceTimersByTimeAsync(2_000);
  socket.receive({ type: "person", person: person("sam", { spot: spot({ round_number: 9 }) }) });
  expect(room.leader()?.spot?.round_number).toBe(9);
  socket.drop();
  await vi.advanceTimersByTimeAsync(1_000);
  const again = FakeSocket.last!;
  again.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people: [] });
  await vi.advanceTimersByTimeAsync(1_000);
  again.receive({ type: "person", person: person("sam") });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(room.leader()?.id).toBe("sam");
  expect(room.notice).toBeNull();
});

it("keeps everyone through a short drop, and lets them go after about five seconds without the connection", async () => {
  const { room, socket } = await join([person("sam")]);
  socket.drop();
  await vi.advanceTimersByTimeAsync(lostAfter - 1_500);
  expect(room.people.size).toBe(1);
  // Back within the time: nobody went.
  await vi.advanceTimersByTimeAsync(1_000);
  FakeSocket.last!.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people: [person("sam")] });
  await vi.advanceTimersByTimeAsync(lostAfter);
  expect(room.people.size).toBe(1);

  FakeSocket.last!.drop();
  await vi.advanceTimersByTimeAsync(lostAfter + 100);
  expect(room.people.size).toBe(0);
});

it("sends its spot and cursor again once it is back", async () => {
  const { room, socket } = await join([]);
  room.setSpot(spot({ round_number: 7 }));
  room.setCursor({ over: "page", x: .5, y: .5 });
  await vi.advanceTimersByTimeAsync(100);
  socket.drop();
  await vi.advanceTimersByTimeAsync(1_000);
  const again = FakeSocket.last!;
  expect(again).not.toBe(socket);
  again.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people: [] });
  expect(again.of("spot").at(-1)!.spot.round_number).toBe(7);
  expect(again.of("cursor").at(-1)!.cursor).toEqual({ over: "page", x: .5, y: .5 });
});

it("passes on a change of role, a save by someone, and being taken out", async () => {
  const { socket, hooks } = await join([]);
  socket.receive({ type: "role", role: "view" });
  expect(hooks.role).toHaveBeenCalledWith("view");
  socket.receive({ type: "work", kind: "drawings", etag: "e2", by: "sam" });
  expect(hooks.work).toHaveBeenCalledWith("drawings", "e2", "sam");
  socket.receive({ type: "closed" });
  expect(hooks.closed).toHaveBeenCalled();
});

it("keeps a drawing let go of until it is saved, and only a few seconds at most", async () => {
  const { room, socket } = await join([person("sam")]);
  const changes = vi.fn();
  room.subscribe("sketch", changes);
  socket.receive({ type: "sketch", id: "sam", drawing: arrow });
  expect(room.people.get("sam")!.sketch).toMatchObject({ live: true, drawing: arrow });
  socket.receive({ type: "sketch", id: "sam", drawing: null });
  expect(room.people.get("sam")!.sketch).toMatchObject({ live: false, drawing: arrow });
  await vi.advanceTimersByTimeAsync(landingFor + 10);
  expect(room.people.get("sam")!.sketch).toBeNull();
  expect(changes).toHaveBeenCalledTimes(3);
});

it("shows nothing for a sketch that isn't a drawing", async () => {
  const { room, socket } = await join([person("sam")]);
  socket.receive({ type: "sketch", id: "sam", drawing: { kind: "Nonsense" } });
  expect(room.people.get("sam")!.sketch).toBeNull();
});

it("dates a playing spot from its age on arrival and on a change of role", async () => {
  const playing = person("sam", { spot: spot({ playing: true }) });
  const fiveSecondsIn = { ...playing, spot_age: 5_000 };
  const { room, socket } = await join([fiveSecondsIn, person("lee")]);
  const start = performance.now() - 5_000;
  expect(room.people.get("sam")!.spotAt).toBe(start);
  expect(room.people.get("lee")!.spotAt).toBe(performance.now());
  await vi.advanceTimersByTimeAsync(2_000);
  const changed = { ...playing, role: "view" as const, spot_age: 7_000 };
  socket.receive({ type: "person", person: changed });
  expect(room.people.get("sam")!.spotAt).toBe(start);
});

it("dates a spot from its age, as when the person goes back to a tab whose spot came earlier", async () => {
  const { room, socket } = await join([person("sam"), person("lee")]);
  socket.receive({ type: "spot", id: "sam", spot: spot({ playing: true }), spot_age: 6_000 });
  expect(room.people.get("sam")!.spotAt).toBe(performance.now() - 6_000);
  // An older service sends no age: the spot is new.
  socket.receive({ type: "spot", id: "lee", spot: spot({ playing: true }) });
  expect(room.people.get("lee")!.spotAt).toBe(performance.now());
});

it("sends its place as it is now, not as it was when it last moved, after a drop and on take control", async () => {
  const { room, socket } = await join([person("sam")]);
  room.setSpot(spot({ seconds: 10, playing: true, speed: 2 }));
  await vi.advanceTimersByTimeAsync(3_000);
  socket.drop();
  await vi.advanceTimersByTimeAsync(1_000);
  const again = FakeSocket.last!;
  again.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people: [person("sam")] });
  // Playing at double speed for four seconds since it was sent at 10.
  expect(again.of("spot").at(-1)!.spot).toMatchObject({ seconds: 18, playing: true });
  await vi.advanceTimersByTimeAsync(500);
  room.takeControl("sam");
  expect(again.of("spot").at(-1)!.spot).toMatchObject({ seconds: 19, following: "sam" });
  await vi.advanceTimersByTimeAsync(500);
  room.stopControl();
  expect(again.of("spot").at(-1)!.spot).toMatchObject({ seconds: 20, following: null });
  // A paused place stays where it is.
  room.setSpot(spot({ seconds: 20, playing: false }));
  await vi.advanceTimersByTimeAsync(2_000);
  room.takeControl("sam");
  expect(again.of("spot").at(-1)!.spot.seconds).toBe(20);
  expect(room.mySpot!.seconds).toBe(20);
});

it("lets go of a sketch across a short drop unless more of it arrives", async () => {
  const people = [person("sam"), person("lee")];
  const { room, socket } = await join(people);
  for (const { id } of people) socket.receive({ type: "sketch", id, drawing: arrow });
  socket.drop();
  await vi.advanceTimersByTimeAsync(1_000);
  const again = FakeSocket.last!;
  again.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people });
  expect(room.people.get("sam")!.sketch?.live).toBe(false);
  again.receive({ type: "sketch", id: "lee", drawing: arrow });
  await vi.advanceTimersByTimeAsync(landingFor);
  expect(room.people.get("sam")!.sketch).toBeNull();
  expect(room.people.get("lee")!.sketch?.live).toBe(true);
});

it("says once who arrives, not who was already there, nor someone back from a refresh", async () => {
  const { room, socket } = await join([person("sam")]);
  expect(room.arrival).toBeNull();
  socket.receive({ type: "person", person: person("kit", { name: "Kit" }) });
  expect(room.arrival).toBe("Kit is here");
  // A change of role is no arrival.
  socket.receive({ type: "person", person: person("kit", { name: "Kit", role: "view" }) });
  expect(room.arrival).toBe("Kit is here");
  room.clearArrival();
  socket.receive({ type: "left", id: "sam" });
  socket.receive({ type: "person", person: person("sam", { name: "Sam" }) });
  expect(room.arrival).toBeNull();
  socket.receive({ type: "left", id: "sam" });
  await vi.advanceTimersByTimeAsync(lostAfter + 1);
  socket.receive({ type: "person", person: person("sam", { name: "Sam" }) });
  expect(room.arrival).toBe("Sam is here");
});

/** A room whose live connection can't be made, while the service answers or not, as `answered` says. */
function cutOff(hooks: { catchUp: () => Promise<unknown> }, how: "ticket" | "socket" | "no service" = "ticket") {
  let service = how !== "no service";
  const room = new LiveRoom("room-1", {
    ticket: async () => {
      if (how === "socket") return { ticket: "t", url: null };
      throw new Error(service ? "Could not connect right now." : "Failed to fetch");
    },
    // A network that blocks the connection closes it at once.
    open: (url) => {
      const socket = new FakeSocket(url);
      queueMicrotask(() => socket.drop());
      return socket;
    },
    location: { protocol: "http:", host: "localhost" },
    answered: () => service,
  }, hooks);
  return { room, serviceBack: () => { service = true; } };
}

it("reads the saved work again every five seconds while the connection can't be made, one read at a time", async () => {
  for (const how of ["ticket", "socket"] as const) {
    let finish = () => {};
    const catchUp = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { room } = cutOff({ catchUp }, how);
    room.start();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(catchUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(catchUp).toHaveBeenCalledTimes(1);
    // A slow read: no second one starts while it is on its way.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(catchUp).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(catchUp).toHaveBeenCalledTimes(2);
    finish();
    room.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(catchUp).toHaveBeenCalledTimes(2);
  }
});

it("stops reading once the connection is back, and reads nothing while it is up or out of sight", async () => {
  const catchUp = vi.fn(async () => {});
  let refuse = true;
  const room = new LiveRoom("room-1", {
    ticket: async () => {
      if (refuse) throw new Error("Could not connect right now.");
      return { ticket: "t", url: null };
    },
    open: (url) => new FakeSocket(url), location: { protocol: "http:", host: "localhost" },
  }, { catchUp });
  room.start();
  await vi.advanceTimersByTimeAsync(5_100);
  expect(catchUp).toHaveBeenCalledTimes(1);

  // Out of sight, nothing is read; back in sight, reading goes on.
  const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(catchUp).toHaveBeenCalledTimes(1);
  hidden.mockRestore();
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(catchUp).toHaveBeenCalledTimes(2);

  // Connected: `work` says when someone saves, so nothing more is read by the clock.
  refuse = false;
  await vi.advanceTimersByTimeAsync(15_000);
  FakeSocket.last!.receive({ type: "welcome", you: "me", name: "Me", role: "edit", people: [] });
  const reads = catchUp.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(catchUp).toHaveBeenCalledTimes(reads);
  room.stop();
});

it("waits for the connection's own tries while the service itself doesn't answer", async () => {
  const catchUp = vi.fn(async () => {});
  const { room, serviceBack } = cutOff({ catchUp }, "no service");
  room.start();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(catchUp).not.toHaveBeenCalled();
  // The service answers the next try, though the live connection still can't be made: reading starts again.
  serviceBack();
  await vi.advanceTimersByTimeAsync(15_000 + 5_000);
  expect(catchUp).toHaveBeenCalledTimes(1);
  room.stop();
});
