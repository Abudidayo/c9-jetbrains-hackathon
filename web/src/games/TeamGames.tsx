import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { listEvaluationStatuses, listTeamGames, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";

export type LibraryTeam = components["schemas"]["LibraryTeam"];
type TeamOverview = components["schemas"]["TeamOverview"];
type Order = NonNullable<TeamGameQuery["order"]>;
type Result = NonNullable<TeamGameQuery["result"]>;
export function TeamInitials({ team }: { team: LibraryTeam }) {
  const words = team.name?.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.slice(0, 2).map((word) => Array.from(word)[0]).join("");
  return <span className="my-team-initials" aria-hidden="true">{initials || "?"}</span>;
}

export function TeamEmpty({ children, hosted }: { children: ReactNode; hosted: boolean }) {
  return (
    <div className="my-team-empty">
      <p>{children}</p>
      <Link className="my-team-button" to={hosted ? "/library" : "/library/add"}>
        {hosted ? "Open Library" : "Add a game"}
      </Link>
    </div>
  );
}

export function TeamDisclosure({ label, className, children, active, disabled }: {
  label: string;
  className: string;
  active?: boolean;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [mode, setMode] = useState<"closed" | "open" | "restore-focus">("closed");
  const open = mode === "open";
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (mode === "restore-focus") trigger.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMode("closed");
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close() {
    setMode("restore-focus");
  }

  return (
    <div
      ref={root}
      className={`my-team-disclosure ${className}`}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="my-team-button"
        aria-expanded={open}
        aria-controls={id}
        data-active={active}
        disabled={disabled}
        onClick={() => setMode(open ? "closed" : "open")}
      >
        {className === "my-team-filters" && (
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M3 5.5h6m4 0h4m-14 9h2m4 0h8" />
            <circle cx="11" cy="5.5" r="2" />
            <circle cx="7" cy="14.5" r="2" />
          </svg>
        )}
        {label}
        <svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="m1 1 5 5 5-5" />
        </svg>
      </button>
      <div id={id} hidden={!open} className="my-team-panel">
        {open && children(close)}
      </div>
    </div>
  );
}

const results = [["all", "All"], ["win", "Wins"], ["loss", "Losses"], ["draw", "Draws"]] as const;
const resultTags = { win: "Wins only", loss: "Losses only", draw: "Draws only" } as const;
const orders = [["newest", "Newest first"], ["oldest", "Oldest first"]] as const;

type Opponent = TeamOverview["opponents"][number];

// An opponent recorded without an ID is known only by its recorded name.
function opponentKey(team: Opponent) {
  return team.id ? `id:${team.id}` : `name:${team.name ?? ""}`;
}

// A team with an ID and a team recorded by the same name only find different games, so the
// name-only one says so.
function nameOnly(team: Opponent, opponents: Opponent[]) {
  return !team.id && opponents.some((other) => other.id && other.name === team.name);
}

type OpponentLabel = { name: string; note?: string };

function labelText({ name, note }: OpponentLabel) {
  return note ? `${name} (${note})` : name;
}

// Opponents that would still read the same, such as two teams with no recorded name, are numbered
// in list order, so each choice can be told apart from the others.
function opponentLabels(opponents: Opponent[]) {
  const labels = opponents.map((team): OpponentLabel => ({
    name: team.name || "Unknown team",
    note: nameOnly(team, opponents) ? "name only" : undefined,
  }));
  const texts = labels.map(labelText);
  return new Map(opponents.map((team, index) => {
    const label = labels[index];
    const text = texts[index];
    if (texts.indexOf(text) === texts.lastIndexOf(text)) return [opponentKey(team), label];
    const number = String(texts.slice(0, index + 1).filter((other) => other === text).length);
    return [opponentKey(team), { ...label, note: label.note ? `${label.note}, ${number}` : number }];
  }));
}

export function TeamGames({ overview, source, coachTeamId, hosted }: {
  overview: TeamOverview;
  source: TeamGameQuery["source"];
  coachTeamId: string;
  hosted: boolean;
}) {
  const [opponent, setOpponent] = useState<string>();
  const [map, setMap] = useState<string>();
  const [result, setResult] = useState<Result>("all");
  const [order, setOrder] = useState<Order>("newest");
  const teamId = overview.team.id;
  const filtered = Boolean(opponent || map || result !== "all");
  const custom = filtered || order !== "newest";
  const opponentTeam = overview.opponents.find((team) => opponentKey(team) === opponent);
  const loadGames = useCallback((signal: AbortSignal) => (
    custom
      ? listTeamGames(teamId, {
        source,
        opponent: opponentTeam?.id || undefined,
        opponent_name: opponentTeam && !opponentTeam.id ? (opponentTeam.name ?? undefined) : undefined,
        map_name: map,
        result,
        order,
      }, signal)
      : Promise.resolve(overview.game_list)
  ), [custom, teamId, source, opponentTeam, map, result, order, overview.game_list]);
  const matches = useApi(loadGames);
  const evaluations = useApi(listEvaluationStatuses);
  const games = custom ? matches.data : overview.game_list;
  const labels = opponentLabels(overview.opponents);
  const opponentLabel = opponent && labels.get(opponent);
  const tags = [
    opponentLabel && { label: labelText(opponentLabel), remove: () => setOpponent(undefined) },
    map && { label: map, remove: () => setMap(undefined) },
    result !== "all" && { label: resultTags[result], remove: () => setResult("all") },
    order !== "newest" && { label: "Oldest first", remove: () => setOrder("newest") },
  ];
  // Draws are rare, so the choice only appears for a team that has drawn a game.
  const resultChoices = results.filter(([value]) => value !== "draw" || overview.record.draws || result === "draw");

  function reset() {
    setOpponent(undefined);
    setMap(undefined);
    setResult("all");
    setOrder("newest");
  }

  if (overview.game_list.total_games === 0) {
    return (
      <section className="my-team-games" aria-labelledby="my-team-games">
        <h2 id="my-team-games">Games</h2>
        <TeamEmpty hosted={hosted}>No games for your team yet.</TeamEmpty>
      </section>
    );
  }

  return (
    <section className="my-team-games" aria-labelledby="my-team-games">
      <div className="my-team-games-bar">
        <h2 id="my-team-games">Games</h2>
        {custom && (
          <ul className="my-team-tags" aria-label="Active filters" role="list">
            {tags.map((tag, index) => tag && (
              <li key={index}>
                <button type="button" aria-label={`Remove ${tag.label}`} onClick={tag.remove}>
                  {tag.label} <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="my-team-games-actions">
          <p className="my-team-game-count text-muted" role="status">
            {games && (filtered
              ? `${games.matching_games} of ${games.total_games} games`
              : `${games.total_games} ${games.total_games === 1 ? "game" : "games"}`)}
            {custom && matches.loading && "Loading games…"}
          </p>
          <TeamDisclosure label="Sort and filter" className="my-team-filters" active={custom}>
            {(close) => (
              <>
                <fieldset className="my-team-opponents">
                  <legend className="my-team-label">Opponent</legend>
                  <div className="my-team-opponent-list">
                    <button type="button" aria-pressed={!opponent} onClick={() => setOpponent(undefined)}>
                      <span>All opponents</span><span>{overview.game_list.total_games}<span className="sr-only"> games</span></span>
                    </button>
                    {overview.opponents.map((team) => {
                      const key = opponentKey(team);
                      const label = labels.get(key);
                      return (
                        <button
                          type="button" key={key} aria-pressed={key === opponent}
                          onClick={() => setOpponent(key === opponent ? undefined : key)}
                        >
                          <TeamInitials team={team} />
                          <span>
                            {label?.name}
                            {label?.note && <small className="text-muted"> ({label.note})</small>}
                          </span>
                          <span>{team.games}<span className="sr-only">{team.games === 1 ? " game" : " games"}</span></span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <div className="my-team-filter-options">
                  <fieldset>
                    <legend className="my-team-label">Map</legend>
                    <div className="my-team-map-buttons">
                      <button type="button" aria-pressed={!map} onClick={() => setMap(undefined)}>All maps</button>
                      {overview.maps.map((name) => (
                        <button type="button" key={name} aria-pressed={name === map}
                          onClick={() => setMap(name === map ? undefined : name)}>{name}</button>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="my-team-label">Result</legend>
                    <div className="my-team-segment">
                      {resultChoices.map(([value, label]) => (
                        <button type="button" key={value} aria-pressed={result === value}
                          onClick={() => setResult(value)}>{label}</button>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset>
                    <legend className="my-team-label">Order</legend>
                    <div className="my-team-segment">
                      {orders.map(([value, label]) => (
                        <button type="button" key={value} aria-pressed={order === value}
                          onClick={() => setOrder(value)}>{label}</button>
                      ))}
                    </div>
                  </fieldset>
                </div>
                <div className="my-team-filter-footer">
                  <button type="button" onClick={reset}>Reset filters</button>
                  <button type="button" onClick={close}>Done</button>
                </div>
              </>
            )}
          </TeamDisclosure>
        </div>
      </div>
      {custom && matches.error && <p role="alert">{matches.error.message}</p>}
      {games?.matching_games === 0 && (
        <div className="my-team-empty">
          <p>No games match these filters</p>
          <button type="button" className="my-team-button" onClick={reset}>Reset filters</button>
        </div>
      )}
      {games && games.matching_games > 0 && (
        <ul className="game-grid my-team-game-grid" aria-label="Games" role="list">
          {games.games.map(({ game, outcome }) => (
            <li key={game.id}>
              <GameCard
                game={game}
                outcome={outcome}
                status={evaluations.error || evaluations.loading ? null : (evaluations.data?.[game.id] ?? "Not started")}
                coachTeamId={coachTeamId}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
