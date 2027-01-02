import type { components } from "../api/schema";
import { isDrawing, type Drawing } from "../review/draw/drawings";
import { LiveConnection, type LiveDeps } from "./connection";
import type { FromPage, LiveCursor, LivePerson, LiveSpot, ToPage } from "./messages";
import { momentNow, type Place } from "./spot";

type Role = components["schemas"]["Role"];
type WorkKind = components["schemas"]["WorkKind"];

/** A drawing someone is making, or has just let go of until it arrives saved. */
export interface Sketch {
  drawing: Drawing;
  /** False once they let go: it stays until the saved drawing shows, so it never flickers. */
  live: boolean;
  at: number;
}

/** Someone else in the game, with when their spot and cursor last came, by this page's clock. */
export interface Person extends Omit<LivePerson, "spot_age"> {
  spotAt: number;
  cursorAt: number;
  sketch: Sketch | null;
}

/** Where this page is, as the cursors and bubbles need it. */
export interface Here {
  place: Place;
  tab: LiveSpot["tab"];
  roundNumber: number | null;
  evaluation: LiveSpot["evaluation"];
  /** Ask covers the panel, so cursors over the panel don't show. */
  askOpen: boolean;
}

export interface RoomHooks {
  role?: (role: Role) => void;
  closed?: () => void;
  work?: (kind: WorkKind, etag: string, by: string) => void;
  /** The connection is up, the first time or again: others may have saved while it was not. */
  arrived?: () => void;
  /** The owner's Share list, when their tab connects and after each change from any of their tabs. */
  members?: (members: components["schemas"]["Member"][]) => void;
  /** Reads the saved evaluation and drawings again and merges them in, as on `arrived`. */
  catchUp?: () => Promise<unknown>;
}

type Topic = "people" | "cursor" | "sketch" | "follow" | "typing";

/** Someone who is gone from the page after this long without the connection. */
export const lostAfter = 5_000;
/** A drawing let go of stays this long at most while its save arrives. */
export const landingFor = 4_000;
/** While the connection can't be made, and the service answers, the saved work is read again this often. */
export const catchUpEvery = 5_000;

/**
 * Who else is in a shared game and where, kept outside React: a cursor moving many times a second changes nothing
 * React draws. Each part has its own listeners, so the bubbles draw again when someone moves to another round and
 * never when a cursor moves.
 */
export class LiveRoom {
  you: string | null = null;
  /** This page's own name, as the others see it. */
  yourName: string | null = null;
  role: Role | null = null;
  readonly people = new Map<string, Person>();
  connected = false;
  /** Whose page this one takes control of, as the person chose. */
  following: string | null = null;
  /** A few words after take control ended without the person ending it: "Sam left". */
  notice: string | null = null;
  /** Who came into the game last, for a screen reader: "Kit is here". Not those already there as this page opened. */
  arrival: string | null = null;
  here: Here | null = null;
  private readonly listeners = new Map<Topic, Set<() => void>>();
  private readonly versions = new Map<Topic, number>();
  private readonly connection: LiveConnection;
  private lostTimer: ReturnType<typeof setTimeout> | null = null;
  private awayTimer: ReturnType<typeof setTimeout> | null = null;
  private landingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private catchUpTimer: ReturnType<typeof setTimeout> | null = null;
  private catchingUp = false;
  /** False after a try to connect the service itself didn't answer: reading the work would fail too. */
  private serviceAnswers = true;
  private spot: LiveSpot | null = null;
  /** When `spot` was set, by this page's clock. */
  private spotAt = 0;
  private cursor: LiveCursor | null = null;
  private stopped = false;
  /** When each person last left, by this page's clock: back within a few seconds, they only refreshed their page. */
  private leftAt = new Map<string, number>();

  constructor(readonly roomId: string, deps: LiveDeps, private hooks: RoomHooks = {}) {
    this.connection = new LiveConnection(roomId, deps, {
      message: (message) => this.receive(message),
      connected: (up) => this.changeConnection(up),
      failed: (answered) => this.connectionFailed(answered),
    });
  }

  setHooks(hooks: RoomHooks) {
    this.hooks = hooks;
  }

  start() {
    this.stopped = false;
    document.addEventListener("visibilitychange", this.visibility);
    this.connection.start();
  }

  stop() {
    this.stopped = true;
    document.removeEventListener("visibilitychange", this.visibility);
    this.stopCatchingUp();
    this.connection.stop();
    if (this.lostTimer) clearTimeout(this.lostTimer);
    this.lostTimer = null;
    if (this.awayTimer) clearTimeout(this.awayTimer);
    this.awayTimer = null;
    this.landingTimers.forEach(clearTimeout);
    this.landingTimers.clear();
  }

  subscribe(topic: Topic, listener: () => void) {
    const set = this.listeners.get(topic) ?? new Set();
    set.add(listener);
    this.listeners.set(topic, set);
    return () => { set.delete(listener); };
  }

  /** Everyone's names, this page's own too, so a bubble has the same letters on every page. */
  names(): string[] {
    const names = [...this.people.values()].map(({ name }) => name);
    return this.yourName === null ? names : [this.yourName, ...names];
  }

  /** Counts up on every change of a part, for React's external stores. */
  version(topic: Topic) {
    return this.versions.get(topic) ?? 0;
  }

  private emit(...topics: Topic[]) {
    for (const topic of topics) {
      this.versions.set(topic, this.version(topic) + 1);
      this.listeners.get(topic)?.forEach((listener) => listener());
    }
  }

  // Sending.

  /** This page's spot, sent when it differs from the last one sent. */
  setSpot(spot: LiveSpot) {
    const next = { ...spot, following: this.following };
    this.spot = next;
    this.spotAt = performance.now();
    this.connection.send({ type: "spot", spot: next });
  }

  /**
   * Sends this page's spot again, with its clock run on to now: the page sends no spot while it only plays on, so the
   * last one can be seconds behind, and pages following this one would jump back to it.
   */
  private sendSpotAgain() {
    if (this.spot) this.setSpot({ ...this.spot, seconds: momentNow(this.spot, this.spotAt, performance.now()) });
  }

  get mySpot() {
    return this.spot;
  }

  setCursor(cursor: LiveCursor | null) {
    const same = cursor === this.cursor || (cursor && this.cursor && cursor.over === this.cursor.over
      && cursor.x === this.cursor.x && cursor.y === this.cursor.y);
    if (same) return;
    this.cursor = cursor;
    this.connection.cursor({ type: "cursor", cursor });
  }

  setSketch(drawing: Drawing | null) {
    this.connection.sketch({ type: "sketch", drawing });
  }

  setTyping(block: string | null) {
    this.connection.send({ type: "typing", block } satisfies FromPage);
  }

  setHere(here: Here) {
    const before = this.here;
    this.here = here;
    if (!before || before.place !== here.place || before.evaluation !== here.evaluation || before.askOpen !== here.askOpen) {
      this.emit("cursor", "sketch");
    }
  }

  // Take control.

  takeControl(id: string) {
    if (!this.people.has(id) || id === this.you) return;
    this.following = id;
    this.notice = null;
    this.sendSpotAgain();
    this.emit("follow", "people");
  }

  /** Ends take control. `notice` says why when the person didn't end it themselves. */
  stopControl(notice: string | null = null) {
    if (this.following === null) return;
    this.following = null;
    this.notice = notice;
    this.sendSpotAgain();
    this.emit("follow", "people");
  }

  /**
   * The person followed is gone from the game. After a refresh, or a short drop of theirs, they are back in a moment
   * and following goes on by itself, so it ends only once they stay away.
   */
  private waitForReturn({ id, name }: Person) {
    if (this.awayTimer) clearTimeout(this.awayTimer);
    this.awayTimer = setTimeout(() => {
      this.awayTimer = null;
      if (this.following === id && !this.people.has(id)) this.stopControl(`${name} left`);
    }, lostAfter);
  }

  /** Drawings let go of are saved by now: the saved drawings were just read again. */
  clearLandings() {
    let changed = false;
    for (const person of this.people.values()) {
      if (person.sketch && !person.sketch.live) {
        person.sketch = null;
        changed = true;
      }
    }
    if (changed) this.emit("sketch");
  }

  clearArrival() {
    if (this.arrival === null) return;
    this.arrival = null;
    this.emit("people");
  }

  clearNotice() {
    if (this.notice === null) return;
    this.notice = null;
    this.emit("people");
  }

  /**
   * Whose spot this page follows now: the person chosen, unless following goes round in a circle back to this page.
   * Then one person in the circle stays where they are and the others follow, so nobody goes round for ever: the
   * first by ID, which every page in the circle works out the same way.
   */
  leader(): Person | null {
    const chosen = this.following && this.people.get(this.following);
    if (!chosen || !this.you) return null;
    const chain = [this.you];
    let person: Person | undefined = chosen;
    while (person) {
      if (chain.includes(person.id)) {
        // A circle further along that this page is not in: follow the one chosen, who goes with it.
        return chosen;
      }
      chain.push(person.id);
      const next: string | null | undefined = person.spot?.following;
      if (!next) return chosen;
      if (next === this.you) {
        const first = [...chain].sort()[0];
        return first === this.you ? null : chosen;
      }
      person = this.people.get(next);
    }
    return chosen;
  }

  // Catching up while the connection can't be made.

  /**
   * Without the connection this page hears no `work`, so while it is in sight it reads the saved work again every few
   * seconds, one read at a time. When the service itself doesn't answer, it waits for the connection's own tries, which
   * wait longer each time: reading then would only fail too.
   */
  private connectionFailed(answered: boolean) {
    this.serviceAnswers = answered;
    if (answered) this.planCatchUp();
    else this.stopCatchingUp();
  }

  private planCatchUp() {
    if (this.catchUpTimer || this.catchingUp || this.stopped || this.connected || !this.serviceAnswers
      || document.visibilityState === "hidden") return;
    this.catchUpTimer = setTimeout(() => void this.catchUp(), catchUpEvery);
  }

  private async catchUp() {
    this.catchUpTimer = null;
    if (this.stopped || this.connected || document.visibilityState === "hidden") return;
    this.catchingUp = true;
    try {
      await this.hooks.catchUp?.();
    } catch {
      // A read that failed is made again next time.
    } finally {
      this.catchingUp = false;
    }
    this.planCatchUp();
  }

  private stopCatchingUp() {
    if (this.catchUpTimer) clearTimeout(this.catchUpTimer);
    this.catchUpTimer = null;
  }

  private readonly visibility = () => {
    if (document.visibilityState === "hidden") this.stopCatchingUp();
    else this.planCatchUp();
  };

  // Receiving.

  private changeConnection(up: boolean) {
    this.connected = up;
    if (up) {
      this.serviceAnswers = true;
      this.stopCatchingUp();
      if (this.lostTimer) clearTimeout(this.lostTimer);
      this.lostTimer = null;
      return;
    }
    // A short drop hides nobody. After a while without the connection the others go.
    if (this.lostTimer || this.stopped) return;
    // We may miss the release while offline. Only another stroke can keep the preview live.
    for (const person of this.people.values()) {
      if (person.sketch?.live) this.receiveSketch(person, null, performance.now());
    }
    this.emit("sketch");
    this.lostTimer = setTimeout(() => {
      this.lostTimer = null;
      if (this.connected) return;
      this.people.clear();
      this.following = null;
      this.emit("people", "cursor", "sketch", "follow", "typing");
    }, lostAfter);
  }

  private upsert(person: LivePerson, now: number) {
    const before = this.people.get(person.id);
    // Only the service dates a spot, never the other page. An older service sends no age: the spot is new.
    const { spot_age: age, ...here } = person;
    this.people.set(person.id, {
      ...here,
      spotAt: now - (age ?? 0),
      cursorAt: person.cursor ? now : before?.cursorAt ?? 0,
      sketch: before?.sketch ?? null,
    });
  }

  private receive(message: ToPage) {
    const now = performance.now();
    switch (message.type) {
      case "welcome": {
        this.you = message.you;
        this.yourName = message.name;
        this.role = message.role;
        const here = new Set(message.people.map((person) => person.id));
        const followed = this.following === null ? undefined : this.people.get(this.following);
        for (const id of this.people.keys()) {
          if (here.has(id)) continue;
          this.people.delete(id);
          this.leftAt.set(id, now);
        }
        for (const person of message.people) if (person.id !== message.you) this.upsert(person, now);
        if (followed && !here.has(followed.id)) this.waitForReturn(followed);
        // What this page had before the connection dropped goes out again.
        this.sendSpotAgain();
        if (this.cursor) this.connection.send({ type: "cursor", cursor: this.cursor });
        this.hooks.role?.(message.role);
        this.emit("people", "cursor", "sketch", "follow", "typing");
        this.hooks.arrived?.();
        return;
      }
      case "person": {
        const { id, name } = message.person;
        if (id === this.you) return;
        if (!this.people.has(id) && now - (this.leftAt.get(id) ?? -Infinity) > lostAfter) this.arrival = `${name} is here`;
        this.upsert(message.person, now);
        this.emit("people", "cursor", "typing");
        return;
      }
      case "left": {
        const person = this.people.get(message.id);
        if (!person) return;
        this.people.delete(message.id);
        this.leftAt.set(message.id, now);
        if (this.following === message.id) this.waitForReturn(person);
        this.emit("people", "cursor", "sketch", "typing");
        return;
      }
      case "spot": {
        const person = this.people.get(message.id);
        if (!person) return;
        // Back on another of their tabs, the spot can be older than now. An older service sends no age.
        this.people.set(message.id, { ...person, spot: message.spot, spotAt: now - (message.spot_age ?? 0) });
        this.emit("people", "cursor", "sketch");
        return;
      }
      case "cursor": {
        const person = this.people.get(message.id);
        if (!person) return;
        person.cursor = message.cursor;
        if (message.cursor) person.cursorAt = now;
        this.emit("cursor");
        return;
      }
      case "sketch": {
        const person = this.people.get(message.id);
        if (!person) return;
        this.receiveSketch(person, message.drawing, now);
        this.emit("sketch");
        return;
      }
      case "typing": {
        const person = this.people.get(message.id);
        if (!person) return;
        person.typing = message.block;
        this.emit("typing");
        return;
      }
      case "work":
        this.hooks.work?.(message.kind, message.etag, message.by);
        return;
      case "role":
        this.role = message.role;
        this.hooks.role?.(message.role);
        return;
      case "members":
        this.hooks.members?.(message.members);
        return;
      case "closed":
        this.stop();
        this.hooks.closed?.();
        return;
      case "pong":
        return;
    }
  }

  private receiveSketch(person: Person, drawing: unknown, now: number) {
    const timer = this.landingTimers.get(person.id);
    if (timer) clearTimeout(timer);
    this.landingTimers.delete(person.id);
    if (drawing && isDrawing(drawing)) {
      person.sketch = { drawing, live: true, at: now };
      return;
    }
    if (!person.sketch) return;
    // Let go: it stays until the saved drawing arrives, or a few seconds at most.
    person.sketch = { ...person.sketch, live: false, at: now };
    this.landingTimers.set(person.id, setTimeout(() => {
      this.landingTimers.delete(person.id);
      const current = this.people.get(person.id);
      if (current?.sketch && !current.sketch.live) {
        current.sketch = null;
        this.emit("sketch");
      }
    }, landingFor));
  }
}
