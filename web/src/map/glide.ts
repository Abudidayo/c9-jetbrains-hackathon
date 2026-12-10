import { PORTRAIT_SIZE } from "./layout";
import type { GamePoint } from "./types";

type Marker<T> = { player: T; anchor: GamePoint; x: number; y: number };

export type GlideState = {
  time: number;
  players: ReadonlyMap<string, { anchor: GamePoint; offset: GamePoint }>;
};

export function glideMarkers<T extends { player_id: string }>(
  markers: Marker<T>[], previous: GlideState | null, now: number, glide: boolean,
) {
  const fraction = previous ? 1 - Math.exp(-(now - previous.time) / 90) : 1;
  const players = new Map<string, { anchor: GamePoint; offset: GamePoint }>();
  const shown = markers.map(marker => {
    const { player, anchor, x, y } = marker;
    const target = { x: x - anchor.x, y: y - anchor.y };
    const last = glide ? previous?.players.get(player.player_id) : undefined;
    if (last && Math.hypot(anchor.x - last.anchor.x, anchor.y - last.anchor.y) < PORTRAIT_SIZE) {
      const offset = {
        x: last.offset.x + (target.x - last.offset.x) * fraction,
        y: last.offset.y + (target.y - last.offset.y) * fraction,
      };
      players.set(player.player_id, { anchor, offset });
      return { ...marker, x: anchor.x + offset.x, y: anchor.y + offset.y };
    }
    players.set(player.player_id, { anchor, offset: target });
    return marker;
  });
  return { shown, state: { time: now, players } };
}
