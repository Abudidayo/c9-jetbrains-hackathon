import { memo, useMemo, useState } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { abilityInfo, agentAbilities, isStars, type AbilityInfo } from "../map/abilities";
import { agentDisplayName } from "../map/catalog";
import type { RoundFrame, StarUses, TeamAlive } from "../map/frame";
import { agentPortraitUrl } from "../map/mapImages";
import { healthNotRecorded, playerName } from "../map/playerDisplay";
import { SpikeIcon } from "../map/SpikeIcon";
import { abilityKey, abilityTimerView, indexAbilityStates, type AbilityNow, type AbilityTimerView } from "./abilityTimers";
import { ReviewTip } from "./ReviewTip";
import { roundResult } from "./roundResult";
import { PartCamera } from "./snapshot/PartCamera";
import { snapshotPart } from "./snapshot/snapshotParts";
import { sideWord } from "./roundHalves";
import { placedNote, starsText } from "./starsText";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";
import { AbilityIcon } from "./utility/AbilityIcon";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];
type Player = components["schemas"]["PlayerSample"];
type AbilityStates = components["schemas"]["AbilityStates"];
// Each ability's timer at the moment shown, by `abilityKey`, and the round's start in microseconds for its clock times.
type PlayerTimers = { abilities: ReadonlyMap<string, AbilityNow>; time: number; start: number };
// `left` is how many uses are left, or null when the match data doesn't say.
type RosterAbility = { id: string; info: AbilityInfo; left: number | null };

// The match data names a side in its own codes. The roster reads them as the round halves do: only attack and defense
// mean something to a coach, and any other code shows as unknown rather than as the code.
function sideName(side?: string | null) {
  const word = sideWord(side);
  return word === "attack" ? "Attack" : word === "defense" ? "Defense" : "Side unknown";
}

const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
// In the order of the keys a player presses, C, Q, E and X, with the names for an agent nobody knows.
const abilityKeys = [
  { slot: "Grenade", name: "C ability" }, { slot: "Ability1", name: "Q ability" },
  { slot: "Ability2", name: "E ability" }, { slot: "Ultimate", name: "Ultimate" },
];
const unknownAbility: AbilityInfo = { slot: undefined, name: "Unknown ability", iconUrl: undefined };

// Replay names an ability from the same place as Utility: the agent's abilities in the installed game data, else in
// the bundled catalog, by name or by the match data's own ID for a few, such as Astra's stars. The match data can also
// name one by its slot, so without the agent its key is still known.
function recordedAbility(agent: string | null, id: string): AbilityInfo {
  if (isStars(id)) return abilityInfo("Astra", id);
  const named = abilityInfo(agent, id);
  if (named.slot) return named;
  const known = agentAbilities(agent).find(({ slot }) => key(slot) === key(id));
  if (known) return abilityInfo(agent, known.name);
  return { ...unknownAbility, ...abilityKeys.find(({ slot }) => key(slot) === key(id)) };
}

// One ability for each key. One that the match data leaves out is shown without a count, or the others would pass for
// all the player has. An unknown ability takes the first free place, because it has one of the keys without a record.
// Which one isn't known, so the keys left out beside it are shown as unknown too.
function rosterAbilities(agent: string | null, abilities: NonNullable<Player["abilities"]>): RosterAbility[] {
  const recorded: RosterAbility[] = abilities.map(({ id, charges }) => ({ id, info: recordedAbility(agent, id), left: charges }));
  const unknown = recorded.filter(({ info }) => !info.slot);
  const named = !unknown.length;
  const row = abilityKeys.map(({ slot }): RosterAbility => {
    const [first, ...again] = recorded.filter(({ info }) => info.slot === slot);
    // Two records of one key that don't agree leave its count unknown.
    if (first) return again.some(({ left }) => left !== first.left) ? { ...first, left: null } : first;
    return unknown.shift() ?? { id: slot, info: named ? recordedAbility(agent, slot) : unknownAbility, left: null };
  });
  return [...row, ...unknown, ...recorded.filter(({ info }) => info.slot === "Passive")];
}

function leftText({ info, left }: RosterAbility) {
  if (left === null) return "not recorded";
  if (info.slot === "Ultimate" && left < 2) return left ? "ready" : "not ready";
  return left ? `${left} left` : "used or not bought";
}

/**
 * A player's health at this moment: the last value the match data reported at or before it. The data reports health
 * only when it changes, so between two reports it stays at the last one and is never estimated. Unknown health says so,
 * never 0. The ring round the agent's head fills with it. A dead player says so instead.
 */
function Health({ health, alive, missing }: { health: Player["health"]; alive: Player["alive"]; missing: Player["missing"] }) {
  if (alive === false) return <span className="review-roster-health" data-dead>Dead</span>;
  const known = typeof health === "number";
  const title = known
    ? `${health} health, the last value reported at or before this moment. Health between two reports is not estimated.`
    : missing.health ?? "The player's health was not recorded.";
  return (
    <span className="review-roster-health" data-unknown={known ? undefined : true} title={title}>
      {known ? <><b>{health}</b> HP</> : healthNotRecorded}
    </span>
  );
}

const ringLength = 2 * Math.PI * 17;

/** The health ring round the agent's head, in the team's colour. Unknown health leaves only the faint track. */
function HealthRing({ health, alive }: { health: Player["health"]; alive: Player["alive"] }) {
  const shown = alive !== false && typeof health === "number" ? Math.max(0, Math.min(100, health)) / 100 : 0;
  return (
    <svg className="review-roster-ring" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" />
      {shown > 0 && <circle cx="20" cy="20" r="17" data-health strokeDasharray={`${ringLength * shown} ${ringLength}`} />}
    </svg>
  );
}

/** A ring that fills as a used charge comes back, and a slim bar of fuel left, around and under the icon. */
function TimerMarks({ view }: { view: AbilityTimerView }) {
  return (
    <>
      {view.ring !== undefined && (
        <svg className="review-ability-ring" viewBox="0 0 34 34" aria-hidden="true">
          <circle cx="17" cy="17" r="15.5" pathLength="100" />
          <circle cx="17" cy="17" r="15.5" pathLength="100" data-done strokeDasharray={`${view.ring * 100} 100`} />
        </svg>
      )}
      {view.fuel !== undefined && (
        <span className="review-ability-fuel" data-unknown={view.fuel === null || undefined} aria-hidden="true">
          {view.fuel !== null && <span style={{ width: `${Math.round(view.fuel * 100)}%` }} />}
        </span>
      )}
      {view.note && <small className="review-ability-note" aria-hidden="true">{view.note}</small>}
    </>
  );
}

// The row names the agent; the match data's samples carry no weapon, shields or money to show here.
const RosterPlayer = memo(function RosterPlayer({ name, agent, alive, health, abilities, missing, carrier, stars, timers }: {
  name: Player["name"]; agent: Player["agent"]; alive: Player["alive"]; health: Player["health"];
  abilities: Player["abilities"]; missing: Player["missing"]; carrier: boolean; stars?: StarUses; timers?: PlayerTimers;
}) {
  const displayAgent = agentDisplayName(agent);
  const portrait = agentPortraitUrl(agent);
  const [failedPortrait, setFailedPortrait] = useState<string>();
  const showStars = Boolean(stars) || displayAgent?.toLowerCase() === "astra";
  const shown = abilities?.length || showStars ? rosterAbilities(agent, abilities ?? []) : [];
  // Placements are counted separately from the inventory, which can omit Stars entirely.
  if (showStars && !shown.some(({ id }) => isStars(id))) {
    shown.push({ id: "stars", info: abilityInfo("Astra", "stars"), left: null });
  }
  return (
    <li className="review-roster-player" data-dead={alive === false} data-carrier={carrier || undefined}
      data-low={alive !== false && typeof health === "number" && health <= 30 ? "" : undefined}>
      <span className="review-roster-portrait" aria-hidden="true">
        <HealthRing health={health} alive={alive} />
        {portrait && portrait !== failedPortrait
          ? <img src={portrait} alt="" referrerPolicy="no-referrer" onError={() => setFailedPortrait(portrait)} />
          : <span>{(displayAgent || "?").slice(0, 2)}</span>}
      </span>
      <div className="review-roster-identity">
        <strong title={missing.name}>{playerName(name)}</strong>
        {alive === true && <span className="sr-only">Alive</span>}
        {carrier && <span className="review-spike-carrier" role="img" aria-label="Has the spike" title="Has the spike"><SpikeIcon /></span>}
        <small>
          <span title={missing.agent}>{displayAgent || "Unknown agent"}</span>
          {alive === null && <>, <span title={missing.alive}>status unknown</span></>}
        </small>
      </div>
      <Health health={health} alive={alive} missing={missing} />
      {shown.length ? (
        <ul className="review-abilities" aria-label={`Abilities of ${playerName(name)}`}>
          {shown.map(ability => {
            const { id, info, left } = ability;
            // Astra's stars show every count left, and beside them how many she placed this round.
            const starItem = isStars(id);
            const ultimate = info.slot === "Ultimate";
            const timer = !starItem && timers ? abilityTimerView(info.name, timers.abilities.get(abilityKey(id)),
              timers.time, timers.start, other => recordedAbility(agent, other).name) : null;
            // The ultimate's points or "Ready" from its timer stand in for its count, beside the icon.
            const count = ultimate && timer?.note ? timer.note
              : left === null ? "?" : ultimate ? (left ? "Ready" : undefined) : left;
            const base = starItem ? starsText(left, stars) : `${info.name}, ${leftText(ability)}`;
            const text = timer ? `${base}. ${timer.text}` : base;
            return (
              <li key={id} title={text} data-left={left === null ? "unknown" : left > 0}
                data-ultimate={ultimate || undefined} data-stars={starItem || undefined}
                data-timer={timer ? "" : undefined}>
                <span className="review-ability-icon">
                  <AbilityIcon info={info} letters />
                  {timer && <TimerMarks view={ultimate ? { ...timer, note: undefined } : timer} />}
                </span>
                {count !== undefined && <b aria-hidden="true">{count}</b>}
                {starItem && <small aria-hidden="true">{placedNote(stars)}</small>}
                <span className="sr-only">{text}</span>
              </li>
            );
          })}
        </ul>
      ) : <small className="review-abilities-missing" title={missing.abilities}>
        {abilities === null ? "Abilities unavailable" : "No abilities recorded"}
      </small>}
    </li>
  );
});

const teamName = (team: Team) => team.name?.trim() || "Unknown team";

/**
 * "3 alive" in the team's heading, as on the board, counted by the service at this moment (`scouter/alive.py`) over the
 * players the roster shows. An unknown count shows as "? alive" with the reason. A team with no count yet, or with no
 * player shown, has nothing to count, so the count is left out.
 */
function AliveCount({ count }: { count?: TeamAlive }) {
  if (!count?.players) return null;
  const shown = `${count.players} ${count.players === 1 ? "player" : "players"} shown`;
  const text = count.alive === null
    ? `Not known how many of ${shown} are alive at this moment. ${count.missing.alive ?? ""}`.trim()
    : `${count.alive} of ${shown} alive at this moment`;
  return (
    <span className="review-roster-alive" title={text}>
      <span aria-hidden="true">{count.alive ?? "?"} of {count.players} alive</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** The players of a round's teams at a moment, by team, in the order the round frame lists them. */
function rosterByTeam(players: Player[]) {
  const byTeam = new Map<string, Player[]>();
  for (const player of players) {
    const roster = byTeam.get(player.team_id);
    if (roster) roster.push(player);
    else byTeam.set(player.team_id, [player]);
  }
  return byTeam;
}

/**
 * One team in the round at a moment: its side, who is alive, and each player's abilities. A snapshot of the team is
 * drawn by the same code. `carrier` is the player who has the spike, if any, and `alive` the service's count of who is
 * alive at this moment.
 */
export function RosterTeam({ team, round, roster, colours, carrier, alive, loading, stars, timers }: {
  team: Team; round: Round; roster: Player[]; colours: TeamColours; carrier: string | null; alive?: TeamAlive;
  loading: boolean; stars?: RoundFrame["stars"]; timers?: ((playerId: string) => PlayerTimers | undefined) | null;
}) {
  const info = round.teams.find(item => item.team_id === team.id);
  const name = teamName(team);
  const part = { part: "round_team", teamId: team.id, name } as const;
  return (
    // With timers, every row keeps room for the notes under the icons, so rows don't jump as notes come and go.
    <section className="review-roster-team" data-team={colours.get(team.id)} data-timers={timers ? "" : undefined}
      {...snapshotPart(part, `Replay: ${name} players`)}>
      <div className="review-roster-team-head">
        <h3><TeamName team={team} colours={colours} />{" "}<small title={info?.missing.side}>{sideName(info?.side)}</small></h3>
        {!loading && <AliveCount count={alive} />}
        {/* As on the board, the team's own camera shows at the end of its heading on hover. */}
        <PartCamera target={part} label={`${name} players`} className="review-roster-camera" />
      </div>
      {loading && <LoadingPlaceholder label={`Loading players for ${team.name?.trim() || "unknown team"}...`} variant="players" />}
      <ul className="review-roster-players" aria-label={`${name} players`}>
        {roster.map(({ player_id, name, agent, alive, health, abilities, missing }) => (
          <RosterPlayer key={player_id} name={name} agent={agent} alive={alive} health={health} abilities={abilities}
            missing={missing} carrier={carrier === player_id && alive !== false} stars={stars?.get(player_id)}
            timers={timers?.(player_id)} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Each player's ability timers at the moment shown: when a used charge comes back, fuel left and ultimate points, as the
 * service worked them out (D-061). Without the round's start there is no moment to show them at.
 */
function useAbilityTimers(states: AbilityStates | null | undefined, round: Round | undefined, seconds: number) {
  const timersAt = useMemo(() => indexAbilityStates(states), [states]);
  const start = round?.started_at ? timestampMicros(round.started_at) : NaN;
  const time = start + Math.round(seconds * 1_000_000);
  const byPlayer = useMemo(() => Number.isFinite(time) ? timersAt(time) : null, [timersAt, time]);
  if (!byPlayer?.size) return null;
  return (playerId: string): PlayerTimers | undefined => {
    const abilities = byPlayer.get(playerId);
    return abilities && { abilities, time, start };
  };
}

export function RoundRoster({ round, rounds, frame, teams, colours, seconds, hasSamples, loading, abilities, retry }: {
  round?: Round; rounds?: number; frame: RoundFrame; teams: Team[]; colours: TeamColours;
  seconds: number; hasSamples: boolean; loading: boolean; abilities?: AbilityStates | null; retry?: () => void;
}) {
  const timers = useAbilityTimers(abilities, round, seconds);
  const orderedTeams = useMemo(() => {
    const coach = teams.find(team => colours.get(team.id) === "coach");
    return coach ? [coach, ...teams.filter(team => team !== coach)] : teams;
  }, [colours, teams]);
  const { players, spike, alive, stars } = frame;
  const carrier = spike.kind === "carried" ? spike.playerId : null;
  const byTeam = rosterByTeam(players);

  return (
    <>
      <div className="review-roster-round">
        <div className="review-roster-round-top">
          <h2>{round ? <>Round {round.number}{rounds !== undefined && <>{" "}<small>of {rounds}</small></>}</> : "Round details"}</h2>
          {round && <RoundScore round={round} teams={orderedTeams} colours={colours} />}
        </div>
        {round && <RoundLine round={round} teams={orderedTeams} colours={colours} />}
        {spike.kind === "planted" && <p className="review-roster-plant" title={spike.site ? undefined : spike.siteReason ?? "The plant site could not be named."}>
          <SpikeIcon planted />{spike.site ? `Spike planted on ${spike.site}` : "Spike planted, site unknown"}
        </p>}
      </div>
      {round && !retry && orderedTeams.map(team => (
        <RosterTeam key={team.id} team={team} round={round} roster={byTeam.get(team.id) ?? []} colours={colours}
          carrier={carrier} alive={alive.get(team.id)} loading={loading} stars={stars} timers={timers} />
      ))}
      {round && retry && <div className="review-roster-error">
        <p className="form-error" role="alert">Round {round.number} didn't load.</p>
        <button type="button" className="button-quiet" onClick={retry}>Try again</button>
      </div>}
      {round && !retry && !loading && !players.length && <p className="review-roster-empty">
        {!hasSamples ? "Players not recorded" : round.started_at ? "No players yet" : "Round start not recorded"}
      </p>}
    </>
  );
}

/** The score after the round, the coach's team first, as the service counted it. */
function RoundScore({ round, teams, colours }: { round: Round; teams: Team[]; colours: TeamColours }) {
  const score = teams.map(team => ({
    team, won: round.score_after?.find(item => item.team_id === team.id)?.rounds_won,
  }));
  if (score.length !== 2 || score.some(({ won }) => won === undefined)) {
    return <span className="review-roster-score" title={round.missing.score_after}>Score unknown</span>;
  }
  return (
    <span className="review-roster-score">
      <small>Score after</small>
      {score.map(({ team, won }, at) => <b key={team.id} data-team={colours.get(team.id)} aria-hidden="true">
        {at ? <i /> : null}{won}
      </b>)}
      <span className="sr-only">Score after round {round.number}: {score.map(({ team, won }) => `${teamName(team)} ${won}`).join(", ")}</span>
    </span>
  );
}

/**
 * Who won the round, in two words, with how on hover. Each team's side is in its own heading. It says nothing about
 * buys or habits, so it never reads as the reason a round was won.
 */
function RoundLine({ round, teams, colours }: { round: Round; teams: Team[]; colours: TeamColours }) {
  const result = roundResult(round, teams);
  const how = [result.how.charAt(0).toUpperCase() + result.how.slice(1), result.title].filter(Boolean).join(". ");
  return (
    <ReviewTip as="p" className="review-roster-line" round={round.number} text={how}>
      {result.winner
        ? <><span className="review-roster-word" data-team={colours.get(result.winner.id)}>{teamName(result.winner)}</span> won</>
        : result.winnerLabel}
      <span className="sr-only">, {result.how}</span>
    </ReviewTip>
  );
}
