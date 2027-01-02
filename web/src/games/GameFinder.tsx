import { useCallback, useMemo, useRef, useState } from "react";
import { listTeamGames } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { mapImageUrl } from "../map";
import { homeTeamIn } from "../teams/cloud9";
import { TeamLogo } from "../teams/TeamLogo";
import { GameCard } from "./GameCard";
import { GameListError, ListEnd } from "./MoreOnScroll";
import { Icon } from "./Icon";
import { GameOrderChoices, TeamDisclosure } from "./TeamGames";
import { useRetryableApi } from "./useRetryableApi";
import { gameCount, labelFor, labelText, teamLabels } from "./teamLabels";
import "./my-team.css";

type Team = components["schemas"]["LibraryTeam"];
type Result = components["schemas"]["TeamGameResult"];
type Choice = "team" | "map" | "year";
type Filters = { event?: string; stage?: string; day?: string; order?: "oldest" | "newest" };
const pageSize = 10;
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** One name per map, however a game wrote it: "ASCENT", "ascent" and " Ascent" are all Ascent. */
function mapName(map: string | null | undefined) {
  const words = map?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  return words.map(word => word[0].toUpperCase() + word.slice(1)).join(" ") || "Unknown map";
}

function describe(result: Result) {
  const date = result.game.started_at ? apiDate(result.game.started_at) : null;
  const dated = date && Number.isFinite(date.getTime());
  return {
    ...result,
    year: dated ? String(date.getUTCFullYear()) : "Unknown year",
    day: dated ? dateFormat.format(date) : "Unknown day",
    map: mapName(result.game.map),
  };
}

function record(games: Result[]) {
  const wins = games.filter(row => row.outcome === "win").length;
  const losses = games.filter(row => row.outcome === "loss").length;
  const scores = games.flatMap(row => row.game.teams.map(team => team.rounds_won));
  return {
    wins: wins + losses ? wins : "?", losses: wins + losses ? losses : "?", unknown: games.length - wins - losses,
    rounds: scores.length === games.length * 2 && scores.every(score => score !== null)
      ? scores.reduce((total, score) => total + score, 0) : null,
  };
}

function options(values: (string | null)[]) {
  return [...new Set(values.filter((value): value is string => !!value))];
}

function Choices({ label, items, selected, pick }: {
  label: string; items: string[]; selected?: string; pick: (value?: string) => void;
}) {
  return <fieldset>
    <legend className="my-team-label">{label}</legend>
    <div className="my-team-chips">
      {items.map(item => <button key={item} type="button" aria-pressed={item === selected}
        onClick={() => pick(item === selected ? undefined : item)}>{item}</button>)}
      {!items.length && <span className="finder-none">Unavailable</span>}
    </div>
  </fieldset>;
}

export function GameFinder({ teams, coachTeamId, statuses, onRetry }: {
  teams: Team[]; coachTeamId: string | null; statuses: Record<string, components["schemas"]["EvaluationStatus"] | null> | null;
  /** Called with a retry of the games, to ask again for what the page itself couldn't load. */
  onRetry?: () => void;
}) {
  const [chosen, setChosen] = useState<string>();
  const home = homeTeamIn(teams, coachTeamId);
  const team = teams.find(t => t.id === chosen) ?? home ?? teams[0];
  const labels = useMemo(() => teamLabels(teams), [teams]);
  const load = useCallback((signal: AbortSignal) => listTeamGames(team.id, { source: "local" }, signal), [team.id]);
  const { data, loading, error, retry } = useRetryableApi(load);
  const [open, setOpen] = useState<Choice | null>(null);
  const triggers = useRef<Partial<Record<Choice, HTMLButtonElement | null>>>({});
  const [map, setMap] = useState<string>();
  const [year, setYear] = useState<string>();
  const [filters, setFilters] = useState<Filters>({});
  const [query, setQuery] = useState("");
  const games = useMemo(() => data?.games.map(describe) ?? [], [data]);
  const years = options(games.map(g => g.year));
  const selectedYear = year ?? years[0];
  const season = games.filter(g => g.year === selectedYear);
  const maps = options(season.map(g => g.map)).sort();
  const selectedMap = map && maps.includes(map) ? map : season[0]?.map;
  const matches = season.filter(g => g.map === selectedMap);
  const { wins, losses, unknown, rounds } = record(matches);
  const tournament = matches.filter(g => !filters.event || g.game.event === filters.event);
  const stage = tournament.filter(g => !filters.stage || g.game.stage === filters.stage);
  const shown = stage.filter(g => !filters.day || g.day === filters.day);
  if (filters.order === "oldest") shown.reverse();
  const tags: [string, Filters][] = [];
  if (filters.event) tags.push([filters.event, { order: filters.order }]);
  if (filters.stage) tags.push([filters.stage, { event: filters.event, order: filters.order }]);
  if (filters.day) tags.push([filters.day, { ...filters, day: undefined }]);
  if (filters.order === "oldest") tags.push(["Oldest first", { ...filters, order: "newest" }]);
  // More cards show as the coach scrolls. Another team, map, year or filter starts again from the first ones.
  const listKey = JSON.stringify([team.id, selectedYear, selectedMap, filters]);
  const [revealed, setRevealed] = useState({ key: listKey, count: pageSize });
  const count = revealed.key === listKey ? revealed.count : pageSize;
  const name = (entry: Team) => labelText(labelFor(labels, entry));
  const matchingTeams = open === "team"
    ? teams.filter((entry) => name(entry).toLowerCase().includes(query.trim().toLowerCase()))
    : [];
  const backdrop = mapImageUrl(selectedMap ?? null, "card");

  function status(id: string) {
    if (!statuses) return null;
    return Object.hasOwn(statuses, id) ? statuses[id] : "Not started";
  }
  function filter(next: Filters) {
    setFilters(next);
  }
  function choose(key: Choice, value: string) {
    setOpen(null);
    setQuery("");
    // Choosing what is chosen already changes nothing, so the filters stay.
    if (value === { team: team.id, year: selectedYear, map: selectedMap }[key]) return;
    if (key === "team") {
      setChosen(value);
      setYear(undefined);
      setMap(undefined);
    } else if (key === "year") setYear(value);
    else setMap(value);
    filter({ order: filters.order });
  }
  function trigger(key: Choice, text: string) {
    return <button type="button" ref={(button) => { triggers.current[key] = button; }}
      aria-expanded={open === key} aria-label={`Choose ${key}, ${text}`}
      onClick={() => { setOpen(key === open ? null : key); setQuery(""); }}>
      {key === "team" && <TeamLogo className="finder-logo" name={team.name} />}{text}
      <Icon name="chevron" size={16} className="finder-chevron" />
    </button>;
  }
  // Teal and red belong to the coach's team, so another team's results show in bone and grey.
  return <section className="finder" data-side={team.id === home?.id ? "coach" : "opponent"} onKeyDown={event => {
    if (!open || event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(null);
    triggers.current[open]?.focus();
  }}>
    <div className="finder-hero">
      {backdrop && <img className="finder-background" src={backdrop} alt="" />}
      <div className="finder-sentence">
        Show me {trigger("team", name(team))} on {trigger("map", selectedMap ?? "Map")} in {trigger("year", selectedYear ?? "Year")}
      </div>
      <div className="finder-options" data-open={open ?? undefined}>
        {open === "team" && <>
          {teams.length > 12 && <input className="field" type="search" aria-label="Search teams" placeholder="Search teams"
            value={query} onChange={event => setQuery(event.target.value)} />}
          {matchingTeams.map(t =>
            <button key={t.id} aria-pressed={team.id === t.id} onClick={() => choose("team", t.id)}>
              <TeamLogo className="finder-logo" name={t.name} />{name(t)}
            </button>)}
          {!matchingTeams.length && <p className="finder-none" role="status">No teams match</p>}
        </>}
        {open === "map" && maps.map(m => <button key={m} aria-pressed={m === selectedMap} onClick={() => choose("map", m)}>
          {mapImageUrl(m, "card") && <img src={mapImageUrl(m, "card")} alt="" />}{m}
        </button>)}
        {open === "year" && years.map(y => <button key={y} aria-pressed={y === selectedYear} onClick={() => choose("year", y)}>{y}</button>)}
        {!open && !!matches.length && <>
          <span><b>{matches.length}</b> {matches.length === 1 ? "game" : "games"}</span>
          <span><b className="finder-win">{wins}</b> won</span>
          <span><b className="finder-loss">{losses}</b> lost</span>
          {!!unknown && <span><b>{unknown}</b> unknown</span>}
          <span><b>{rounds ?? "?"}</b> rounds</span>
        </>}
      </div>
    </div>
    {loading && <p role="status">Loading games…</p>}
    {error && <GameListError message={error.message} onRetry={() => { retry(); onRetry?.(); }} />}
    {data && !games.length && <p role="status">No games for this team.</p>}
    {!!matches.length && <>
      <div className="finder-bar">
        <h2>Games</h2>
        {!!tags.length && <ul className="my-team-tags" aria-label="Active filters">
          {tags.map(([label, next], index) => <li key={index}>
            <button type="button" aria-label={`Remove ${label}`} onClick={() => filter(next)}>
              <span>{label}</span>
              <Icon name="close" size={12} />
            </button>
          </li>)}
        </ul>}
        <span role="status">{shown.length !== matches.length && `${shown.length} of `}{gameCount(matches.length)}</span>
        <TeamDisclosure className="my-team-filters" label="Sort and filter" badge={tags.length} active={!!tags.length}>
          {close => <>
            <div className="my-team-filter-options">
              <Choices label="Tournament" items={options(matches.map(g => g.game.event))} selected={filters.event}
                pick={event => filter({ event, order: filters.order })} />
            </div>
            <div className="my-team-filter-options">
              {filters.event ? <>
                <Choices label="Stage" items={options(tournament.map(g => g.game.stage))} selected={filters.stage}
                  pick={stage => filter({ ...filters, stage, day: undefined })} />
                <Choices label="Day" items={options(stage.map(g => g.day)).reverse()} selected={filters.day}
                  pick={day => filter({ ...filters, day })} />
              </> : <p className="finder-none">Pick a tournament first.</p>}
              <GameOrderChoices selected={filters.order ?? "newest"} onSelect={order => filter({ ...filters, order })} />
            </div>
            <div className="my-team-filter-footer">
              <button type="button" className="button-quiet" onClick={() => filter({})}>Reset</button>
              <button type="button" className="button-main" onClick={close}>Done</button>
            </div>
          </>}
        </TeamDisclosure>
      </div>
      <ul className="game-grid" aria-label="Games in your Library">
        {shown.slice(0, count).map(({ game, outcome }) => <li key={game.id}>
          <GameCard game={game} outcome={outcome} team={team}
            labelOf={entry => labelFor(labels, entry)} status={status(game.id)} />
        </li>)}
      </ul>
      <ListEnd
        shown={Math.min(count, shown.length)} total={shown.length} pageSize={pageSize} state="ready"
        filtered={shown.length !== matches.length} onMore={() => setRevealed({ key: listKey, count: count + pageSize })}
      />
      <h2>{name(team)} by map in {selectedYear}</h2>
      <div className="finder-tiles">
        {maps.map(m => {
          const rows = season.filter(row => row.map === m);
          const result = record(rows);
          const art = mapImageUrl(m, "card");
          return <button key={m} aria-pressed={selectedMap === m} onClick={() => choose("map", m)}>
            <strong>{art && <img src={art} alt="" />}<span>{m}</span></strong>
            <span>{gameCount(rows.length)} <b className="finder-win">{result.wins} won</b>
              <b className="finder-loss">{result.losses} lost</b>{!!result.unknown && ` ${result.unknown} unknown`}</span>
          </button>;
        })}
      </div>
    </>}
  </section>;
}
