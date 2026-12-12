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
