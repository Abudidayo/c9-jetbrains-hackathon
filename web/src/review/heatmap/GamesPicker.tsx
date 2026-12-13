import { useEffect, useRef } from "react";
import { listGames } from "../../api/client";
import type { components } from "../../api/schema";
import { useApi } from "../../api/useApi";

type Game = components["schemas"]["Game"];

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// The service combines games only when their map names are exactly the same, so the picker compares them the same way.
const sameMap = (a: string | null, b: string | null) => a !== null && a === b;

interface GamesPickerProps {
  game: Game;
  teamId: string | undefined;
  /** Where the Games button is. The picker opens under it, right-aligned to it, as in the prototype. */
  anchor: DOMRect;
  chosen: string[];
  choose: (gameIds: string[]) => void;
  close: () => void;
  /** Kept open but out of sight, with the games already chosen, while something lies over the panel. */
  hidden?: boolean;
}

/**
 * Adds other games of the team shown to the heat map. One grid is never built from two maps, so only games on this
 * game's map are offered. It opens under the Games row and closes with Done, Escape or a click outside.
 */
export function GamesPicker({ game, teamId, anchor, chosen, choose, close, hidden = false }: GamesPickerProps) {
  const { data, loading, error } = useApi(listGames);
  const dialog = useRef<HTMLDivElement>(null);
  // Fixed to the window, so the side panel's own scrolling does not clip it.
  const place = { top: anchor.bottom + 6, right: window.innerWidth - anchor.right, maxHeight: window.innerHeight - anchor.bottom - 12 };

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => opener?.focus();
  }, []);

  const offered = (data?.games ?? []).filter((item) =>
    item.id !== game.id && sameMap(item.map, game.map) && item.teams.some((team) => team.id === teamId));
  const teamName = game.teams.find((team) => team.id === teamId)?.name?.trim() || "This team";
  const map = game.map?.trim() || "this map";

  return (
    <>
      <div className="heat-games-scrim" onClick={close} aria-hidden="true" hidden={hidden} />
      <div className="heat-games" role="dialog" aria-label={`Games in the heat map, ${teamName} on ${map}`} tabIndex={-1} hidden={hidden}
        ref={dialog} style={place} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
        <div className="heat-games-head"><b>{teamName} on {map}</b></div>
        <div className="heat-games-list">
          <label className="heat-game" data-current>
            <input type="checkbox" checked disabled aria-label="This game, always included" />
            <GameRow game={game} />
            <em>This game</em>
          </label>
          {offered.map((item) => (
            <label key={item.id} className="heat-game">
              <input type="checkbox" checked={chosen.includes(item.id)}
                onChange={() => choose(chosen.includes(item.id) ? chosen.filter((id) => id !== item.id) : [...chosen, item.id])} />
              <GameRow game={item} />
              {item.source === "invented" ? <em>Invented game</em> : <em />}
            </label>
          ))}
          {loading && <p role="status">Loading the games...</p>}
          {error && <p role="alert">Could not load the games. {error.message}</p>}
          {data && !offered.length && <p>No other games of {teamName} on {map} in the library.</p>}
        </div>
        <p className="heat-games-rule">Only games on {map} can be combined, so the heat lands on one map.</p>
        <div className="heat-games-foot">
          <span><b>{chosen.length + 1}</b> {chosen.length ? "games" : "game"} in the heat map</span>
          <button type="button" className="heat-games-done" onClick={close}>Done</button>
        </div>
      </div>
    </>
  );
}

function GameRow({ game }: { game: Game }) {
  const [first, second] = game.teams;
  return (
    <span className="heat-game-row">
      <span>{game.started_at ? day.format(new Date(game.started_at)) : "Date unknown"}</span>
      <span className="heat-game-teams">
        {first?.name?.trim() || "Team unknown"} <b>{first?.rounds_won ?? "?"} - {second?.rounds_won ?? "?"}</b>{" "}
        {second?.name?.trim() || "Team unknown"}
      </span>
    </span>
  );
}
