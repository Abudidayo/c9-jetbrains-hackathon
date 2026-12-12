import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { listEvaluationStatuses, listTeamGames, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";
import { teamFromKey, teamKey } from "./teamKey";
import { labelText, normalizeLabel, numberedLabels, type TeamLabel } from "./teamLabels";

export type LibraryTeam = components["schemas"]["LibraryTeam"];
type TeamOverview = components["schemas"]["TeamOverview"];
type Opponent = components["schemas"]["OpponentGames"];
type Order = NonNullable<TeamGameQuery["order"]>;
type Result = NonNullable<TeamGameQuery["result"]>;

export function TeamName({ label }: { label: TeamLabel }) {
  return <>{label.name}{label.note && <small className="text-muted"> ({label.note})</small>}</>;
}

export function TeamInitials({ team }: { team: LibraryTeam }) {
  const words = team.name?.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.slice(0, 2).map((word) => Array.from(word)[0]).join("");
  return <span className="my-team-initials" aria-hidden="true">{initials || "?"}</span>;
}

export function TeamEmpty({ children, canAddGames }: { children: ReactNode; canAddGames: boolean }) {
  return (
    <div className="my-team-empty">
      <p>{children}</p>
      <Link className="my-team-button" to={canAddGames ? "/library/add" : "/library"}>
        {canAddGames ? "Add a game" : "Open Library"}
      </Link>
    </div>
  );
}

export function TeamDisclosure({ label, className, children, active, disabled, badge }: {
  label: string;
  className: string;
  active?: boolean;
  disabled?: boolean;
  badge?: number;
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
        aria-label={badge ? `${label}, ${badge} active ${badge === 1 ? "filter" : "filters"}` : undefined}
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
        {Boolean(badge) && <span className="library-filter-badge" aria-hidden="true">{badge}</span>}
        <svg className="my-team-chevron" width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" aria-hidden="true">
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

export function GameOrderChoices({ selected, onSelect }: { selected: Order; onSelect: (order: Order) => void }) {
  return <FilterChoices label="Order" choices={orders} selected={selected} onSelect={onSelect} />;
}

export function FilterChoices<Value extends string>({ label, choices, selected, onSelect }: {
  label: string;
  choices: readonly (readonly [Value, string])[];
  selected: Value;
  onSelect: (value: Value) => void;
}) {
  return (
    <fieldset>
      <legend className="my-team-label">{label}</legend>
      <div className="my-team-segment">
        {choices.map(([value, text]) => (
          <button type="button" key={value} aria-pressed={selected === value}
            onClick={() => onSelect(value)}>{text}</button>
        ))}
      </div>
    </fieldset>
  );
}

// The globe on the "All" row and the tick on the chosen row follow the prototype's Sort and filter panel.
function AllTeamsIcon() {
  return (
    <span className="my-team-all-icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c2.2 2.2 3 4.5 3 7s-.8 4.8-3 7c-2.2-2.2-3-4.5-3-7s.8-4.8 3-7z" />
      </svg>
    </span>
  );
}

function ChosenTick() {
  return (
    <svg className="my-team-tick" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 7.4l3 3 6-6.4" />
    </svg>
  );
}

export function GameFilterPanel({
  teamLabel, allTeamsLabel, teams, selectedTeam, onTeam, totalGames, maps, map, onMap,
  children, reset, close, toggleSelected = false,
  teamLabels = numberedLabels(teams, teamKey, (team) => ({ name: team.name?.trim() || "Unknown team" })),
}: {
  teamLabel: string;
  allTeamsLabel: string;
  teams: Opponent[];
  teamLabels?: ReadonlyMap<string, TeamLabel>;
  selectedTeam?: string;
  onTeam: (team: string | undefined) => void;
  totalGames: number;
  maps: string[];
  map?: string;
  onMap: (map: string | undefined) => void;
  children: ReactNode;
  reset: () => void;
  close: () => void;
  toggleSelected?: boolean;
}) {
  return (
    <>
      <fieldset className="my-team-opponents">
        <legend className="my-team-label">{teamLabel}</legend>
        <div className="my-team-opponent-list">
          <button type="button" aria-pressed={!selectedTeam} onClick={() => onTeam(undefined)}>
            <AllTeamsIcon />
            <span>{allTeamsLabel}</span>
            <span className="my-team-option-count">{totalGames}<span className="sr-only"> games</span></span>
            {!selectedTeam && <ChosenTick />}
          </button>
          {teams.map((team) => {
            const key = teamKey(team);
            const label = teamLabels.get(key) ?? { name: team.name?.trim() || "Unknown team" };
            return (
              <button
                type="button" key={key} aria-pressed={key === selectedTeam}
                onClick={() => onTeam(toggleSelected && key === selectedTeam ? undefined : key)}
              >
                <TeamInitials team={team} />
                <span><TeamName label={label} /></span>
                <span className="my-team-option-count">
                  {team.games}<span className="sr-only">{team.games === 1 ? " game" : " games"}</span>
                </span>
                {key === selectedTeam && <ChosenTick />}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="my-team-filter-options">
        <fieldset>
          <legend className="my-team-label">Map</legend>
          <div className="my-team-map-buttons">
            <button type="button" aria-pressed={!map} onClick={() => onMap(undefined)}>All maps</button>
            {maps.map((name) => (
              <button type="button" key={name} aria-pressed={name === map}
                onClick={() => onMap(toggleSelected && name === map ? undefined : name)}>{name}</button>
            ))}
          </div>
        </fieldset>
        {children}
      </div>
      <div className="my-team-filter-footer">
        <button type="button" onClick={reset}>Reset filters</button>
        <button type="button" onClick={close}>Done</button>
      </div>
    </>
  );
}

// A team with an ID and a team recorded by the same name only find different games, so the
// name-only one says so.
function nameOnly(team: Opponent, opponents: Opponent[]) {
  if (team.id || !team.name) return false;
  const name = normalizeLabel(team.name);
  return name !== "" && opponents.some((other) => other.id && normalizeLabel(other.name ?? "") === name);
}

function opponentLabels(opponents: Opponent[]) {
  return numberedLabels(opponents, teamKey, (team) => ({
    name: team.name?.trim() || "Unknown opponent",
    note: nameOnly(team, opponents) ? "name only" : undefined,
  }));
}

export function TeamGames({ overview, source, coachTeamId, canAddGames }: {
  overview: TeamOverview;
  source: TeamGameQuery["source"];
  coachTeamId: string;
  canAddGames: boolean;
}) {
  const [opponent, setOpponent] = useState<string>();
  const [map, setMap] = useState<string>();
  const [result, setResult] = useState<Result>("all");
  const [order, setOrder] = useState<Order>("newest");
  const teamId = overview.team.id;
  const filtered = Boolean(opponent || map || result !== "all");
  const custom = filtered || order !== "newest";
  const loadGames = useCallback((signal: AbortSignal) => {
    const chosen = teamFromKey(opponent);
    return custom
      ? listTeamGames(teamId, {
        source, opponent: chosen.id, opponent_name: chosen.name, map_name: map, result, order,
      }, signal)
      : Promise.resolve(overview.game_list);
  }, [custom, teamId, source, opponent, map, result, order, overview.game_list]);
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
        <TeamEmpty canAddGames={canAddGames}>No games for your team yet.</TeamEmpty>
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
              <GameFilterPanel
                teamLabel="Opponent"
                allTeamsLabel="All opponents"
                teams={overview.opponents}
                teamLabels={labels}
                selectedTeam={opponent}
                onTeam={setOpponent}
                totalGames={overview.game_list.total_games}
                maps={overview.maps}
                map={map}
                onMap={setMap}
                reset={reset}
                close={close}
                toggleSelected
              >
                <FilterChoices label="Result" choices={resultChoices} selected={result} onSelect={setResult} />
                <GameOrderChoices selected={order} onSelect={setOrder} />
              </GameFilterPanel>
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
