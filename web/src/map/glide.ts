import { PORTRAIT_SIZE } from "./layout";
import type { GamePoint } from "./types";

type Marker<T> = { player: T; x: number; y: number };

type Place = GamePoint;
type Slide = { from: Place; to: Place; start: number };
export type SlideState = { size: number; rotation: number; players: ReadonlyMap<string, Slide> };

/** Recorded spots and Routes: how long, in milliseconds, a player takes to slide to a newly recorded place. */
export const SLIDE_MS = 250;
// Gentle at both ends, so a slide neither kicks off nor stops short.
const easeInOut = (fraction: number) => (1 - Math.cos(Math.PI * fraction)) / 2;
const samePlace = (a: Place, b: Place) => a.x === b.x && a.y === b.y;

function placeAt({ from, to, start }: Slide, now: number): Place {
  const share = easeInOut(Math.min(1, Math.max(0, (now - start) / SLIDE_MS)));
  const along = (a: number, b: number) => a + (b - a) * share;
  return { x: along(from.x, to.x), y: along(from.y, to.y) };
}

/**
 * Recorded spots and Routes: slides each player from where the map shows them now to a newly recorded place in a
 * fixed time, however far it is. A new place during a slide starts a new slide from where the player is then. Off
 * playback, or after another icon size or side of the map, each player shows at their place at once. So does a dead
 * player: a kill can record the death away from where the player last stood, and the mark belongs there, not on the way.
 */
export function slideMarkers<T extends { player_id: string; alive?: boolean | null }>(
  markers: Marker<T>[], previous: SlideState | null, now: number, glide: boolean, size = PORTRAIT_SIZE, rotation = 0,
) {
  const from = glide && previous?.size === size && previous.rotation === rotation ? previous : undefined;
  const players = new Map<string, Slide>();
  const shown = markers.map(marker => {
    const to = { x: marker.x, y: marker.y };
    const last = from?.players.get(marker.player.player_id);
    const slide = !last || marker.player.alive === false ? { from: to, to, start: now }
      : samePlace(last.to, to) ? last
        : { from: placeAt(last, now), to, start: now };
    players.set(marker.player.player_id, slide);
    return { ...marker, ...placeAt(slide, now) };
  });
  return { shown, state: { size, rotation, players } };
}
