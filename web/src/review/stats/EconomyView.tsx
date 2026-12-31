import { useEffect, useRef, type CSSProperties } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { abilityInfo, abilityKeyOrder } from "../../map/abilities";
import { agentDisplayName } from "../../map/catalog";
import { agentPortraitUrl, gunPictureUrl } from "../../map/mapImages";
import { playerName } from "../../map/playerDisplay";
import { AbilityIcon } from "../utility/AbilityIcon";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import { isOvertime } from "../roundHalves";
import { TeamName } from "../TeamName";
import type { TeamColours } from "../useCoachTeam";
import { chartName, economyTeams, formatValue, kindNames, kindShort, roundAxis, sideName, type TeamBuy, type Teams } from "./economy";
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

/** `recorded`: the round has an entry. The grid says nothing about who won a round (D-032). */
type Round = { number: number; entries: Entry[]; recorded: boolean };

function describe(entry: Entry) {
  const { buy } = entry;
  if (!buy) return "not recorded";
  const kind = buy.kind ? kindNames[buy.kind].toLowerCase() : null;
  if (buy.loadout_value === null) return kind ? `${kind}, value not recorded` : "not recorded";
  return `${formatValue(buy.loadout_value)}, ${kind ?? "not named"}`;
}

function teamName(team: Team) {
  return team.name?.trim() || "Team unknown";
}

/** Brings a round into the grid's own scroll area, sideways only. The page never moves. */
function revealColumn(scroll: HTMLElement, column: HTMLElement) {
  const view = scroll.getBoundingClientRect();
  const box = column.getBoundingClientRect();
  if (box.left < view.left) scroll.scrollLeft += box.left - view.left;
  else if (box.right > view.right) scroll.scrollLeft += box.right - view.right;
}

/**
 * The rounds in halves, then overtime. A half starts at each pistol round the rule names, after the first round. The
 * teams swap sides every round in overtime, so it names no sides.
 */
function halvesOf(rounds: Round[], pistolRounds: readonly number[], teams: Teams) {
  const halves: { name: string; sides: string; rounds: Round[] }[] = [];
  const regulation = rounds.filter((round) => !isOvertime(round.number));
  regulation.forEach((round, index) => {
    if (index === 0 || pistolRounds.includes(round.number)) {
      halves.push({ name: ["First half", "Second half"][halves.length] ?? "Later rounds", sides: "", rounds: [] });
    }
    halves[halves.length - 1].rounds.push(round);
  });
  for (const half of halves) half.sides = halfSides(half.rounds, teams);
  const overtime = rounds.filter((round) => isOvertime(round.number));
  return overtime.length ? [...halves, { name: "Overtime", sides: "Sides swap every round", rounds: overtime }] : halves;
}

/** Each team's side in a half, from the first of its rounds that recorded one: "North on attack, South on defense". */
function halfSides(half: Round[], teams: Teams) {
  return teams.flatMap(({ team }) => {
    const code = half.map((round) => round.entries.find((entry) => entry.team.id === team.id)?.buy?.side).find(Boolean);
    const side = sideName(code ?? null);
    return side ? [`${teamName(team)} on ${side.toLowerCase()}`] : [];
  }).join(", ");
}

/** One team's cell in a round: the kind of round and the team's value, filled from the bottom by the value. */
function Cell({ entry, fullest }: { entry: Entry; fullest: number }) {
  const { buy } = entry;
  const value = buy?.loadout_value ?? null;
  return (
    <span className="economy-cell" data-team={entry.colour} data-missing={value === null || undefined}
      style={value === null || !fullest ? undefined : { "--fill": value / fullest } as CSSProperties}>
      {!buy ? <small>Not recorded</small> : (
        <>
          <b>{buy.kind ? kindShort(buy.kind) : "Not named"}</b>
          <small>{value === null ? "Not recorded" : formatValue(value)}</small>
        </>
      )}
    </span>
  );
}

/**
 * Every round as a column, as on the prototype's Economy board: the round's number, then each team's kind of round and
 * value. The rounds are split into halves, each named with the teams' sides. Click a round to choose it. The grid says
 * nothing about who won a round (D-032).
 */
function Grid({ economy, rounds, teams, selectedRound, selectRound, known }: {
  economy: Economy;
  rounds: Round[];
  teams: Teams;
  selectedRound?: number;
  selectRound: (roundNumber: number) => void;
  /** Rounds the round bar can show. A round nobody recorded and the bar does not list cannot be chosen. */
  known: ReadonlySet<number>;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const colours: TeamColours = new Map(teams.map(({ team, colour }) => [team.id, colour]));
  const values = rounds.flatMap((round) => round.entries.flatMap(({ buy }) => typeof buy?.loadout_value === "number" ? [buy.loadout_value] : []));
  // zero-ok: with no value recorded nothing is filled, and the note leaves out the fullest value.
  const fullest = Math.max(0, ...values);

  // The round bar can choose a round the grid has scrolled away from. Follow it, only when that round is not fully in view.
  useEffect(() => {
    const column = selectedRound === undefined ? null : scroll.current?.querySelector<HTMLElement>(`[data-round="${selectedRound}"]`);
    if (scroll.current && column) revealColumn(scroll.current, column);
  }, [selectedRound]);

  return (
    <>
      <div className="economy-scroll" data-scrolls-sideways ref={scroll}>
        <div className="economy-grid" role="group" aria-label="Every round's buys: choose a round">
          {/* The names stay at the left while the rounds scroll. */}
          <div className="economy-labels" aria-hidden="true">
            <span>Round</span>
            {teams.map(({ team }) => <span key={team.id}><TeamName team={team} colours={colours} /></span>)}
          </div>
          {halvesOf(rounds, economy.rule.pistol_rounds, teams).map((half, index) => (
            <div key={half.name} className="economy-half" role="group" aria-label={half.name}>
              {index > 0 && <span className="economy-swap" aria-hidden="true"><span>Sides swap</span></span>}
              <p className="economy-half-title"><b>{half.name}</b> <span>{half.sides}</span></p>
              <div className="economy-rounds">
                {half.rounds.map(({ number, entries, recorded }) => {
                  const label = recorded
                    ? `Round ${number}. ${entries.map((entry) => `${teamName(entry.team)}: ${describe(entry)}`).join(". ")}.`
                    : `Round ${number}. Not recorded.`;
                  const body = (
                    <>
                      <span className="economy-round-number">{number}</span>
                      {entries.map((entry) => <Cell key={entry.team.id} entry={entry} fullest={fullest} />)}
                    </>
                  );
                  // The round bar owns the rounds. A round it does not list and nobody recorded has nothing to choose.
                  return recorded || known.has(number) ? (
                    <button key={number} type="button" className="economy-round" aria-label={label}
                      aria-pressed={number === selectedRound} data-round={number} onClick={() => selectRound(number)}>
                      {body}
                    </button>
                  ) : (
                    <span key={number} role="img" className="economy-round" aria-label={label} data-round={number} data-inert>
                      {body}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="economy-note">
        Each cell: the kind of round and the value the team took into it. The fuller the cell, the higher the value
        {fullest ? ` (fullest: ${formatValue(fullest)})` : ""}.
      </p>
    </>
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

/** One column for every round from 1 up, so a round nobody recorded keeps its own column. */
function economyRounds(buys: TeamBuy[], teams: Teams, gameRounds: GameRounds): Round[] {
  const known = gameRounds?.map((round) => round.number) ?? [];
  return roundAxis(buys.map((buy) => buy.round_number), known).map((number) => {
    const entries = teams.map((entry): Entry => ({
      ...entry,
      buy: buys.find((buy) => buy.round_number === number && buy.team_id === entry.team.id),
    }));
    return { number, entries, recorded: entries.some((entry) => entry.buy) };
  });
}

/**
 * The grid of every round's buys, with the chosen round filled. A snapshot of it is drawn by the same code. `buys` must
 * hold at least one round.
 */
export function EconomyChart({ economy, buys, teams, gameRounds, selectedRound, selectRound }: {
  economy: Economy; buys: TeamBuy[]; teams: Teams; gameRounds: GameRounds; selectedRound: number | undefined;
  selectRound: (roundNumber: number) => void;
}) {
  return (
    <Grid economy={economy} rounds={economyRounds(buys, teams, gameRounds)} teams={teams} selectedRound={selectedRound}
      selectRound={selectRound} known={new Set(gameRounds?.map((round) => round.number))} />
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
        <p className="economy-hint">Choose a round to see each team’s loadout.</p>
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
