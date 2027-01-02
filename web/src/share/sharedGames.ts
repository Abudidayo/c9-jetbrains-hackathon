import { useCallback, useContext } from "react";
import { getGame, getRoomEvaluationStatus, isHosted, isNothingSaved, listRooms } from "../api/client";
import { useApi } from "../api/useApi";
import { SessionContext } from "../auth/session";
import type { Room } from "./room";
import { keepRoom, keptRooms } from "./roomStore";

/** The games other people shared with the signed-in person. Nobody signed in, as on the hosted site at first: none. */
export function useSharedWithMe(): Room[] {
  const coach = useContext(SessionContext)?.coach ?? null;
  const load = useCallback(async (signal: AbortSignal) => {
    if (!coach) return [];
    const rooms = await listRooms(signal);
    rooms.forEach(keepRoom);
    // On the hosted site a game shared before a restart is missing from the list until it is opened again.
    const listed = new Set(rooms.map(({ id }) => id));
    const kept = isHosted() ? keptRooms().filter(({ id }) => !listed.has(id)) : [];
    return [...rooms, ...kept].filter(({ role }) => role !== "owner");
  }, [coach]);
  const { data } = useApi(load);
  return data ?? [];
}

/** A shared game's card on the hosted site: the game, and its evaluation as it is in the shared copy. */
export async function loadSharedGame(room: Room, signal: AbortSignal) {
  const { game } = await getGame(room.game_id, signal);
  try {
    return { game, status: await getRoomEvaluationStatus(room.id, signal) };
  } catch (cause) {
    if (isNothingSaved(cause)) return { game, status: "Not started" as const };
    signal.throwIfAborted();
    // The card still opens the game when its evaluation can't be read.
    return { game, status: null };
  }
}
