import { memo, useMemo, useState } from "react";
import type { components } from "../api/schema";
import { abilitiesWithoutRecord, agentAbilities } from "../map/abilities";
import { agentDisplayName } from "../map/catalog";
import type { RoundFrame } from "../map/frame";
import { agentPortraitUrl } from "../map/mapImages";
import { playerName, weaponName } from "../map/playerDisplay";
import { SpikeIcon } from "../map/SpikeIcon";
import { clockLabel } from "./roundClock";
import { sideWord } from "./roundHalves";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];
type Player = components["schemas"]["PlayerSample"];

// The match data names a side in its own codes. The roster reads them as the round halves do: only attack and defense
// mean something to a coach, and any other code shows as unknown rather than as the code.
function sideName(side?: string | null) {
  const word = sideWord(side);
  return word === "attack" ? "Attack" : word === "defense" ? "Defense" : "Side unknown";
}

// Replay names an ability from the same place as Utility: the agent's abilities in the installed game data, else in
// the bundled catalog.
function abilityName(id: string, abilities: ReturnType<typeof agentAbilities>) {
  const key = id.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const known = abilities.find(ability => ability.slot.toLowerCase() === key
    || ability.name.toLowerCase().replace(/[^a-z0-9]/g, "") === key);
  if (known) return known.name;
  switch (key) {
    case "grenade": return "C ability";
    case "ability1": return "Q ability";
    case "ability2": return "E ability";
    case "ultimate": return "Ultimate";
    default: return "Unknown ability";
  }
}

const RosterPlayer = memo(function RosterPlayer({ name, agent, alive, weapon, abilities, missing, carrier }: {
  name: Player["name"]; agent: Player["agent"]; alive: Player["alive"]; weapon: Player["weapon"];
  abilities: Player["abilities"]; missing: Player["missing"]; carrier: boolean;
}) {
  const displayAgent = agentDisplayName(agent);
  const portrait = agentPortraitUrl(agent);
  const [failedPortrait, setFailedPortrait] = useState<string>();
  const catalogAbilities = agentAbilities(agent);
  const recorded = abilities?.map(({ id, charges }) => ({ id, charges, label: abilityName(id, catalogAbilities) })) ?? [];
  // Without these, the recorded abilities would pass for all the player has.
  const withoutRecord = abilitiesWithoutRecord(agent, recorded.map(({ label }) => label));
  return (
    <li className="review-roster-player" data-dead={alive === false}>
      <span className="review-roster-portrait" aria-hidden="true">
        {portrait && portrait !== failedPortrait
          ? <img src={portrait} alt="" referrerPolicy="no-referrer" onError={() => setFailedPortrait(portrait)} />
          : (displayAgent || "?").slice(0, 2)}
      </span>
      <div className="review-roster-identity">
        <strong title={missing.name}>{playerName(name)}</strong>
        {carrier && <span className="review-spike-carrier" role="img" aria-label="Has the spike" title="Has the spike"><SpikeIcon /></span>}
        <span className="review-roster-meta">
          <span title={missing.agent}>{displayAgent || "Unknown agent"}</span>{" "}
          <span title={missing.alive}>{alive === false ? "Dead" : alive === true ? "Alive" : "Status unknown"}</span>
        </span>
        <small title={missing.weapon}>{weaponName(weapon)}</small>
      </div>
      {recorded.length ? (
        <ul className="review-abilities" aria-label={`Ability charges for ${playerName(name)}`}>
          {recorded.map(({ id, charges, label }) => {
            const remaining = `${charges ?? "unknown"} ${charges === 1 ? "charge" : "charges"} left`;
            return <li key={id} data-spent={charges === 0 || undefined} title={`${label}, ${remaining}`}>
              {label} <b>{charges ?? "unknown"}</b>
            </li>;
          })}
          {withoutRecord.length > 0 && (
            <li className="review-abilities-missing" title="The match data doesn't say how many charges are left">
              No record: {withoutRecord.join(", ")}
            </li>
          )}
        </ul>
      ) : <small title={missing.abilities}>{abilities === null ? "Abilities unavailable" : "No abilities recorded"}</small>}
    </li>
  );
});

export function RoundRoster({ round, frame, teams, colours, seconds, duration, hasSamples, loading }: {
  round?: Round; frame: RoundFrame; teams: Team[]; colours: TeamColours;
  seconds: number; duration: number | null; hasSamples: boolean; loading: boolean;
}) {
  const orderedTeams = useMemo(() => {
    const coach = teams.find(team => colours.get(team.id) === "coach");
    return coach ? [coach, ...teams.filter(team => team !== coach)] : teams;
  }, [colours, teams]);
  const { players, spike } = frame;
  const carrier = spike.kind === "carried" ? spike.playerId : null;
  const byTeam = new Map<string, Player[]>();
  for (const player of players) {
    const roster = byTeam.get(player.team_id);
    if (roster) roster.push(player);
    else byTeam.set(player.team_id, [player]);
  }

  return (
    <>
      <div className="review-side-head review-roster-heading">
        <h2>{round ? `Round ${round.number}` : "Round details"}</h2>
        {duration !== null && <span>{clockLabel(seconds)} of {clockLabel(duration)}</span>}
        {spike.kind === "planted" && <span className="review-roster-plant"><SpikeIcon />Spike planted</span>}
      </div>
      {round && orderedTeams.map(team => {
        const info = round.teams.find(item => item.team_id === team.id);
        return (
          <section className="review-roster-team" key={team.id} data-team={colours.get(team.id)}>
            <h3><TeamName team={team} colours={colours} />{" "}<small title={info?.missing.side}>{sideName(info?.side)}</small></h3>
            <ul aria-label={`${team.name?.trim() || "Unknown team"} players`}>
              {byTeam.get(team.id)?.map(({ player_id, name, agent, alive, weapon, abilities, missing }) => (
                <RosterPlayer key={player_id} name={name} agent={agent} alive={alive} weapon={weapon} abilities={abilities}
                  missing={missing} carrier={carrier === player_id && alive !== false} />
              ))}
            </ul>
          </section>
        );
      })}
      {round && !loading && !players.length && <p className="review-roster-empty">
        {hasSamples && round.started_at ? "No player details yet." : "Player details unavailable."}
      </p>}
    </>
  );
}
