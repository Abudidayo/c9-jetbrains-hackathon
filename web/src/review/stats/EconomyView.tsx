import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type Ref } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { abilityInfo, abilityKeyOrder } from "../../map/abilities";
import { agentDisplayName } from "../../map/catalog";
import { agentPortraitUrl } from "../../map/mapImages";
import { playerName } from "../../map/playerDisplay";
import { AbilityIcon } from "../utility/AbilityIcon";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import { TeamName } from "../TeamName";
import type { TeamColours } from "../useCoachTeam";
import {
  buyBands, chartName, chartTop, economyTeams, formatValue, kindNames, roundAxis, runs, sideName, type TeamBuy, type Teams,
} from "./economy";
import type { StatsViewProps } from "./useStatsState";
import "./economy.css";

type Team = components["schemas"]["Team"];
type Economy = components["schemas"]["Economy"];
type Colour = "coach" | "opponent";

export interface Entry {
  team: Team;
  colour: Colour;
  buy?: TeamBuy;
}

/** `recorded`: the round has an entry. `valued`: at least one of those entries has a value to draw. */
type Round = { number: number; entries: Entry[]; recorded: boolean; valued: boolean; pistol: boolean };

function describe(entry: Entry) {
  const { buy } = entry;
  if (!buy) return "not recorded";
  const kind = buy.kind ? kindNames[buy.kind].toLowerCase() : null;
  if (buy.loadout_value === null) return kind ? `${kind}, value not recorded` : "not recorded";
  return kind ? `${formatValue(buy.loadout_value)}, ${kind}` : formatValue(buy.loadout_value);
}

function teamName(team: Team) {
  return team.name?.trim() || "Team unknown";
}

/** A level's range in words, from the rule the service sent. */
function bandRange(band: ReturnType<typeof buyBands>[number], rule: Economy["rule"]) {
  if (band.id === "full") return `${band.name}: ${formatValue(rule.full_buy_from)} or more`;
  if (band.id === "half") return `${band.name}: from ${formatValue(rule.half_buy_from)}, under ${formatValue(rule.full_buy_from)}`;
  return `${band.name}: under ${formatValue(rule.half_buy_from)}`;
}

/** The team's line and point as drawn on the chart. The shape says which team when colour is not enough. */
function KeySample({ colour }: { colour: Colour }) {
  return (
    <svg className="economy-key-sample" data-team={colour} data-shape={colour === "coach" ? "circle" : "diamond"}
      width="22" height="10" viewBox="0 0 22 10" aria-hidden="true">
      <line x1="0" x2="22" y1="5" y2="5" />
      {colour === "coach"
        ? <circle cx="11" cy="5" r="3.5" />
        : <rect x="8" y="2" width="6" height="6" transform="rotate(45 11 5)" />}
    </svg>
  );
}

/**
 * The key under the chart, as on the prototype: each team's line, and the round chosen. What the height and a hollow
 * point mean is on the Buy levels card. The dashed outline is explained only when the chart has one.
 */
function Key({ teams, selectedRound, missing }: { teams: Omit<Entry, "buy">[]; selectedRound?: number; missing: boolean }) {
  return (
    <ul className="economy-legend" aria-label="Team colours">
      {teams.map(({ team, colour }) => (
        <li key={team.id}>
          <KeySample colour={colour} />
          {teamName(team)}
          <span className="sr-only"> - {colour === "coach" ? "round" : "diamond"} points</span>
        </li>
      ))}
      {missing && (
        <li className="economy-legend-note">
          <span className="economy-key-missing" aria-hidden="true" />Dashed outline: this team's value was not recorded.
        </li>
      )}
      {selectedRound !== undefined && <li className="economy-legend-round">Round {selectedRound}</li>}
    </ul>
  );
}

/** A click leaves the button focused. Only a key press should keep the card open after the pointer leaves. */
function keyboardFocus(element: HTMLElement) {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** The hover card. It lives outside the scrolling part of the chart, so a narrow chart never cuts it off. */
function Tip({ round, ref }: { round: Round; ref: Ref<HTMLSpanElement> }) {
  return (
    <span className="economy-tip" ref={ref} aria-hidden="true">
      <b>Round {round.number}</b>
      {round.recorded ? round.entries.map((entry) => (
        <span key={entry.team.id} className="economy-tip-row" data-team={entry.colour}>
          <i />
          <span>{teamName(entry.team)}</span>
          <em>{describe(entry)}</em>
        </span>
      )) : <span className="economy-tip-row"><em>Not recorded</em></span>}
    </span>
  );
}

/** Brings a column into the chart's own scroll area, sideways only. The page never moves. */
function revealColumn(scroll: HTMLElement, column: HTMLElement) {
  const view = scroll.getBoundingClientRect();
  const box = column.getBoundingClientRect();
  if (box.left < view.left) scroll.scrollLeft += box.left - view.left;
  else if (box.right > view.right) scroll.scrollLeft += box.right - view.right;
}

function Chart({ economy, rounds, top, selectedRound, selectRound, known }: {
  economy: Economy;
  rounds: Round[];
  top: number;
  selectedRound?: number;
  selectRound: (roundNumber: number) => void;
  /** Rounds the round bar can show. A round nobody recorded and the bar does not list cannot be chosen. */
  known: ReadonlySet<number>;
}) {
  const { rule } = economy;
  const share = (value: number) => value / top;
  const y = (value: number) => 100 - share(value) * 100;
  const x = (index: number) => ((index + 0.5) / rounds.length) * 100;
  const bands = buyBands(rule, top);
  const teams = rounds[0]?.entries ?? [];
  // The line before a second half starts, one pistol round after the first.
  const scroll = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  // The round whose card is open, and where its column's middle is, measured from the left of the chart.
  const [tip, setTip] = useState<{ round: number; at: number } | null>(null);
  const halves = rounds.flatMap(({ number }, index) => index > 0 && rule.pistol_rounds.includes(number) ? [index] : []);

  // The round bar can choose a round the chart has scrolled away from. Follow it, only when that column is not fully in view.
  useEffect(() => {
    const column = selectedRound === undefined ? null : scroll.current?.querySelector<HTMLElement>(`[data-round="${selectedRound}"]`);
    if (scroll.current && column) revealColumn(scroll.current, column);
  }, [selectedRound]);

  // The card is centred on its column, then pulled back inside the chart's own box. The chart's box is the limit,
  // not the scrolling part, which can be narrower than the card.
  useLayoutEffect(() => {
    if (!tip || !card.current || !area.current) return;
    const room = area.current.clientWidth - card.current.offsetWidth;
    card.current.style.left = `${Math.min(Math.max(tip.at - card.current.offsetWidth / 2, 0), Math.max(room, 0))}px`;
  }, [tip]);

  function showTip(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) {
    const column = event.currentTarget;
    if (event.type === "focus" && !keyboardFocus(column)) return;
    const chart = area.current?.getBoundingClientRect();
    if (!chart) return;
    const box = column.getBoundingClientRect();
    setTip({ round: Number(column.dataset.round), at: box.left + box.width / 2 - chart.left });
  }
  const hideTip = (event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const number = Number(event.currentTarget.dataset.round);
    setTip((open) => open?.round === number ? null : open);
  };
  const tipRound = tip && rounds.find((round) => round.number === tip.round);

  return (
    <div className="economy-chart" ref={area} style={{ "--rounds": rounds.length } as CSSProperties}>
      {/* The levels are named as on the prototype, without a scale. Each name gives its range on hover, and the Buy
          levels card after the heading gives them all. */}
      <div className="economy-axis" aria-hidden="true">
        {bands.map((band) => (
          <span key={band.id} className="economy-band-name" data-band={band.id} title={bandRange(band, rule)}
            style={{ "--at": share((band.from + band.to) / 2) } as CSSProperties}>
            {band.name}
          </span>
        ))}
      </div>

      <div className="economy-scroll" ref={scroll} onScroll={() => setTip(null)}>
        <div className="economy-plot">
          <svg className="economy-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {bands.map((band) => (
              <rect key={band.id} className="economy-band" data-band={band.id}
                x={0} width={100} y={y(band.to)} height={y(band.from) - y(band.to)} />
            ))}
            {[rule.half_buy_from, rule.full_buy_from].map((value) => (
              <line key={value} className="economy-threshold" x1={0} x2={100} y1={y(value)} y2={y(value)} />
            ))}
            {halves.map((index) => (
              <line key={index} className="economy-half" x1={(index / rounds.length) * 100} x2={(index / rounds.length) * 100} y1={0} y2={100} />
            ))}
            {teams.map(({ team, colour }) => runs(
              rounds.map((round, index) => ({ index, buy: round.entries.find((entry) => entry.team.id === team.id)?.buy })),
              (point) => point.buy?.loadout_value != null,
            ).filter((run) => run.length > 1).map((run) => (
              <polyline key={`${team.id}-${run[0].index}`} className="economy-line" data-team={colour}
                points={run.map((point) => `${x(point.index)},${y(point.buy!.loadout_value!)}`).join(" ")} />
            )))}
          </svg>

          <div className="economy-columns" role="group" aria-label="Choose a round on the chart">
            {rounds.map(({ number, entries, recorded, valued, pistol }) => {
              const label = recorded
                ? `Round ${number}. ${entries.map((entry) => `${teamName(entry.team)}: ${describe(entry)}`).join(". ")}.`
                : `Round ${number}. Not recorded.`;
              const body = (
                <>
                  <span className="economy-round-plot">
                    {/* A hollow point marks a pistol round. With no point to draw, the column says it in words. */}
                    {pistol && !valued && <span className="economy-pistol">Pistol</span>}
                    {!valued && <span className="economy-gap">Not recorded</span>}
                    {entries.map((entry) => entry.buy?.loadout_value != null ? (
                      <span key={entry.team.id} className="economy-point" data-team={entry.colour}
                        data-pistol={entry.buy.kind === "pistol" || undefined}
                        style={{ "--at": share(entry.buy.loadout_value) } as CSSProperties} />
                    ) : valued && (
                      // The other team has a point here, so this team's missing value is marked at the foot of the column.
                      <span key={entry.team.id} className="economy-missing" data-team={entry.colour} />
                    ))}
                  </span>
                  <span className="economy-round-number">{number}</span>
                </>
              );
              // The round bar owns the rounds. A round it does not list and nobody recorded has nothing to choose.
              return recorded || known.has(number) ? (
                <button key={number} type="button" className="economy-round" aria-label={label}
                  aria-pressed={number === selectedRound} data-round={number} data-gap={valued ? undefined : true}
                  onPointerEnter={showTip} onPointerLeave={hideTip} onFocus={showTip} onBlur={hideTip} onClick={() => selectRound(number)}>
                  {body}
                </button>
              ) : (
                <span key={number} role="img" className="economy-round" aria-label={label}
                  data-round={number} data-gap data-inert onPointerEnter={showTip} onPointerLeave={hideTip}>
                  {body}
                </span>
              );
            })}
          </div>
        </div>
      </div>
      {tipRound && <Tip round={tipRound} ref={card} />}
    </div>
  );
}

type PlayerLoadout = components["schemas"]["PlayerLoadout"];

function LoadoutRow({ player, teamId, round }: { player: PlayerLoadout; teamId: string; round: number }) {
  const name = playerName(player.name);
  const part = { part: "economy_player" as const, teamId, playerId: player.player_id, round, name };
  const portrait = agentPortraitUrl(player.agent);
  const abilities = player.abilities?.map(({ id, charges }) => ({ info: abilityInfo(player.agent, id), charges }))
    .sort((a, b) => abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  const number = (field: "armor" | "credits" | "loadout_value") => player[field] === null
    ? <span aria-label="Not recorded" title={player.missing[field]}>-</span>
    : formatValue(player[field]);
  return (
    <tr {...snapshotPart(part, `Economy: ${name}'s loadout, round ${round}`)}>
      <th scope="row">
        <div className="economy-player">
          {portrait && <img src={portrait} alt="" />}
          <div>{name}<small>{agentDisplayName(player.agent) || "Agent unknown"}</small></div>
        </div>
      </th>
      <td>
        {player.guns?.join(" + ") ?? <span title={player.missing.guns}>Gun unknown</span>}
        <div className="economy-charges">
          {abilities?.length ? abilities.map(({ info, charges }, index) => {
            const label = `${info.name}: ${charges ?? "charges unknown"}`;
            return (
              <span key={index} title={label} role="img" aria-label={label}>
                <AbilityIcon info={info} letters />{charges ?? "?"}
              </span>
            );
          }) : <span title={player.missing.abilities}>No ability data</span>}
        </div>
      </td>
      <td>{number("armor")}</td>
      <td>{number("loadout_value")}</td>
      <td>{number("credits")}</td>
    </tr>
  );
}

/** A team's players' loadouts in a round. A snapshot of one player's row shows the same table with that row only. */
export function Loadouts({ team, round, players }: { team: Team; round: number; players: PlayerLoadout[] }) {
  return (
    <table className="economy-loadouts" aria-label={`${teamName(team)} loadouts at barrier drop, round ${round}`}>
      <thead>
        <tr><th>Player</th><th>Guns &amp; abilities</th><th>Armor</th><th>Value</th><th>Left</th></tr>
      </thead>
      <tbody>{players.map(player => <LoadoutRow key={player.player_id} player={player} teamId={team.id} round={round} />)}</tbody>
    </table>
  );
}

/** A saved snapshot uses the same team column. */
export function TeamBlock({ entry, colours, round }: { entry: Entry; colours: TeamColours; round: number }) {
  const { team, buy } = entry;
  const side = sideName(buy?.side ?? null);
  const name = teamName(team);
  const part = { part: "economy_team" as const, teamId: team.id, round, name };
  return (
    <section className="economy-team" data-team={entry.colour} aria-label={`${name} loadouts, round ${round}`}
      {...snapshotPart(part, `Economy: ${name} loadouts, round ${round}`)}>
      <div className="economy-team-head">
        <h4 className="economy-team-title">
          <TeamName team={team} colours={colours} /> <span>loadouts</span>
        </h4>
        <PartCamera target={part} label={`Economy: ${name} loadouts, round ${round}`} className="economy-team-camera" />
      </div>
      {buy ? (
        <dl className="economy-facts">
          <dt>Side</dt>
          <dd title={buy.side === null ? "The side was not recorded for this round." : undefined}>{side ?? "Not recorded"}</dd>
          <dt>Kind of round</dt>
          <dd title={buy.kind === null ? buy.missing.kind : undefined}>
            {buy.kind ? kindNames[buy.kind] : "Not named"}
            {buy.kind === null && <small>{buy.missing.kind ?? "The kind could not be named."}</small>}
          </dd>
          <dt>Loadout</dt>
          <dd title={buy.loadout_value === null ? buy.missing.loadout_value : undefined}>
            {buy.loadout_value === null ? "Not recorded" : formatValue(buy.loadout_value)}
            {buy.loadout_value === null && <small>{buy.missing.loadout_value ?? "No value was recorded."}</small>}
          </dd>
          <dt>Credits left</dt>
          <dd title={buy.credits === null ? buy.missing.credits : undefined}>
            {buy.credits === null ? "Not recorded" : formatValue(buy.credits)}
            {buy.credits === null && <small>{buy.missing.credits ?? "No credit total was recorded."}</small>}
          </dd>
        </dl>
      ) : <p>Nothing was recorded for this team in round {round}.</p>}
      {buy && (buy.players?.length
        ? <Loadouts team={team} round={round} players={buy.players} />
        : <p className="economy-players">Player loadouts not recorded.</p>)}
    </section>
  );
}

/** One column for every round from 1 up, so a round nobody recorded stays an empty column and never closes the gap. */
function economyRounds(buys: TeamBuy[], teams: Teams, known: ReadonlySet<number>): Round[] {
  return roundAxis(buys.map((buy) => buy.round_number), [...known]).map((number) => {
    const entries = teams.map((entry): Entry => ({
      ...entry,
      buy: buys.find((buy) => buy.round_number === number && buy.team_id === entry.team.id),
    }));
    return {
      number,
      entries,
      recorded: entries.some((entry) => entry.buy),
      valued: entries.some((entry) => entry.buy?.loadout_value != null),
      pistol: entries.some((entry) => entry.buy?.kind === "pistol"),
    };
  });
}

/**
 * The chart of every round's loadouts and its key, with the chosen round marked. A snapshot of the chart is drawn by
 * the same code. `buys` must hold at least one round.
 */
export function EconomyChart({ economy, buys, teams, known, selectedRound, selectRound }: {
  economy: Economy; buys: TeamBuy[]; teams: Teams; known: ReadonlySet<number>; selectedRound: number | undefined;
  selectRound: (roundNumber: number) => void;
}) {
  const rounds = economyRounds(buys, teams, known);
  const top = chartTop(buys.map((buy) => buy.loadout_value));
  const selected = rounds.find((round) => round.number === selectedRound);
  // A team with no value in a round the other team has one is drawn as a dashed outline.
  const missing = rounds.some((round) => round.valued && round.entries.some((entry) => entry.buy?.loadout_value == null));
  return (
    <>
      <Chart economy={economy} rounds={rounds} top={top} selectedRound={selectedRound} selectRound={selectRound}
        known={known} />
      <Key teams={teams} selectedRound={selected ? selectedRound : undefined} missing={missing} />
    </>
  );
}

function EconomyBody({ economy, rounds: gameRounds, coachTeam, opponentTeam, selectedRound, selectRound }:
  StatsViewProps & { economy: Economy }) {
  const { buys } = economy;
  if (!buys) return <p>{economy.missing.buys ?? "No round records were available for this game."}</p>;
  if (!buys.length) return <p>No rounds were recorded for this game.</p>;

  const teams = economyTeams(coachTeam, opponentTeam);
  if (!teams.length) return <p>The teams of this game were not recorded.</p>;

  const colours: TeamColours = new Map(teams.map(({ team, colour }) => [team.id, colour]));
  const known = new Set(gameRounds?.map((round) => round.number));
  const selected = selectedRound === undefined ? undefined : economyRounds(buys, teams, known)
    .find((round) => round.number === selectedRound);
  const chart = { part: "economy_chart" as const, name: chartName(teams) };

  return (
    <>
      <div className="economy-chart-part" {...snapshotPart(chart, "Economy: the whole chart")}>
        <EconomyChart economy={economy} buys={buys} teams={teams} known={known} selectedRound={selectedRound}
          selectRound={selectRound} />
      </div>
      {selectedRound === undefined ? (
        <p className="economy-hint">Choose a round on the chart to see each team’s loadout.</p>
      ) : selected?.recorded ? (
        <>
          <h4 className="economy-round-title sr-only">Round {selectedRound}</h4>
          <div className="economy-teams">
            {selected.entries.map((entry) => (
              <TeamBlock key={entry.team.id} entry={entry} colours={colours} round={selectedRound} />
            ))}
          </div>
        </>
      ) : (
        <>
          <h4 className="economy-round-title sr-only">Round {selectedRound}</h4>
          <p className="economy-hint">Nothing was recorded for round {selectedRound}.</p>
        </>
      )}
    </>
  );
}

export function EconomyView(props: StatsViewProps) {
  const { loading, error, data } = props.state.economy;
  if (error) return <p role="alert">Could not load the economy. {error.message}</p>;
  if (loading) return <LoadingPlaceholder label="Loading economy..." variant="rows" />;
  return (
    <div className="economy-view">
      <p className="economy-sub">Loadouts at barrier drop include saved and gifted gear.<span className="sr-only"> Counted over: {data.counted_over}.</span></p>
      <EconomyBody {...props} economy={data} />
    </div>
  );
}
