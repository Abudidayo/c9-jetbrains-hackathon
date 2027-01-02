import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type Ref } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { abilityInfo, abilityKeyOrder } from "../../map/abilities";
import { agentDisplayName } from "../../map/catalog";
import { agentPortraitUrl, gunPictureUrl } from "../../map/mapImages";
import { playerName } from "../../map/playerDisplay";
import { ReviewTip } from "../ReviewTip";
import { AbilityIcon } from "../utility/AbilityIcon";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import { isOvertime } from "../roundHalves";
import { TeamName } from "../TeamName";
import type { TeamColours } from "../useCoachTeam";
import {
  buyBands, chartName, chartTop, economyTeams, formatValue, kindGlow, kindNames, roundAxis, runs, sideName, type TeamBuy,
  type Teams,
} from "./economy";
import { BuyLevelNames } from "./BuyLevels";
import { gunPrice } from "./guns";
import { StatsLoadError } from "./StatsLoadError";
import { statsViewport } from "./statsViewport";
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
type Round = { number: number; entries: Entry[]; recorded: boolean; valued: boolean };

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

/** Each team's line, in its colour. The dashed mark is explained only when the chart has one. */
function Key({ teams, missing, counted }: { teams: Omit<Entry, "buy">[]; missing: boolean; counted: string }) {
  return (
    <ul className="economy-legend" aria-label="Team colours" title={`Counted over: ${counted}.`}>
      {teams.map(({ team, colour }) => (
        <li key={team.id} data-team={colour}>
          <i className="economy-key-sample" aria-hidden="true" />
          <span>{teamName(team)}</span>
        </li>
      ))}
      {missing && (
        <li className="economy-legend-note" title="A team's value was not recorded in that round.">
          <span className="economy-key-missing" aria-hidden="true" />Not recorded
        </li>
      )}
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

/** The hover card: the round, then each team's value and kind of round. */
function Tip({ round, ref }: { round: Round; ref: Ref<HTMLSpanElement> }) {
  return (
    <span className="economy-tip popup-surface" ref={ref} aria-hidden="true">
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

/**
 * The round numbers written under the chart: 1, 5, 9, 13 and so on (13 starts the second half, 25 overtime), the last
 * round and the chosen one. A number too close to the chosen round or the last one is left out, so none overlap.
 */
function numbered(rounds: Round[], selectedRound: number | undefined) {
  const last = rounds.at(-1)?.number;
  const important = [selectedRound, last].filter((number): number is number =>
    number !== undefined && rounds.some((round) => round.number === number));
  const regular = rounds.map(({ number }) => number).filter((number) =>
    number % 4 === 1 && important.every((keep) => Math.abs(number - keep) >= 2));
  return [...new Set([...important, ...regular])];
}

/**
 * Both teams' value over every round, as a line each on quiet bands for the buy levels. Every round fits the width, so
 * the chart never scrolls. Pointing at a round opens its card; a click chooses it. It never says who won a round.
 */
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
  /** The value both teams stand on in a round, when theirs are too close to tell apart on the chart. */
  const sharedValue = (entries: Entry[]) => {
    const [first, second] = entries.map((entry) => entry.buy?.loadout_value ?? null);
    return first != null && second != null && Math.abs(share(first) - share(second)) < .012 ? first : null;
  };
  const area = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  const [tip, setTip] = useState<HTMLElement | null>(null);
  // A dashed line before the second half and before overtime, where the teams swap sides.
  const swaps = rounds.flatMap(({ number }, index) => index > 0 && (rule.pistol_rounds.includes(number)
    || (isOvertime(number) && !isOvertime(rounds[index - 1].number))) ? [index] : []);
  useLayoutEffect(() => {
    const element = plot.current;
    if (!element) return;
    const columns = [...element.querySelectorAll<HTMLElement>(".economy-round")];
    const priority = numbered(rounds, selectedRound);

    function fitLabels() {
      // Measure the text, not the equal-width buttons. The chosen number gets the first place,
      // then the last number, then the regular ticks that still have room.
      const range = document.createRange();
      const placed: DOMRect[] = [];
      const labels = new Map(columns.map((column) => [
        Number(column.dataset.round), column.querySelector<HTMLElement>(".economy-round-number")!,
      ]));
      for (const label of labels.values()) label.dataset.hidden = "true";
      for (const number of priority) {
        const label = labels.get(number)!;
        range.selectNodeContents(label);
        const box = range.getBoundingClientRect?.();
        if (box && placed.some((other) => box.left < other.right + 2 && box.right > other.left - 2)) continue;
        delete label.dataset.hidden;
        if (box) placed.push(box);
      }
    }

    fitLabels();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitLabels);
    observer?.observe(element);
    document.fonts?.addEventListener("loadingdone", fitLabels);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener("loadingdone", fitLabels);
    };
  }, [rounds, selectedRound]);

  useLayoutEffect(() => {
    const chart = area.current;
    const popup = card.current;
    if (!tip || !chart || !popup) return;
    function place() {
      if (!tip || !chart || !popup) return;
      const box = chart.getBoundingClientRect();
      const column = tip.getBoundingClientRect();
      const { top, bottom } = statsViewport(chart);
      const gap = 4;
      const below = box.bottom + gap;
      const above = box.top - gap - popup.offsetHeight;
      const y = below + popup.offsetHeight <= bottom ? below : Math.max(top, Math.min(above, bottom - popup.offsetHeight));
      const left = column.left + column.width / 2 - box.left - popup.offsetWidth / 2;
      popup.style.top = `${y - box.top}px`;
      popup.style.left = `${Math.min(Math.max(left, 0), Math.max(chart.clientWidth - popup.offsetWidth, 0))}px`;
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [tip]);

  // A tip opened by the pointer has no focus to take Escape, so the page listens for it while one is open.
  const tipOpen = tip !== null;
  useEffect(() => {
    if (!tipOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Used: a note open beside the chart stays, for the next Escape.
      event.preventDefault();
      setTip(null);
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [tipOpen]);

  function showTip(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) {
    const column = event.currentTarget;
    if (event.type === "focus" && !keyboardFocus(column)) return;
    setTip(column);
  }
  const hideTip = (event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const column = event.currentTarget;
    setTip((open) => open === column ? null : open);
  };
  const tipRound = tip && rounds.find((round) => round.number === Number(tip.dataset.round));

  return (
    <div className="economy-chart" ref={area} onKeyDown={(event) => {
      if (event.key === "Escape" && tip) {
        event.preventDefault();
        event.stopPropagation();
        setTip(null);
      }
    }}>
      <BuyLevelNames rule={rule} top={top} />

      <div className="economy-plot" ref={plot}>
        <svg className="economy-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {bands.map((band) => (
            <rect key={band.id} className="economy-band" data-band={band.id}
              x={0} width={100} y={y(band.to)} height={y(band.from) - y(band.to)} />
          ))}
          {swaps.map((index) => (
            <line key={index} className="economy-half" x1={(index / rounds.length) * 100} x2={(index / rounds.length) * 100} y1={0} y2={100} />
          ))}
          {teams.map(({ team, colour }) => runs(
            rounds.map((round, index) => ({ index, buy: round.entries.find((entry) => entry.team.id === team.id)?.buy })),
            (point) => point.buy?.loadout_value != null,
          ).map((run) => (
            // A value with no recorded neighbour is a short level stroke across its column, so it still shows.
            <polyline key={`${team.id}-${run[0].index}`} className="economy-line" data-team={colour}
              points={(run.length > 1 ? run.map((point) => ({ at: x(point.index), point }))
                : [{ at: x(run[0].index) - lone, point: run[0] }, { at: x(run[0].index) + lone, point: run[0] }])
                .map(({ at, point }) => `${at},${y(point.buy!.loadout_value!)}`).join(" ")} />
          )))}
          {/* Where both teams spent the same, their lines are one line in both colours, so neither hides the other. */}
          {runs(rounds.map((round, index) => ({ index, shared: sharedValue(round.entries) })), ({ shared }) => shared !== null)
            .filter((run) => run.length > 1).map((run) => (
              <polyline key={`shared-${run[0].index}`} className="economy-line economy-line-shared" data-team={teams[0].colour}
                points={run.map(({ index, shared }) => `${x(index)},${y(shared!)}`).join(" ")} />
            ))}
        </svg>

        <div className="economy-columns" role="group" aria-label="Choose a round on the chart">
          {rounds.map(({ number, entries, recorded, valued }) => {
            const label = recorded
              ? `Round ${number}. ${entries.map((entry) => `${teamName(entry.team)}: ${describe(entry)}`).join(". ")}.`
              : `Round ${number}. Not recorded.`;
            const body = (
              <>
                <span className="economy-round-plot">
                  {valued && entries.map((entry, place) => entry.buy?.loadout_value == null ? (
                    // The other team's line runs here, so this team's missing value is marked at the foot of the column.
                    <span key={entry.team.id} className="economy-missing" data-team={entry.colour} />
                  ) : (
                    <span key={entry.team.id} className="economy-point" data-team={entry.colour}
                      data-shared={(place > 0 && sharedValue(entries) !== null) || undefined}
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
      {tipRound && <Tip round={tipRound} ref={card} />}
    </div>
  );
}

type PlayerLoadout = components["schemas"]["PlayerLoadout"];

function armorWords(armor: number | null) {
  return armor === null ? "armor not recorded" : armor >= 50 ? `heavy armor (${armor})` : armor > 0 ? `light armor (${armor})` : "no armor";
}

const shield = "M10 2.6l6 2.3v4.6c0 3.7-2.5 6.6-6 7.9-3.5-1.3-6-4.2-6-7.9V4.9z";

/**
 * Armor as one mark, as on the round's buy card: filled heavy, half-filled light, an outline for none. Missing armor is
 * a dash with the reason on hover, never an empty shield.
 */
function Armor({ armor, missing }: { armor: number | null; missing: string | undefined }) {
  if (armor === null) {
    return (
      <span className="economy-armor" data-unknown title={missing ?? "Armor not recorded"}>
        <span aria-hidden="true">-</span><span className="sr-only">Armor unknown</span>
      </span>
    );
  }
  const fill = armor >= 50 ? shield : armor > 0 ? "M10 2.6 4 4.9v4.6c0 3.7 2.5 6.6 6 7.9z" : undefined;
  return (
    <span className="economy-armor" data-none={fill ? undefined : true} title={armorWords(armor)}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{fill && <path data-fill d={fill} />}<path d={shield} /></svg>
      <span className="sr-only">{armor ? `Armor ${armor}` : "No armor"}</span>
    </span>
  );
}

/** A gun and its price, for the hover and screen readers. The price comes from a fixed game table, never the match. */
function gunWords(name: string) {
  const price = gunPrice(name);
  return price === undefined ? name : `${name}, ${price ? `${formatValue(price)} credits` : "free"}`;
}

/**
 * The main gun's picture, or its name when the picture is not installed. The sidearm and the prices are on hover. Every
 * player holds at least a Classic, so a gun is never said as none: a list without one is unknown.
 */
function Guns({ player, round }: { player: PlayerLoadout; round: number }) {
  const guns = player.guns;
  if (!guns?.length) return <span className="economy-unknown" title={player.missing.guns ?? "No gun was recorded"}>unknown</span>;
  const picture = gunPictureUrl(guns[0]);
  const words = guns.map(gunWords).join(". ");
  return (
    <ReviewTip className="economy-gun" round={round} text={words}>
      {picture ? <img src={picture} alt="" /> : <span className="economy-gun-name" aria-hidden="true">{guns[0]}</span>}
      <span className="sr-only">{words}</span>
    </ReviewTip>
  );
}

function ultimateWords({ ultimate_points: points, ultimate_points_needed: needed, ultimate_ready: ready, missing }: PlayerLoadout) {
  if (ready) return "Ultimate ready at barrier drop";
  if (points === null) return missing.ultimate_points ?? "Ultimate points not recorded";
  const held = `${points} ultimate ${points === 1 ? "point" : "points"}`;
  return needed === null ? `${held}. ${missing.ultimate_points_needed ?? "The points needed are unknown."}` : `Ultimate: ${points} of ${needed} points`;
}

/**
 * The ultimate at barrier drop, as on the round's buy card: a boxed "Ult" when ready, the points held out of the points
 * it needs, "5/7", or the points alone when the points needed are unknown. Unknown points are a dash, never a 0.
 */
function Ultimate({ player }: { player: PlayerLoadout }) {
  const { ultimate_points: points, ultimate_points_needed: needed, ultimate_ready: ready } = player;
  const words = ultimateWords(player);
  const text = ready ? "Ult" : points === null ? "-" : needed === null ? `${points}` : `${points}/${needed}`;
  return (
    <span className="economy-ult" data-ready={ready || undefined} title={words}>
      <span aria-hidden="true">{text}</span><span className="sr-only">{words}</span>
    </span>
  );
}

/** Abilities held: each icon with a dot per charge. One with none left is dimmed; unknown charges show "?". */
function Charges({ player }: { player: PlayerLoadout }) {
  if (!player.abilities) {
    return <span className="economy-unknown" title={player.missing.abilities ?? "Not recorded"}>not recorded</span>;
  }
  // The ultimate has its own mark after the abilities, so its charge isn't shown twice.
  const abilities = player.abilities.map(({ id, charges }) => ({ id, info: abilityInfo(player.agent, id), charges }))
    .filter(({ info }) => info.slot !== "Ultimate")
    .sort((a, b) => abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  if (!abilities.length) return <span className="economy-unknown" title="No ability was recorded">none</span>;
  return (
    <span className="economy-charges">
      {abilities.map(({ id, info, charges }) => {
        const label = `${info.name}: ${charges ?? "charges unknown"}`;
        return (
          <span key={id} className="economy-charge" data-empty={charges === 0 || undefined} title={label} role="img" aria-label={label}>
            <AbilityIcon info={info} letters />
            <span className="economy-dots" aria-hidden="true">
              {charges === null ? <b>?</b> : Array.from({ length: charges }, (_, dot) => <i key={dot} />)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** What a player's value is, said on hover. */
const valueWords = "Value: what the player took into the round at barrier drop, saved and gifted gear included";

/** A number of a loadout, or a dash that says it was not recorded, with the reason on hover. Never a 0 for a gap. */
function Amount({ value, missing }: { value: number | null; missing: string | undefined }) {
  return value === null
    ? <span aria-label="Not recorded" title={missing ?? "Not recorded"}>-</span>
    : <>{formatValue(value)}</>;
}

function LoadoutRow({ player, teamId, round }: { player: PlayerLoadout; teamId: string; round: number }) {
  const name = playerName(player.name);
  const agent = agentDisplayName(player.agent) || "Agent unknown";
  const part = { part: "economy_player" as const, teamId, playerId: player.player_id, round, name };
  const portrait = agentPortraitUrl(player.agent);
  const left = player.credits === null ? player.missing.credits ?? "Credits left not recorded"
    : `${formatValue(player.credits)} credits left after the buy phase`;
  return (
    <tr {...snapshotPart(part, `Economy: ${name}'s loadout, round ${round}`)}>
      <th scope="row" title={`${name}, ${agent}`}>
        <span className="economy-player">
          {portrait ? <img src={portrait} alt="" /> : <i aria-hidden="true" />}
          <span>{name}<span className="sr-only">, {agent}</span></span>
        </span>
      </th>
      <td><Guns player={player} round={round} /></td>
      <td><Armor armor={player.armor} missing={player.missing.armor} /></td>
      <td><Charges player={player} /></td>
      <td><Ultimate player={player} /></td>
      <td className="economy-value">
        {/* The credits left are only in these words, so a tap shows them too. */}
        <ReviewTip className="economy-value-tip" round={round} text={`${valueWords}. ${left}.`}>
          <Amount value={player.loadout_value} missing={player.missing.loadout_value} />
          <span className="sr-only">. {left}</span>
        </ReviewTip>
      </td>
    </tr>
  );
}

/**
 * What a team's players bought in a round, one slim row each: face and name, gun, armor, abilities, ultimate and value.
 * There is no heading row on screen; the column names stay for screen readers. A snapshot of one player's row shows the
 * same table with that row only.
 */
export function Loadouts({ team, round, players }: { team: Team; round: number; players: PlayerLoadout[] }) {
  return (
    <table className="economy-loadouts" aria-label={`${teamName(team)} bought at barrier drop, round ${round}`}>
      <colgroup>
        <col /><col className="economy-col-gun" /><col className="economy-col-armor" /><col className="economy-col-charges" />
        <col className="economy-col-ult" /><col className="economy-col-value" />
      </colgroup>
      <thead className="sr-only">
        <tr><th>Player</th><th>Guns</th><th>Armor</th><th>Abilities</th><th>Ultimate</th><th>Value</th></tr>
      </thead>
      <tbody>{players.map(player => <LoadoutRow key={player.player_id} player={player} teamId={team.id} round={round} />)}</tbody>
    </table>
  );
}

/**
 * What a team bought in the chosen round: one heading line, "<team> bought", with the side, the kind of round and the
 * team's value, then a row per player. A saved snapshot uses the same block.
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
          {/* "Bought", as on the board (D-032), written out where the line has room. A row still includes saved and gifted
              gear, and the value's hover says so. */}
          <TeamName team={team} colours={colours} /> <span className="economy-bought">bought</span>
        </h4>
        {buy && (
          <span className="economy-team-side" title={side ? undefined : "The side was not recorded for this round."}>
            {side ?? "Side unknown"}
          </span>
        )}
        <span className="economy-team-end">
          {buy && <>
            <span className="economy-team-kind" data-buy={buy.kind ? kindGlow[buy.kind] : undefined}
              data-unknown={buy.kind ? undefined : true}
              title={buy.kind === null ? buy.missing.kind ?? "The kind could not be named." : undefined}>
              {buy.kind ? kindNames[buy.kind] : "Kind not named"}
            </span>
            <span className="economy-team-value"
              title={buy.loadout_value === null ? buy.missing.loadout_value ?? "No value was recorded."
                : "Value: what the team took into the round at barrier drop, saved and gifted gear included"}>
              {buy.loadout_value === null ? "Value not recorded" : formatValue(buy.loadout_value)}
            </span>
          </>}
          <PartCamera target={part} label={`Economy: ${name} bought, round ${round}`} className="economy-team-camera" />
        </span>
      </div>
      {!buy ? <p className="economy-players">Not recorded.</p>
        : buy.players?.length ? <Loadouts team={team} round={round} players={buy.players} />
          : <p className="economy-players" title={buy.missing.players ?? undefined}>
            Player loadouts not recorded.{buy.credits !== null && ` ${formatValue(buy.credits)} credits left.`}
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
    };
  });
}

/**
 * The chart of every round's value and its key, with the chosen round filled. A snapshot of the chart is drawn by the
 * same code. `buys` must hold at least one round.
 */
export function EconomyChart({ economy, buys, teams, gameRounds, selectedRound, selectRound }: {
  economy: Economy; buys: TeamBuy[]; teams: Teams; gameRounds: GameRounds; selectedRound: number | undefined;
  selectRound: (roundNumber: number) => void;
}) {
  const rounds = economyRounds(buys, teams, gameRounds);
  const known = new Set(gameRounds?.map((round) => round.number));
  const top = chartTop(buys.map((buy) => buy.loadout_value));
  // A team with no value in a round the other team has one is drawn as a dashed mark.
  const missing = rounds.some((round) => round.valued && round.entries.some((entry) => entry.buy?.loadout_value == null));
  return (
    <>
      <Chart economy={economy} rounds={rounds} top={top} selectedRound={selectedRound} selectRound={selectRound}
        known={known} />
      <Key teams={teams} missing={missing} counted={economy.counted_over} />
    </>
  );
}

function EconomyBody({ economy, rounds: gameRounds, coachTeam, opponentTeam, selectedRound, selectRound }:
  StatsViewProps & { economy: Economy }) {
  const { buys } = economy;
  if (!buys?.length) {
    const message = gameRounds?.length ? "No buys were recorded for this game."
      : economy.missing.buys ?? "No rounds were recorded for this game.";
    return <p className="economy-hint">{message}</p>;
  }

  const teams = economyTeams(coachTeam, opponentTeam);
  if (!teams.length) return <p className="economy-hint">The teams of this game were not recorded.</p>;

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
        <p className="economy-hint">Choose a round on the chart.</p>
      ) : (
        <>
          <h4 className="economy-round-title">Round {selectedRound}</h4>
          {selected?.recorded ? (
            <div className="economy-teams">
              {selected.entries.map((entry) => (
                <TeamBlock key={entry.team.id} entry={entry} colours={colours} round={selectedRound} />
              ))}
            </div>
          ) : <p className="economy-hint">Not recorded.</p>}
        </>
      )}
    </>
  );
}

/** What the numbers were counted over, under a snapshot's picture of the chart, which has no hover. */
export function EconomySub({ economy }: { economy: Economy }) {
  return <p className="economy-counted">Counted over: {economy.counted_over}.</p>;
}

/** What the numbers were counted over, under a picture of one team's block or one player's row. */
export function EconomyCounted({ economy }: { economy: Economy }) {
  return <p className="economy-counted">Counted over: {economy.counted_over}.</p>;
}

export function EconomyView(props: StatsViewProps) {
  const { loading, error, data } = props.state.economy;
  if (error) return <StatsLoadError message={`Could not load the economy. ${error.message}`} retry={props.state.retryEconomy} />;
  if (loading) return <LoadingPlaceholder label="Loading economy..." variant="rows" />;
  return (
    <div className="economy-view">
      {/* On screen, what the numbers were counted over is the key's hover, and the Buy levels card says what the
          height is. */}
      <p className="sr-only">Counted over: {data.counted_over}.</p>
      <EconomyBody {...props} economy={data} />
    </div>
  );
}
