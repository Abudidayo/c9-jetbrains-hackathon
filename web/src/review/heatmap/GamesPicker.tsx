import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { TeamLogo } from "../../teams/TeamLogo";
import { agentPortraitUrl, getMapByName } from "../../map";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { getTeamLineups, listGames } from "../../api/client";
import type { components } from "../../api/schema";
import { useApi } from "../../api/useApi";
import { useFocusTrap } from "../snapshot/useFocusTrap";
import { dayOf, opponentName, opponentOf } from "./gameName";

type Game = components["schemas"]["Game"];

// The service combines games only when their map names are exactly the same, so the picker compares them the same way.
const sameMap = (a: string | null, b: string | null) => a !== null && a === b;

interface GamesPickerProps {
  game: Game;
  teamId: string | undefined;
  /** Where the Games button is. The picker opens under it, right-aligned to it, as in the prototype. */
  anchor: HTMLButtonElement;
  chosen: string[];
  choose: (gameIds: string[]) => void;
  close: () => void;
}

/**
 * Adds other games of the team shown to the heat map. One grid is never built from two maps, so only games on this
 * game's map are offered. It opens under the Games row and closes with Done, Escape or a click outside.
 */
export function GamesPicker({ game, teamId, anchor, chosen, choose, close }: GamesPickerProps) {
  const [loadGames, setLoadGames] = useState(() => listGames);
  const [loadLineups, setLoadLineups] = useState(() => getTeamLineups);
  const { data, loading, error } = useApi(loadGames);
  const lineups = useApi(useCallback((signal: AbortSignal) =>
    teamId && game.map ? loadLineups(teamId, game.source, game.map, signal) : Promise.resolve(null),
  [teamId, game.source, game.map, loadLineups]));
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  useFocusTrap(dialog);

  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    // Stay attached to the button as the panel scrolls or reflows, even when the button itself is off screen.
    function place() {
      if (!box) return;
      const edge = 12;
      const { top, right, bottom } = anchor.getBoundingClientRect();
      const above = Math.min(top - 6, window.innerHeight - edge);
      const below = Math.max(edge, bottom + 6);
      const aboveRoom = above - edge;
      const belowRoom = window.innerHeight - edge - below;
      const flip = belowRoom < 275 && aboveRoom > belowRoom;
      box.style.top = flip ? "" : `${below}px`;
      box.style.bottom = flip ? `${window.innerHeight - above}px` : "";
      box.style.right = `${Math.max(edge, Math.min(window.innerWidth - right, window.innerWidth - box.offsetWidth - edge))}px`;
      box.style.maxHeight = `${flip ? aboveRoom : belowRoom}px`;
    }

    place();
    box.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      anchor.focus({ preventScroll: true });
    };
  }, [anchor]);

  // Only games the Library lists with this one: the coach's own and the invented samples are apart there.
  const others = (data?.games ?? []).filter((item) =>
    item.id !== game.id && item.source === game.source && item.teams.some((team) => team.id === teamId));
  const offered = others.filter((item) => sameMap(item.map, game.map));
  const otherMaps = others.filter((item) => !sameMap(item.map, game.map));
  const five = (item: Game) => {
    const names = lineups.data?.[item.id]?.map(name => name.trim().toLowerCase());
    return names?.length === 5 && names.every(Boolean) && new Set(names).size === 5 ? names : undefined;
  };
  const reference = five(game);
  const matches = reference ? offered.filter(item => five(item)?.every(name => reference.includes(name))) : [];
  const selected = new Set(chosen);
  const all = offered.length > 0 && offered.every((item) => selected.has(item.id));
  const teamName = game.teams.find((team) => team.id === teamId)?.name?.trim() || "This team";
  const map = getMapByName(game.map)?.name || game.map?.trim() || "this map";

  return (
    <>
      <div className="heat-games-scrim" onClick={close} aria-hidden="true" />
      <div className="heat-games popup-surface" role="dialog" aria-modal="true" aria-label={`Games in the heat map, ${teamName} on ${map}`} tabIndex={-1}
        ref={dialog} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
        <div className="heat-games-head">
          <b>{teamName} on {map}</b>
          <button type="button" className="button-quiet button-small" disabled={!matches.length}
            title={lineups.loading ? "Loading agents..." : !reference ? "Lineup unavailable"
              : !matches.length ? "No other recorded lineup matches" : undefined}
            aria-pressed={matches.length > 0 && matches.length === selected.size && matches.every(item => selected.has(item.id))}
            onClick={() => choose(matches.map(item => item.id))}>Same five agents</button>
          <button type="button" className="button-quiet button-small" disabled={!offered.length} aria-pressed={all}
            onClick={() => choose(offered.map(item => item.id))}>All on {map}</button>
          <button type="button" className="button-quiet button-small" aria-disabled={!chosen.length} onClick={() => { if (chosen.length) choose([]); }}>Clear</button>
        </div>
        <div className="heat-games-list">
          {lineups.error && (
            <PickerError message={`Could not load the lineups. ${lineups.error.message}`}
              retry={() => {
                dialog.current?.focus({ preventScroll: true });
                setLoadLineups(() => (...args: Parameters<typeof getTeamLineups>) => getTeamLineups(...args));
              }} />
          )}
          {[game, ...offered].map(item => {
            const current = item.id === game.id;
            const lineup = five(item);
            const changes = reference && lineup?.filter(name => !reference.includes(name));
            const ordered = reference && changes
              ? reference.map(name => lineup?.includes(name) ? name : changes.shift()!)
              : lineup;
            const checked = current || selected.has(item.id);
            return (
              <label key={item.id} className="heat-game" data-current={current || undefined}>
                <input type="checkbox" checked={checked} disabled={current}
                  aria-label={current ? "This game, always included" : undefined}
                  onChange={() => choose(checked ? chosen.filter(id => id !== item.id) : [...chosen, item.id])} />
                <GameRow game={item} teamId={teamId} />
                <span className="heat-game-agents">
                  {ordered ? ordered.map(name => (
                    <AgentTile key={name} name={name} changed={!!reference && !reference.includes(name)} />
                  )) : lineups.loading ? "Loading agents..." : "Lineup unavailable"}
                </span>
                <em>{current ? "This game" : reference && lineup
                  ? changeLabel(reference, lineup) : ""}</em>
              </label>
            );
          })}
          {loading && <LoadingPlaceholder label="Loading the games..." variant="rows" />}
          {error && <PickerError message={`Could not load the games. ${error.message}`}
            retry={() => {
              dialog.current?.focus({ preventScroll: true });
              setLoadGames(() => (signal?: AbortSignal) => listGames(signal));
            }} />}
          {data && !offered.length && <p>No other games of {teamName} on {map} in the library.</p>}
          {otherMaps.length > 0 && <>
            <button type="button" className="heat-other-maps" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <span aria-hidden="true">{expanded ? "⌄" : "›"}</span>
              <b>Other maps</b> {otherMaps.length}
            </button>
            {expanded && otherMaps.map(item => (
              <div key={item.id} className="heat-game" aria-disabled="true">
                <span />
                <GameRow game={item} teamId={teamId} />
                <em>{item.map || "Unknown map"}</em>
              </div>
            ))}
          </>}
        </div>
        <div className="heat-games-foot">
          <span><b>{chosen.length + 1}{data && ` of ${offered.length + 1}`}</b> {offered.length || chosen.length ? "games" : "game"} selected</span>
          <button type="button" className="button-main button-small" onClick={close}>Done</button>
        </div>
      </div>
    </>
  );
}

function PickerError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="heat-games-error">
      <p className="form-error" role="alert">{message}</p>
      <button type="button" className="button-quiet button-small heat-retry" onClick={retry}>Try again</button>
    </div>
  );
}

function GameRow({ game, teamId }: { game: Game; teamId: string | undefined }) {
  const opponent = opponentOf(game, teamId);
  const us = game.teams.find(team => team.id === teamId)?.rounds_won;
  const them = opponent?.rounds_won;
  // Equal or missing scores name no winner, so the result is unavailable, as everywhere else in the app.
  const result = us == null || them == null || us === them ? null : us > them ? "Won" : "Lost";
  const name = opponentName(game, teamId);
  return (
    <>
      <span className="heat-game-date">{dayOf(game) ?? "Date unavailable"}</span>
      <span className="heat-game-opponent">
        <TeamLogo name={name} className="heat-game-logo" /><span title={name}>{name}</span>
      </span>
      <span className="heat-game-score">
        <span data-result={result ?? "unknown"} title={result ? undefined : "Result unavailable"}>
          {result ?? <><i aria-hidden="true">?</i><i className="sr-only">Result unavailable</i></>}
        </span>
        <b data-won={result === "Won"}>{us ?? "?"}</b> - <b data-won={result === "Lost"}>{them ?? "?"}</b>
      </span>
    </>
  );
}


function changeLabel(reference: string[], lineup: string[]) {
  const changed = lineup.filter(name => !reference.includes(name)).length;
  return changed ? `${changed} different` : "Same five";
}

function AgentTile({ name, changed }: { name: string; changed: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = agentPortraitUrl(name);
  const label = name[0].toUpperCase() + name.slice(1);
  return (
    <span title={label} data-changed={changed || undefined} role="img" aria-label={label}>
      {src && !failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : label.slice(0, 2)}
    </span>
  );
}
