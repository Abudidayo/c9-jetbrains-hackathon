import { memo, useMemo, useState } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import type { components } from "../api/schema";
import { abilityInfo, agentAbilities, isStars, type AbilityInfo } from "../map/abilities";
import { agentDisplayName } from "../map/catalog";
import type { RoundFrame, StarUses, TeamAlive } from "../map/frame";
import { agentPortraitUrl } from "../map/mapImages";
import { playerName } from "../map/playerDisplay";
import { SpikeIcon } from "../map/SpikeIcon";
import { clockLabel } from "./roundClock";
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
 * A living player's health at this moment: the last value the match data reported at or before it. The data reports
 * health only when it changes, so between two reports it stays at the last one and is never estimated. Unknown health
 * says so, never 0. A dead player shows none.
 */
function Health({ health, alive, missing }: { health: Player["health"]; alive: Player["alive"]; missing: Player["missing"] }) {
  if (alive === false) return null;
  const known = typeof health === "number";
  const title = known
    ? `${health} health, the last value reported at or before this moment. Health between two reports is not estimated.`
    : missing.health ?? "The player's health was not recorded.";
  return <> · <span className="review-roster-health" data-unknown={known ? undefined : true} title={title}>
    {known ? `${health} HP` : "HP unknown"}
  </span></>;
}

// As on the prototype, the row names the agent only; the weapon is not shown.
const RosterPlayer = memo(function RosterPlayer({ name, agent, alive, health, abilities, missing, carrier, stars }: {
  name: Player["name"]; agent: Player["agent"]; alive: Player["alive"]; health: Player["health"];
  abilities: Player["abilities"]; missing: Player["missing"]; carrier: boolean; stars?: StarUses;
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
    <li className="review-roster-player" data-dead={alive === false} data-carrier={carrier || undefined}>
      <span className="review-roster-portrait" aria-hidden="true">
        {portrait && portrait !== failedPortrait
          ? <img src={portrait} alt="" referrerPolicy="no-referrer" onError={() => setFailedPortrait(portrait)} />
          : (displayAgent || "?").slice(0, 2)}
      </span>
      <div className="review-roster-identity">
        <strong title={missing.name}>{playerName(name)}</strong>{" "}
        {carrier && <span className="review-spike-carrier" role="img" aria-label="Has the spike" title="Has the spike"><SpikeIcon /></span>}
        {alive !== null && <span className="sr-only">{alive ? "Alive" : "Dead"}</span>}
        <small>
          <span title={missing.agent}>{displayAgent || "Unknown agent"}</span>
          {alive === null && <>, <span title={missing.alive}>status unknown</span></>}
          <Health health={health} alive={alive} missing={missing} />
        </small>
      </div>
      {shown.length ? (
        <ul className="review-abilities" aria-label={`Abilities of ${playerName(name)}`}>
          {shown.map(ability => {
            const { id, info, left } = ability;
            // Astra's stars show every count left, and beside them how many she placed this round.
            const starItem = isStars(id);
            const badge = left === null ? "?" : starItem || left > 1 ? left : undefined;
            const text = starItem ? starsText(left, stars) : `${info.name}, ${leftText(ability)}`;
            return (
              <li key={id} title={text} data-left={left === null ? "unknown" : left > 0}
                data-ultimate={info.slot === "Ultimate" || undefined} data-stars={starItem || undefined}>
                <AbilityIcon info={info} letters />
                {badge !== undefined && <b aria-hidden="true">{badge}</b>}
                {starItem && <small aria-hidden="true">{placedNote(stars)}</small>}
                <span className="sr-only">{text}</span>
              </li>
            );
          })}
        </ul>
      ) : <small title={missing.abilities}>{abilities === null ? "Abilities unavailable" : "No abilities recorded"}</small>}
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
      <span aria-hidden="true">{count.alive ?? "?"} alive</span>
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
export function RosterTeam({ team, round, roster, colours, carrier, alive, loading, stars }: {
  team: Team; round: Round; roster: Player[]; colours: TeamColours; carrier: string | null; alive?: TeamAlive;
  loading: boolean; stars?: RoundFrame["stars"];
}) {
  const info = round.teams.find(item => item.team_id === team.id);
  const name = teamName(team);
  const part = { part: "round_team", teamId: team.id, name } as const;
  return (
    <section className="review-roster-team" data-team={colours.get(team.id)}
      {...snapshotPart(part, `Replay: ${name} players`)}>
      <div className="review-roster-team-head">
        <h3><TeamName team={team} colours={colours} />{" "}<small title={info?.missing.side}>{sideName(info?.side)}</small></h3>
        {!loading && <AliveCount count={alive} />}
        {/* As on the board, the team's own camera shows at the end of its heading on hover. */}
        <PartCamera target={part} label={`${name} players`} className="review-roster-camera" />
      </div>
      {loading && <LoadingPlaceholder label={`Loading players for ${team.name?.trim() || "unknown team"}...`} variant="players" />}
      <ul aria-label={`${name} players`}>
        {roster.map(({ player_id, name, agent, alive, health, abilities, missing }) => (
          <RosterPlayer key={player_id} name={name} agent={agent} alive={alive} health={health} abilities={abilities}
            missing={missing} carrier={carrier === player_id && alive !== false} stars={stars?.get(player_id)} />
        ))}
      </ul>
    </section>
  );
}

export function RoundRoster({ round, frame, teams, colours, seconds, duration, hasSamples, loading }: {
  round?: Round; frame: RoundFrame; teams: Team[]; colours: TeamColours;
  seconds: number; duration: number | null; hasSamples: boolean; loading: boolean;
}) {
  const orderedTeams = useMemo(() => {
    const coach = teams.find(team => colours.get(team.id) === "coach");
    return coach ? [coach, ...teams.filter(team => team !== coach)] : teams;
  }, [colours, teams]);
  const { players, spike, alive, stars } = frame;
  const carrier = spike.kind === "carried" ? spike.playerId : null;
  const byTeam = rosterByTeam(players);

  return (
    <>
      <div className="review-side-head review-roster-heading">
        <h2>{round ? `Round ${round.number}` : "Round details"}</h2>
        {duration !== null && <span>{clockLabel(seconds)} of {clockLabel(duration)}</span>}
        {spike.kind === "planted" && <span className="review-roster-plant" title={spike.site ? undefined : spike.siteReason ?? "The plant site could not be named."}>
          <SpikeIcon planted />{spike.site ? `Planted, ${spike.site}` : "Planted, site unknown"}
        </span>}
      </div>
      {round && orderedTeams.map(team => (
        <RosterTeam key={team.id} team={team} round={round} roster={byTeam.get(team.id) ?? []} colours={colours}
          carrier={carrier} alive={alive.get(team.id)} loading={loading} stars={stars} />
      ))}
      {round && !loading && !players.length && <p className="review-roster-empty">
        {hasSamples && round.started_at ? "No player details yet." : "Player details unavailable."}
      </p>}
    </>
  );
}
