import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  evaluationSavesSettled, getRoomEvaluationStatus, isHosted, isNothingSaved, listEvaluationStatuses, listRooms,
} from "../api/client";
import { SessionContext } from "../auth/session";
import type { Room } from "./room";
import type { components } from "../api/schema";
import { forgetRoom, keepRoom, keptRooms, onRoomLost } from "./roomStore";

type Status = components["schemas"]["EvaluationStatus"] | null;
type EvaluationStatuses = Awaited<ReturnType<typeof listEvaluationStatuses>>;

/** What a page knows of the signed-in person's shared games. */
interface Known {
  /** Every shared game the person is in, their own too. Undefined until the list was first read. */
  rooms?: Room[];
  /** The list was read once, or tried and couldn't be. */
  settled: boolean;
  /** How many reads of the list in a row failed. */
  failures: number;
  /** Each shared game's evaluation status as last read, by room, on the hosted site. */
  statuses: Readonly<Record<string, Status>>;
  /** On the coach's own service, every game's status as read again while someone else can change one. */
  evaluations?: EvaluationStatuses;
  /** Goes up when the person joins or leaves a shared game after the list was first read. */
  changes: number;
}

const sameRooms = (one: Room[], other: Room[]) => one.length === other.length && one.every((room, index) => {
  const that = other[index];
  return room.id === that.id && room.game_id === that.game_id && room.role === that.role && room.owner === that.owner;
});
const sameIds = (one: Room[], other: Room[]) => {
  const ids = new Set(one.map(({ id }) => id));
  return one.length === other.length && other.every(({ id }) => ids.has(id));
};

/**
 * One person's shared games and their statuses, read again on request. Each read runs to its end, however slow: a
 * new request skips what is still being read instead of stopping it. Nothing read for one person reaches the next,
 * as each person gets a watch of their own.
 */
class SharedGamesWatch {
  private listeners = new Set<() => void>();
  private controller = new AbortController();
  private readingRooms: AbortController | null = null;
  private readingStatuses = new Map<string, AbortController>();
  private readingEvaluations: AbortController | null = null;
  // The rooms as last listed, and the reads of the list started so far.
  private listed?: Room[];
  private reads = 0;
  // Games the person was taken out of, with the reads started by then. Only a later read can list one again.
  private gone = new Map<string, number>();
  known: Known;

  constructor(readonly person: string | null) {
    this.known = person === null
      ? { rooms: [], settled: true, failures: 0, statuses: {}, changes: 0 }
      : { settled: false, failures: 0, statuses: {}, changes: 0 };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.known;

  /** Reads the list now and follows the games the person is taken out of, until the returned stop. */
  start = () => {
    this.controller = new AbortController();
    const unfollow = onRoomLost((roomId) => {
      forgetRoom(roomId);
      this.gone.set(roomId, this.reads);
      this.publish({});
    });
    this.readRooms();
    return () => {
      unfollow();
      this.controller.abort();
      this.readingRooms = null;
      this.readingStatuses.clear();
      this.readingEvaluations = null;
    };
  };

  /** Reads the list, each shared game's status and, on the coach's own service, every game's status again. */
  again = () => {
    this.readRooms();
    if (!isHosted()) this.readEvaluations();
  };

  private publish(change: Partial<Known>) {
    const before = this.known.rooms;
    let rooms = this.listed ? this.listed.filter(({ id }) => !this.gone.has(id)) : before;
    // The same list each time nothing changed, so the page asks for nothing again.
    if (rooms && before && sameRooms(rooms, before)) rooms = before;
    const changed = Boolean(rooms && before && !sameIds(rooms, before));
    this.known = { ...this.known, ...change, rooms, changes: this.known.changes + (changed ? 1 : 0) };
    this.listeners.forEach((listener) => listener());
  }

  private readRooms() {
    if (this.person === null || this.readingRooms) return;
    const reading = this.controller;
    const { signal } = reading;
    this.readingRooms = reading;
    const started = ++this.reads;
    listRooms(signal).then((rooms) => {
      if (signal.aborted) return;
      rooms.forEach(keepRoom);
      // On the hosted site a game shared before a restart is missing from the list until it is opened again.
      const listed = new Set(rooms.map(({ id }) => id));
      const all = [...rooms, ...(isHosted() ? keptRooms().filter(({ id }) => !listed.has(id)) : [])];
      for (const { id } of all) {
        if ((this.gone.get(id) ?? started) < started) this.gone.delete(id);
      }
      this.listed = all;
      this.publish({ settled: true, failures: 0 });
      if (isHosted()) this.known.rooms?.forEach((room) => this.readStatus(room));
    }, () => {
      if (!signal.aborted) this.publish({ settled: true, failures: this.known.failures + 1 });
    }).finally(() => {
      if (this.readingRooms === reading) this.readingRooms = null;
    });
  }

  private readStatus(room: Room) {
    if (this.readingStatuses.has(room.id)) return;
    const reading = this.controller;
    const { signal } = reading;
    this.readingStatuses.set(room.id, reading);
    evaluationSavesSettled().then(() => roomStatus(room, signal)).then((status) => {
      if (!signal.aborted && this.known.statuses[room.id] !== status) {
        this.publish({ statuses: { ...this.known.statuses, [room.id]: status } });
      }
    }, () => undefined).finally(() => {
      if (this.readingStatuses.get(room.id) === reading) this.readingStatuses.delete(room.id);
    });
  }

  private readEvaluations() {
    if (this.readingEvaluations) return;
    const reading = this.controller;
    const { signal } = reading;
    this.readingEvaluations = reading;
    listEvaluationStatuses(signal).then((evaluations) => {
      if (!signal.aborted && JSON.stringify(evaluations) !== JSON.stringify(this.known.evaluations)) {
        this.publish({ evaluations });
      }
      // A card keeps the status it has when it can't be read again.
    }, () => undefined).finally(() => {
      if (this.readingEvaluations === reading) this.readingEvaluations = null;
    });
  }
}

// The same empty list each time, as a new one makes the Library load its games again.
const noRooms: Room[] = [];

/**
 * The signed-in person's shared games, with their evaluation statuses, read again while someone else can change them.
 * On the hosted site a game someone shared with the coach is a Library card of its own (`shared`), and the owner's
 * shared copy gives the status of their own card (`mine`). On the coach's own service a shared game is one of the
 * coach's games, with the owner's bubble.
 */
export function useSharedGames() {
  const person = useContext(SessionContext)?.coach?.email ?? null;
  const [kept, setKept] = useState(() => new SharedGamesWatch(person));
  let watch = kept;
  if (kept.person !== person) {
    watch = new SharedGamesWatch(person);
    setKept(watch);
  }
  const known = useSyncExternalStore(watch.subscribe, watch.snapshot);
  useEffect(() => watch.start(), [watch]);
  const together = Boolean(known.rooms?.length);
  // A list that couldn't be read is tried again by itself.
  const readAgain = useReadAgain(together || known.failures > 0);
  useEffect(() => {
    if (readAgain) watch.again();
  }, [readAgain, watch]);

  const rooms = known.rooms ?? noRooms;
  const { statuses, evaluations } = known;
  const hosted = isHosted();
  const shared = useMemo(() => rooms.filter(({ role }) => role !== "owner"), [rooms]);
  const mine = useMemo(() => hosted ? rooms.filter(({ role }) => role === "owner") : noRooms, [rooms, hosted]);
  return {
    shared,
    mine,
    statuses,
    /** Whether the list was read once, or tried and couldn't be. */
    settled: known.settled,
    /** Goes up when the person joins or leaves a shared game while the page is open. */
    changes: known.changes,
    /** The list of shared games couldn't be read, also when tried again. */
    failed: known.failures > 1,
    retry: watch.again,
    /** The card of a game someone shared with the coach. It shows no status until one is read. */
    sharedStatus: (room: Room): Status => room.id in statuses ? statuses[room.id] : "Not started",
    /** The coach's own card: the status given (`status`) unless a newer one was read. */
    ownStatus: (gameId: string, status: Status): Status => {
      if (!hosted) return evaluations && gameId in evaluations ? evaluations[gameId] : status;
      const room = mine.find(({ game_id }) => game_id === gameId);
      return room && room.id in statuses ? statuses[room.id] : status;
    },
  };
}

// How often the Library reads its games' evaluations again while someone else can change them.
export const readAgainEvery = 5_000;

/**
 * A count that goes up each time the Library reads its games' evaluations again: when the page comes back into sight,
 * and every few seconds while it is in sight and someone else can change them (`together`).
 */
export function useReadAgain(together: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") setCount(value => value + 1);
    };
    document.addEventListener("visibilitychange", again);
    const timer = together ? window.setInterval(again, readAgainEvery) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.clearInterval(timer);
    };
  }, [together]);
  return count;
}

export async function roomStatus(room: Room, signal: AbortSignal) {
  try {
    return await getRoomEvaluationStatus(room.id, signal);
  } catch (cause) {
    if (isNothingSaved(cause)) return "Not started" as const;
    signal.throwIfAborted();
    // The card still opens the game when its evaluation can't be read.
    return null;
  }
}
