import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type Ref } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { abilityInfo, abilityKeyOrder } from "../../map/abilities";
import { agentDisplayName } from "../../map/catalog";
import { agentPortraitUrl, gunPictureUrl } from "../../map/mapImages";
import { playerName } from "../../map/playerDisplay";
import { AbilityIcon } from "../utility/AbilityIcon";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import { TeamName } from "../TeamName";
import type { TeamColours } from "../useCoachTeam";
import {
  buyBands, chartName, chartTop, economyTeams, formatValue, kindNames, roundAxis, runs, sideName, type TeamBuy, type Teams,
} from "./economy";
import { BuyLevelNames } from "./BuyLevels";
import { gunPrice, gunPriceText } from "./guns";
import type { StatsViewProps } from "./useStatsState";
import "./economy.css";

type Team = components["schemas"]["Team"];
type Economy = components["schemas"]["Economy"];
type Colour = "coach" | "opponent";
/** The game's rounds as the round bar has them: which rounds there are. */
type GameRounds = readonly components["schemas"]["Round"][] | null | undefined;

export interface Entry {
  team: Team;
  colour: Colour;
  buy?: TeamBuy;
}

/**
 * `recorded`: the round has an entry. `valued`: at least one of those entries has a value to draw. The chart says
 * nothing about who won a round (D-032).
 */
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

/**
 * The key under the chart, as on the prototype: each team's line, and the round chosen. What the height means is on
 * the Buy levels card. The dashed outline is explained only when the chart has one.
 */
function Key({ teams, selectedRound, missing }: { teams: Omit<Entry, "buy">[]; selectedRound?: number; missing: boolean }) {
  return (
    <ul className="economy-legend" aria-label="Team colours">
      {teams.map(({ team, colour }) => (
        <li key={team.id}>
          <i className="economy-key-sample" data-team={colour} aria-hidden="true" />
          {teamName(team)}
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
  // Half the width of a lone value's stroke: a third of its column.
  const lone = (1 / 3 / rounds.length) * 100;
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
      {/* The levels are named as on the prototype, without a scale. Pointing at a name opens the Buy levels card with
          that level standing out. */}
      <BuyLevelNames rule={rule} top={top} />

      <div className="economy-scroll" data-scrolls-sideways ref={scroll} onScroll={() => setTip(null)}>
        <div className="economy-plot">
          <svg className="economy-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {bands.map((band) => (
              <rect key={band.id} className="economy-band" data-band={band.id}
                x={0} width={100} y={y(band.to)} height={y(band.from) - y(band.to)} />
            ))}
            {halves.map((index) => (
              <line key={index} className="economy-half" x1={(index / rounds.length) * 100} x2={(index / rounds.length) * 100} y1={0} y2={100} />
            ))}
            {teams.map(({ team, colour }) => runs(
              rounds.map((round, index) => ({ index, buy: round.entries.find((entry) => entry.team.id === team.id)?.buy })),
              (point) => point.buy?.loadout_value != null,
            ).map((run) => (
              // A value with no recorded neighbour is a short level stroke across its column, so it still shows
              // without a point on the line.
              <polyline key={`${team.id}-${run[0].index}`} className="economy-line" data-team={colour}
                points={(run.length > 1 ? run.map((point) => ({ at: x(point.index), point }))
                  : [{ at: x(run[0].index) - lone, point: run[0] }, { at: x(run[0].index) + lone, point: run[0] }])
                  .map(({ at, point }) => `${at},${y(point.buy!.loadout_value!)}`).join(" ")} />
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
                    {/* With no line to draw, the column says it in words. */}
                    {pistol && !valued && <span className="economy-pistol">Pistol</span>}
                    {!valued && <span className="economy-gap">Not recorded</span>}
                    {valued && entries.map((entry) => entry.buy?.loadout_value == null ? (
                      // The other team's line runs here, so this team's missing value is marked at the foot of the column.
                      <span key={entry.team.id} className="economy-missing" data-team={entry.colour} />
                    ) : (
                      // Each recorded value is a point on its team's line, as on the board.
                      <span key={entry.team.id} className="economy-point" data-team={entry.colour}
                        style={{ "--at": share(entry.buy.loadout_value) } as CSSProperties} />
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

/** A number of a loadout, or a dash that says it was not recorded, with the reason on hover. Never a 0 for a gap. */
function Amount({ value, missing }: { value: number | null; missing: string | undefined }) {
  return value === null
    ? <span aria-label="Not recorded" title={missing ?? "Not recorded"}>-</span>
    : <>{formatValue(value)}</>;
}

/** The board's armor mark: a small shield before the number, so the column reads without a heading. */
function ShieldIcon() {
  return (
    <svg className="economy-shield" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 2.6l6 2.3v4.6c0 3.7-2.5 6.6-6 7.9-3.5-1.3-6-4.2-6-7.9V4.9z" />
    </svg>
  );
}

/**
 * The armor a player had at barrier drop: the shield, then the points. None is said only when the data recorded 0
 * points. Missing armor is labelled unknown with the reason on hover.
 */
function Armor({ armor, missing }: { armor: number | null; missing: string | undefined }) {
  if (armor === null) {
    return (
      <span className="economy-armor" data-none data-unknown title={missing ?? "Armor not recorded"}>
        <ShieldIcon />
        <span><span className="sr-only">Armor </span>unknown</span>
      </span>
    );
  }
  return (
    <span className="economy-armor" data-none={armor ? undefined : true}
      title={armor ? `Armor at barrier drop: ${armor}` : "No armor at barrier drop"}>
      <ShieldIcon />
      {armor ? formatValue(armor) : "none"}
    </span>
  );
}

/**
 * A player's gun the data doesn't give, with the reason on hover. Every player holds at least a Classic, so a gun is
 * never said as none: an inventory listed without one leaves it unknown.
 */
function GunUnknown({ reason }: { reason: string | undefined }) {
  return <span className="economy-unknown" title={reason ?? "No gun was recorded"}>unknown</span>;
}

/** A field the data leaves out, with the reason on hover. */
function NotRecorded({ reason }: { reason: string | undefined }) {
  return <span className="economy-unknown" title={reason ?? "Not recorded"}>not recorded</span>;
}

/** A field the data recorded as empty: the player had none. */
function NoneRecorded({ what }: { what: string }) {
  return <span className="economy-unknown" title={what}>none</span>;
}

/**
 * A gun as the board shows it: its picture, then its price in muted type ("Free", "500"). The name is the picture's
 * text for screen readers and the hover, and is written out when the picture is not installed. The price comes from a
 * fixed game table, never from the match data, and a gun the table does not list shows none.
 */
function Gun({ name }: { name: string }) {
  const picture = gunPictureUrl(name);
  const price = gunPrice(name);
  return (
    <span className="economy-gun" title={price === undefined ? name : `${name}, ${price ? `${formatValue(price)} credits` : "free"}`}>
      {picture ? <img src={picture} alt={name} /> : <span className="economy-gun-name">{name}</span>}
      {price !== undefined && <em>{gunPriceText(price)}</em>}
    </span>
  );
}

/** What a player's value is, said on hover, as the board has no heading row over it. */
const valueWords = "Value: what the player took into the round at barrier drop, saved and gifted gear included, and the credits left after the buy phase";

/**
 * The player's ultimate at barrier drop, in the words Abudi asked for (D-057): "Ult ready", or the points held out of
 * the points it needs, "Ult 5/7". The feed has no field for the points needed; the service reads them from the same
 * game, and when it couldn't, only the points held are shown, with the reason on hover. Unknown points are a dash,
 * never a 0.
 */
function Ultimate({ player }: { player: PlayerLoadout }) {
  const { ultimate_points: points, ultimate_points_needed: needed, ultimate_ready: ready, missing } = player;
  if (ready) return <span className="economy-ult" data-ready title="Ultimate ready at barrier drop">Ult ready</span>;
  if (points === null) {
    return (
      <span className="economy-ult" title={missing.ultimate_points ?? "Ultimate points not recorded"}>
        Ult <span aria-label="not recorded">-</span>
      </span>
    );
  }
  if (needed === null) {
    return (
      <span className="economy-ult" title={`${points} ultimate ${points === 1 ? "point" : "points"}. ${missing.ultimate_points_needed ?? "The points needed are unknown."}`}>
        Ult {points}
      </span>
    );
  }
  return <span className="economy-ult" title={`Ultimate: ${points} of ${needed} points`}>Ult {points}/{needed}</span>;
}

function LoadoutRow({ player, teamId, round, summary }: { player: PlayerLoadout; teamId: string; round: number; summary: boolean }) {
  const name = playerName(player.name);
  const part = { part: "economy_player" as const, teamId, playerId: player.player_id, round, name };
  const portrait = agentPortraitUrl(player.agent);
  // The ultimate has its own words after the other abilities, so its charge isn't shown twice.
  const abilities = player.abilities?.map(({ id, charges }) => ({ info: abilityInfo(player.agent, id), charges }))
    .filter(({ info }) => info.slot !== "Ultimate")
    .sort((a, b) => abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  return (
    <tr {...(summary ? {} : snapshotPart(part, `Economy: ${name}'s loadout, round ${round}`))}>
      <th scope="row">
        <div className="economy-player">
          {portrait ? <img src={portrait} alt="" /> : <i aria-hidden="true" />}
          <div>{name}<small>{agentDisplayName(player.agent) || "Agent unknown"}</small></div>
        </div>
      </th>
      <td className="economy-guns">
        {/* The main gun as the board shows it, with the sidearm under it, smaller. */}
        {player.guns?.length ? (
          <>
            <Gun name={player.guns[0]} />
            {player.guns.length > 1 && (
              <span className="economy-sidearms">{player.guns.slice(1).map((gun) => <Gun key={gun} name={gun} />)}</span>
            )}
          </>
        ) : <GunUnknown reason={player.missing.guns} />}
      </td>
      <td><Armor armor={player.armor} missing={player.missing.armor} /></td>
      <td>
        <div className="economy-charges">
          {abilities?.length ? abilities.map(({ info, charges }, index) => {
            const label = `${info.name}: ${charges ?? "charges unknown"}`;
            return (
              <span key={index} title={label} role="img" aria-label={label}>
                <AbilityIcon info={info} letters />{charges ?? "?"}
              </span>
            );
          }) : abilities ? <NoneRecorded what="No ability was recorded" />
            : <NotRecorded reason={player.missing.abilities} />}
          <Ultimate player={player} />
        </div>
      </td>
      {/* The value, with what the player had left after the buy phase under it, so a row keeps the board's five
          columns and every ability has room. With no heading row on screen, the hover says what the number is. */}
      {!summary && <td className="economy-value" title={valueWords}>
        <Amount value={player.loadout_value} missing={player.missing.loadout_value} />
        <small title="Credits left after the buy phase"><Amount value={player.credits} missing={player.missing.credits} /> left</small>
      </td>}
    </tr>
  );
}

/**
 * What a team's players bought in a round, a row each. As on the board there is no heading row on screen: the face, the
 * gun, the shield before the armor and the icons say what each column is. The column names stay for screen readers.
 * The widths are on the columns, so they hold with the heading row out of sight. A snapshot of one player's row shows
 * the same table with that row only.
 */
export function Loadouts({ team, round, players, summary = false }: {
  team: Team; round: number; players: PlayerLoadout[];
  /**
   * A passing summary, such as the round bar's hover card (D-057): a snapshot can't take its rows, and it leaves out
   * each player's value, as the team's value is in its heading, so the abilities keep their room in a small card.
   */
  summary?: boolean;
}) {
  return (
    <table className="economy-loadouts" aria-label={`${teamName(team)} bought at barrier drop, round ${round}`}>
      <colgroup>
        <col className="economy-col-player" /><col className="economy-col-guns" /><col className="economy-col-armor" />
        <col />{!summary && <col className="economy-col-value" />}
      </colgroup>
      <thead className="economy-loadouts-head">
        <tr>
          <th><span className="sr-only">Player</span></th><th><span className="sr-only">Guns</span></th>
          <th><span className="sr-only">Armor</span></th><th><span className="sr-only">Abilities</span></th>
          {!summary && <th><span className="sr-only">Value</span></th>}
        </tr>
      </thead>
      <tbody>{players.map(player => <LoadoutRow key={player.player_id} player={player} teamId={team.id} round={round} summary={summary} />)}</tbody>
    </table>
  );
}

/**
 * What a team bought in the chosen round, as on the prototype: one heading line, "<team> bought", with the side, the
 * kind of round and the team's value, then a row per player. A saved snapshot uses the same block.
 */
export function TeamBlock({ entry, colours, round }: { entry: Entry; colours: TeamColours; round: number }) {
  const { team, buy } = entry;
  const side = sideName(buy?.side ?? null);
  const name = teamName(team);
  const part = { part: "economy_team" as const, teamId: team.id, round, name };
  return (
    <section className="economy-team" data-team={entry.colour} aria-label={`${name} bought, round ${round}`}
      {...snapshotPart(part, `Economy: ${name} bought, round ${round}`)}>
      <div className="economy-team-head">
        <h4 className="economy-team-title">
          {/* "Bought", as on the board: Abudi's call on 2026-12-15 to match it. A row still includes saved and gifted
              gear, and the Value hover says so, as the data doesn't say who paid. */}
          <TeamName team={team} colours={colours} /> <span>bought</span>
        </h4>
        {buy && (
          <span className="economy-team-side" title={side ? undefined : "The side was not recorded for this round."}>
            {side ?? "Side unknown"}
          </span>
        )}
        {/* The kind of round and the team's value, as the board gives them after the side. The value is explained on
            hover and by the Value column below; what each player had left is under it. In a narrow pane they move to a
            second line together with the camera, never split. */}
        <span className="economy-team-end">
          {buy && (
            <span className="economy-team-facts">
              <span title={buy.kind === null ? buy.missing.kind ?? "The kind could not be named." : undefined}>
                {buy.kind ? kindNames[buy.kind] : "Kind not named"}
              </span>
              <span title="Value: what the team took into the round at barrier drop, saved and gifted gear included">
                <b>{buy.loadout_value === null ? "Value not recorded" : formatValue(buy.loadout_value)}</b>
              </span>
            </span>
          )}
          <PartCamera target={part} label={`Economy: ${name} bought, round ${round}`} className="economy-team-camera" />
        </span>
      </div>
      {buy && (buy.loadout_value === null || buy.credits === null) && (
        <p className="economy-players">
          {[buy.loadout_value === null && (buy.missing.loadout_value ?? "No value was recorded."),
            buy.credits === null && (buy.missing.credits ?? "No credit total was recorded.")].filter(Boolean).join(" ")}
        </p>
      )}
      {!buy ? <p className="economy-players">Nothing was recorded for this team in round {round}.</p>
        : buy.players?.length ? <Loadouts team={team} round={round} players={buy.players} />
          : <p className="economy-players">
            Player loadouts not recorded.{buy.credits !== null && ` The team had ${formatValue(buy.credits)} credits left.`}
          </p>}
    </section>
  );
}

/** One column for every round from 1 up, so a round nobody recorded stays an empty column and never closes the gap. */
function economyRounds(buys: TeamBuy[], teams: Teams, gameRounds: GameRounds): Round[] {
  const known = gameRounds?.map((round) => round.number) ?? [];
  return roundAxis(buys.map((buy) => buy.round_number), known).map((number) => {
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
export function EconomyChart({ economy, buys, teams, gameRounds, selectedRound, selectRound }: {
  economy: Economy; buys: TeamBuy[]; teams: Teams; gameRounds: GameRounds; selectedRound: number | undefined;
  selectRound: (roundNumber: number) => void;
}) {
  const rounds = economyRounds(buys, teams, gameRounds);
  const known = new Set(gameRounds?.map((round) => round.number));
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
  const selected = selectedRound === undefined ? undefined : economyRounds(buys, teams, gameRounds)
    .find((round) => round.number === selectedRound);
  const chart = { part: "economy_chart" as const, name: chartName(teams) };

  return (
    <>
      <div className="economy-chart-part" {...snapshotPart(chart, "Economy: the whole chart")}>
        <EconomyChart economy={economy} buys={buys} teams={teams} gameRounds={gameRounds} selectedRound={selectedRound}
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

/** The board's caption under the Economy heading, with what the numbers were counted over in smaller type. */
export function EconomySub({ economy }: { economy: Economy }) {
  return (
    <p className="economy-sub">
      What each team took into every round.
      <span className="economy-counted">Counted over: {economy.counted_over}.</span>
    </p>
  );
}

/** What the numbers were counted over, under a picture of one team's block or one player's row. */
export function EconomyCounted({ economy }: { economy: Economy }) {
  return <p className="economy-counted">Counted over: {economy.counted_over}.</p>;
}

export function EconomyView(props: StatsViewProps) {
  const { loading, error, data } = props.state.economy;
  if (error) return <p role="alert">Could not load the economy. {error.message}</p>;
  if (loading) return <LoadingPlaceholder label="Loading economy..." variant="rows" />;
  return (
    <div className="economy-view">
      <EconomySub economy={data} />
      <EconomyBody {...props} economy={data} />
    </div>
  );
}
