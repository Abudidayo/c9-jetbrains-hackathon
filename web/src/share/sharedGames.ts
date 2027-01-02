import { useCallback, useContext } from "react";
import { evaluationSavesSettled, getGame, getRoomEvaluationStatus, isHosted, isNothingSaved, listRooms } from "../api/client";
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
    if (!mine.length) return { shared };
    await evaluationSavesSettled();
    const statuses = await Promise.all(mine.map(async room => [room.game_id, await roomStatus(room, signal)] as const));
    return { shared, statuses: Object.fromEntries(statuses) };
  }, [coach]);
  const { data, loading } = useApi(load);
  return { shared: data?.shared ?? [], statuses: data?.statuses, loadingRooms: Boolean(coach && isHosted() && loading) };
}

/** A shared game's card on the hosted site: the game, and its evaluation as it is in the shared copy. */
export async function loadSharedGame(room: Room, signal: AbortSignal) {
  const { game } = await getGame(room.game_id, signal);
  return { game, status: await roomStatus(room, signal) };
}

async function roomStatus(room: Room, signal: AbortSignal) {
  try {
    return await getRoomEvaluationStatus(room.id, signal);
  } catch (cause) {
    if (isNothingSaved(cause)) return "Not started" as const;
    signal.throwIfAborted();
    // The card still opens the game when its evaluation can't be read.
    return null;
  }
}
