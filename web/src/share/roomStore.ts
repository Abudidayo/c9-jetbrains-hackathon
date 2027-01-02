import { ApiError, isHosted, onPersonHere, restoreRoom, roomWorkInTab, samePersonHere, watchRooms } from "../api/client";
import type { components } from "../api/schema";
import type { Room } from "./room";

type Member = components["schemas"]["Member"];
/** What this tab keeps of a shared game on the hosted site, to open it again after the site restarts. */
type Kept = { grant: string; gameId: string; owner: string; role: Room["role"]; members: Member[] };

const storageKey = "scouter:rooms";
// Whose shared games those are. The tab keeps them over a reload, and someone else can sign in after it.
const personKey = "scouter:rooms-of";

function readKept(): Record<string, Kept> {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? "{}");
    return typeof kept === "object" && kept !== null && !Array.isArray(kept) ? kept as Record<string, Kept> : {};
  } catch {
    return {};
  }
}

function writeKept(kept: Record<string, Kept>) {
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(kept));
  } catch {
    // Without storage a restart of the hosted site closes the shared game; the owner can share it again.
  }
}

onPersonHere((email) => {
  if (!isHosted()) return;
  try {
    const before = window.sessionStorage.getItem(personKey);
    if (before !== null && before !== email) window.sessionStorage.removeItem(storageKey);
    window.sessionStorage.setItem(personKey, email);
  } catch {
    // Without storage there is nothing kept either.
  }
});

/**
 * Keeps a shared game's grant in this tab, and for its owner the people in it, on the hosted site. The coach's own
 * service keeps shared games on disk, so it needs none of this.
 */
export function keepRoom(room: Room) {
  if (!isHosted()) return;
  const kept = readKept();
  kept[room.id] = {
    grant: room.grant, gameId: room.game_id, owner: room.owner, role: room.role,
    // Only the owner's list is taken back (docs/LIVE_SHARING.md), and only the owner sees it.
    members: room.role === "owner" ? room.members : [],
  };
  writeKept(kept);
}

export function forgetRoom(roomId: string) {
  const kept = readKept();
  if (!(roomId in kept)) return;
  delete kept[roomId];
  writeKept(kept);
}

/** The shared games this tab keeps, as the service would list them. */
export function keptRooms(): Room[] {
  return Object.entries(readKept()).map(([id, kept]) => ({
    id, game_id: kept.gameId, role: kept.role, owner: kept.owner, members: kept.members, grant: kept.grant,
  }));
}

export const isKept = (roomId: string) => roomId in readKept();

const restoring = new Map<string, Promise<Room | null>>();
const restoredListeners = new Set<(room: Room) => void>();
const lostListeners = new Set<(roomId: string) => void>();
const refusedListeners = new Set<(roomId: string) => void>();

/**
 * Opens a shared game again after the hosted site restarted, with its grant and this tab's work in it. Calls that find
 * it gone at the same time share one try; a later restart is a new one. Null only when the grant is missing or refused.
 */
export function restoreKept(roomId: string): Promise<Room | null> {
  const started = restoring.get(roomId);
  if (started) return started;
  const kept = readKept()[roomId];
  const stillHere = samePersonHere();
  const attempt = kept ? restoreRoom({
    grant: kept.grant, ...roomWorkInTab(roomId, kept.gameId, kept.role), members: kept.role === "owner" ? kept.members : [],
  }).then(
    (room) => {
      stillHere();
      keepRoom(room);
      restoredListeners.forEach((listener) => listener(room));
      return room;
    },
    (cause: unknown) => {
      if (cause instanceof ApiError && cause.fromService && (cause.status === 403 || cause.status === 404)) {
        forgetRoom(roomId);
        return null;
      }
      throw cause;
    },
  ) : Promise.resolve(null);
  restoring.set(roomId, attempt);
  const clear = () => restoring.delete(roomId);
  void attempt.then(clear, clear);
  return attempt;
}

export function onRoomRestored(listener: (room: Room) => void) {
  restoredListeners.add(listener);
  return () => { restoredListeners.delete(listener); };
}

/** Told when a shared game's calls say the person can no longer open it. */
export function onRoomLost(listener: (roomId: string) => void) {
  lostListeners.add(listener);
  return () => { lostListeners.delete(listener); };
}

/** Told when the service refused a save in a shared game: the person's access may have changed meanwhile. */
export function onRoomRefused(listener: (roomId: string) => void) {
  refusedListeners.add(listener);
  return () => { refusedListeners.delete(listener); };
}

watchRooms({
  restore: async (roomId) => (await restoreKept(roomId)) !== null,
  lost: (roomId) => lostListeners.forEach((listener) => listener(roomId)),
  refused: (roomId) => refusedListeners.forEach((listener) => listener(roomId)),
});

/** For tests: forgets the restores tried in this page. */
export function resetRestores() {
  restoring.clear();
}
