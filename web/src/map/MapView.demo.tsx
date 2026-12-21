import { useState } from "react";
import { MapView } from "./MapView";
import type { Timeline } from "./frame";

// Invented practice round. No service or match files are read by this demo.
const at = (seconds: number) => new Date(Date.UTC(2030, 0, 1, 12, 0, seconds)).toISOString();
function player(name: string, agent: string, team: string, x: number, y: number, seconds = 0, alive = true) {
  return { player_id: name, name, agent, team_id: team, position: { x, y }, at: at(seconds),
    previous_event_at: null, alive, weapon: "Vandal", abilities: null, missing: { abilities: "Invented round has no ability inventory." } };
}

const timeline: Timeline = {
  game_id: "invented-map-demo", round_number: 1, missing: {}, alive: [], star_uses: [],
  players: [
    player("Ember", "Omen", "sky", 5000, -4000),
    player("Wren", "Jett", "sky", 5000, -4000),
    player("Moth", "KAY/O", "sky", 5391, -4000),
    player("Pine", "Sage", "sky", -2700, -6100),
    player("Sol", "Sova", "sky", 3500, -2000),
    player("Echo", "Cypher", "coral", 6600, -6750),
    player("Vale", "Viper", "coral", 1100, -7500),
    player("Ash", "Clove", "coral", -2450, -7800),
    player("Pearl", "Raze", "coral", 3900, -8100),
    player("Lark", "Fade", "coral", -1600, -9450),
    player("Wren", "Jett", "sky", 3150, -4150, 4, false),
    player("Moth", "KAY/O", "sky", 5600, -4000, 4),
    player("Ember", "Omen", "sky", 6100, -6150, 8),
  ],
  events: [
    { kind: "spike", time_recorded: true, action: "player-started-plantBomb", player_id: "Ember", at: at(8), site_status: "not_a_plant", missing: {} },
    { kind: "spike", time_recorded: true, action: "player-completed-plantBomb", player_id: "Ember", at: at(12), site_status: "no_position", missing: { site: "The planter's position was not recorded." } },
    { kind: "spike", time_recorded: true, action: "player-completed-defuseBomb", player_id: "Echo", at: at(20), site_status: "not_a_plant", missing: {} },
  ],
};

export function MapViewDemo() {
  const [seconds, setSeconds] = useState(8);
  if (!import.meta.env.DEV) return null;
  return <main style={{ margin: "auto", maxWidth: 820, padding: 16 }}>
    <h1>Ascent - invented practice round</h1>
    <label>Time in this round: {seconds} s
      <input type="range" min="0" max="20" value={seconds} onChange={e => setSeconds(Number(e.target.value))} />
    </label>
    <div style={{ height: "min(76dvh, 730px)" }}>
      <MapView mapName="Ascent" timeline={timeline} at={at(seconds)} coachTeamId="sky" />
    </div>
  </main>;
}
