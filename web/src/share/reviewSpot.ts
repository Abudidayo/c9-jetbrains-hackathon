import { useEffect } from "react";

/** Where each open game's review is: the round on the player and the moment in it. */
const spots = new Map<string, { round: number; seconds: number }>();

/** Called by the review as it plays, so a trip to the sign-in page comes back to the same round and moment. */
export function useReviewSpot(gameId: string, round: number | undefined, seconds: number) {
  useEffect(() => {
    if (round === undefined) spots.delete(gameId);
    else spots.set(gameId, { round, seconds });
  });
}

/** The review's address at the round and moment it is at, keeping the rest of its address. */
export function reviewAddress(gameId: string, pathname: string, search: string) {
  const address = new URLSearchParams(search);
  const spot = spots.get(gameId);
  if (spot) {
    address.set("round", String(spot.round));
    // A tenth of a second is as fine as the timeline goes.
    address.set("seconds", String(Math.round(spot.seconds * 10) / 10));
  }
  const query = address.toString();
  return query ? `${pathname}?${query}` : pathname;
}
