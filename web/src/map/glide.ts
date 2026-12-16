import { boardMargin, PORTRAIT_SIZE } from "./layout";
import { MAP_SIZE } from "./projection";
import type { GamePoint } from "./types";

type Marker<T> = { player: T; anchor: GamePoint; x: number; y: number };

export type GlideState = {
  time: number;
  size: number;
  rotation: number;
  players: ReadonlyMap<string, { anchor: GamePoint; offset: GamePoint }>;
};

export function glideMarkers<T extends { player_id: string }>(
  markers: Marker<T>[], previous: GlideState | null, now: number, glide: boolean, size = PORTRAIT_SIZE, rotation = 0,
) {
  const margin = boardMargin(size);
  const clampCentre = (value: number) => Math.max(margin, Math.min(value, MAP_SIZE - margin));
  // Only the players' own moves glide. Another icon size or side of the map shows at once.
  const from = glide && previous?.size === size && previous.rotation === rotation ? previous : undefined;
  const fraction = from ? 1 - Math.exp(-(now - from.time) / 90) : 1;
  const players = new Map<string, { anchor: GamePoint; offset: GamePoint }>();
  const shown = markers.map(marker => {
    const { player, anchor, x, y } = marker;
    const target = { x: x - anchor.x, y: y - anchor.y };
    const last = from?.players.get(player.player_id);
    // Further than this between two frames is a jump, however large the icons are.
    if (last && Math.hypot(anchor.x - last.anchor.x, anchor.y - last.anchor.y) < PORTRAIT_SIZE) {
      const centre = {
        x: clampCentre(x + (last.offset.x - target.x) * (1 - fraction)),
        y: clampCentre(y + (last.offset.y - target.y) * (1 - fraction)),
      };
      players.set(player.player_id, { anchor, offset: { x: centre.x - anchor.x, y: centre.y - anchor.y } });
      return { ...marker, ...centre };
    }
    players.set(player.player_id, { anchor, offset: target });
    return marker;
  });
  return { shown, state: { time: now, size, rotation, players } };
}

type Place = { anchor: GamePoint; x: number; y: number };
type Slide = { from: Place; to: Place; start: number };
export type SlideState = { size: number; rotation: number; players: ReadonlyMap<string, Slide> };

/** Recorded spots and Routes: how long, in milliseconds, a player takes to slide to a newly recorded place. */
export const SLIDE_MS = 250;
// Gentle at both ends, so a slide neither kicks off nor stops short.
const easeInOut = (fraction: number) => (1 - Math.cos(Math.PI * fraction)) / 2;
const samePlace = (a: Place, b: Place) => a.x === b.x && a.y === b.y && a.anchor.x === b.anchor.x && a.anchor.y === b.anchor.y;

function placeAt({ from, to, start }: Slide, now: number): Place {
  const share = easeInOut(Math.min(1, Math.max(0, (now - start) / SLIDE_MS)));
  const along = (a: number, b: number) => a + (b - a) * share;
  return { anchor: { x: along(from.anchor.x, to.anchor.x), y: along(from.anchor.y, to.anchor.y) },
    x: along(from.x, to.x), y: along(from.y, to.y) };
}

/**
 * Slides each player, with their place on the map (`anchor`), from where the map shows them now to a new place in a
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
    const to = { anchor: marker.anchor, x: marker.x, y: marker.y };
    const last = from?.players.get(marker.player.player_id);
    const slide = !last || marker.player.alive === false ? { from: to, to, start: now }
      : samePlace(last.to, to) ? last
        : { from: placeAt(last, now), to, start: now };
    players.set(marker.player.player_id, slide);
    return { ...marker, ...placeAt(slide, now) };
  });
  return { shown, state: { size, rotation, players } };
}
