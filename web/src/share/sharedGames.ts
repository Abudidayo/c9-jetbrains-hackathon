import { useCallback, useContext, useEffect, useState } from "react";
import {
  evaluationSavesSettled, getGame, getRoomEvaluationStatus, isHosted, isNothingSaved, listEvaluationStatuses, listRooms,
} from "../api/client";
import { useApi } from "../api/useApi";
import { SessionContext } from "../auth/session";
import type { Room } from "./room";
import { keepRoom, keptRooms } from "./roomStore";

/** Invited games have their own cards. The owner's room supplies the status of the ordinary card. */
export function useLibraryRooms() {
  const coach = useContext(SessionContext)?.coach ?? null;
  const load = useCallback(async (signal: AbortSignal) => {
    if (!coach) return null;
    const rooms = await listRooms(signal);
    rooms.forEach(keepRoom);
    // On the hosted site a game shared before a restart is missing from the list until it is opened again.
    const listed = new Set(rooms.map(({ id }) => id));
    const kept = isHosted() ? keptRooms().filter(({ id }) => !listed.has(id)) : [];
    const all = [...rooms, ...kept];
    const shared = all.filter(({ role }) => role !== "owner");
    const mine = isHosted() ? all.filter(({ role }) => role === "owner") : [];
    const together = all.length > 0;
    if (!mine.length) return { shared, together };
    await evaluationSavesSettled();
    const statuses = await Promise.all(mine.map(async room => [room.game_id, await roomStatus(room, signal)] as const));
    return { shared, together, statuses: Object.fromEntries(statuses) };
  }, [coach]);
  const { data, loading } = useApi(load);
  return {
    shared: data?.shared ?? [], statuses: data?.statuses, loadingRooms: Boolean(coach && isHosted() && loading),
    /** Whether the coach shares a game or was invited to one, so someone else can change an evaluation shown. */
    together: Boolean(data?.together),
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

/**
 * Each game's evaluation status as it is now, by game: every game's on the coach's own service, and on the hosted site
 * the games the coach shares, whose status is their shared copy's.
 */
export async function statusesNow(signal: AbortSignal) {
  if (!isHosted()) return listEvaluationStatuses(signal);
  const mine = (await listRooms(signal)).filter(({ role }) => role === "owner");
  await evaluationSavesSettled();
  return Object.fromEntries(await Promise.all(mine.map(async room => [room.game_id, await roomStatus(room, signal)] as const)));
}

/** A status read again, in place of the one read with the cards. Follows `readAgain` from `useReadAgain`. */
export function useStatusAgain<T>(readAgain: number, read: (signal: AbortSignal) => Promise<T>) {
  const [again, setAgain] = useState<T>();
  useEffect(() => {
    if (!readAgain) return;
    const controller = new AbortController();
    // The card keeps the status it has when it can't be read again.
    read(controller.signal).then(setAgain, () => undefined);
    return () => controller.abort();
  }, [readAgain, read]);
  return again;
}

/** A shared game's card on the hosted site: the game, and its evaluation as it is in the shared copy. */
export async function loadSharedGame(room: Room, signal: AbortSignal) {
  const { game } = await getGame(room.game_id, signal);
  return { game, status: await roomStatus(room, signal) };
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
