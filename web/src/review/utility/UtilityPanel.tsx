import type { CSSProperties } from "react";
import type { components } from "../../api/schema";
import { agentPortraitUrl } from "../../map";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { AbilityIcon } from "./AbilityIcon";
import { placeKey, placeOfUse, type Part, type PlaceUsage, type Side, type UtilityState, type UtilityStats } from "./useUtilityState";
import { countedOverText, placeLabel, plural, sideWord, timeText, usedText } from "./utilityText";
import { utilityView, type UtilityView } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];
type RoundRef = components["schemas"]["RoundRef"];

export interface UtilityPanelProps {
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  watch: (roundNumber: number, seconds: number) => void;
  state: UtilityState;
}

const teamName = (team: Team) => team.name?.trim() || "Team unknown";
const playerName = (player: { name: string | null } | undefined) => player?.name?.trim() || "Unknown player";
const agentName = (agent: string | null) => agent?.trim() || "Agent unknown";
const roundList = (rounds: RoundRef[]) => rounds.map((round) => round.round_number).join(", ");

const sides: { value: Side | null; label: string }[] = [
  { value: null, label: "Both sides" },
  { value: "attacker", label: "Attack" },
  { value: "defender", label: "Defense" },
];
const parts: { value: Part | null; label: string }[] = [
  { value: null, label: "Whole round" },
  { value: "before_plant", label: "Before plant" },
  { value: "after_plant", label: "After plant" },
];

function Choices<T extends string | null>({ label, options, value, choose }: {
  label: string; options: { value: T; label: string }[]; value: T; choose: (value: T) => void;
}) {
  return (
    <div className="utility-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.label} type="button" aria-pressed={option.value === value}
          onClick={() => choose(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Rounds and uses that are missing from the counts, and why. Nothing is left out without saying so. */
function notesFor(stats: UtilityStats, view: UtilityView, side: Side | null) {
  const notes: string[] = [];
  const { player, ability } = view;
  if (player?.rounds_without_inventory.length) {
    const rounds = player.rounds_without_inventory;
    notes.push(`Inventory not recorded in ${plural(rounds.length, "round")} (${roundList(rounds)}), so an ability not used there is unknown, not unused.`);
  }
  if (ability) {
    const uses = ability.row.uses;
    const noPosition = uses.filter((use) => !use.cast_position).length;
    if (noPosition) notes.push(`${plural(noPosition, "use")} with no recorded position ${noPosition === 1 ? "is" : "are"} not on the map.`);
    const untimed = ability.row.overall.usual_time?.uses_untimed ?? 0;
    if (untimed) notes.push(`${plural(untimed, "use")} ${untimed === 1 ? "has" : "have"} no time, because the round did not record when the barriers dropped.`);
    if (!side) {
      const noSide = uses.filter((use) => !use.side).length;
      if (noSide) notes.push(`${plural(noSide, "use")} in rounds with no recorded side ${noSide === 1 ? "is" : "are"} counted only with both sides.`);
    }
    const left = stats.excluded_uses.filter((use) => use.player_id === ability.row.player_id && use.ability_id === ability.row.ability_id);
    if (left.length) notes.push(`${plural(left.length, "use")} left out because the player's team could not be confirmed.`);
  }
  const noTimeline = stats.excluded_rounds.filter((round) => round.reason === "no_timeline");
  if (noTimeline.length) {
    notes.push(`${noTimeline.length === 1 ? "Round" : "Rounds"} ${roundList(noTimeline)} left out: no recording of what happened.`);
  }
  const noSide = stats.excluded_rounds.filter((round) => round.reason === "no_side" && round.team_id === view.teamId);
  if (noSide.length) {
    notes.push(`${noSide.length === 1 ? "Round" : "Rounds"} ${roundList(noSide)}: side not recorded, so not in the attack or defense counts.`);
  }
  return notes;
}

function PlaceRow({ place, playedCount, state }: { place: PlaceUsage; playedCount: number; state: UtilityState }) {
  const key = placeKey(place);
  const used = place.rounds_used.length;
  const kept = state.keptPlace === key;
  const label = placeLabel(place);
  const detail = place.status === "elsewhere" ? "no named place near" : place.status === "unknown" ? "no position" : undefined;
  const share = playedCount ? Math.min(100, (used / playedCount) * 100) : 0;
  return (
    <li>
      <button type="button" className="utility-place" aria-pressed={kept} data-pointed={state.pointedPlace === key || undefined}
        aria-label={`${label}: used here in ${used} of ${playedCount} rounds, ${plural(place.use_count, "use")}`}
        title={`${plural(place.use_count, "use")} in ${plural(used, "round")}`}
        onClick={() => state.setKeptPlace(kept ? undefined : key)}
        onPointerEnter={() => state.setPointedPlace(key)} onPointerLeave={() => state.setPointedPlace(undefined)}
        onFocus={() => state.setPointedPlace(key)} onBlur={() => state.setPointedPlace(undefined)}>
        <span className="utility-place-name">{label}{detail && <small>{detail}</small>}</span>
        <span className="utility-bar" aria-hidden="true"><i style={{ width: `${share}%` } as CSSProperties} /></span>
        <em>{used} of {playedCount}</em>
      </button>
    </li>
  );
}

/** The kept place's rounds, each a way into the Replay a moment before the use. */
function KeptPlace({ view, state, watch }: { view: UtilityView; state: UtilityState; watch: UtilityPanelProps["watch"] }) {
  const ability = view.ability;
  const place = ability?.row.overall.places.find((item) => placeKey(item) === state.keptPlace);
  if (!ability || !place) return null;
  const uses = ability.row.uses.filter((use) => placeOfUse(use) === state.keptPlace);
  const firstUse = new Map<number, number>();
  for (const use of uses) if (!firstUse.has(use.round_number)) firstUse.set(use.round_number, use.seconds);
  return (
    <section className="utility-kept" aria-labelledby="utility-kept-title">
      <h4 id="utility-kept-title" className="utility-hd">{placeLabel(place)} - {plural(place.rounds_used.length, "round")}</h4>
      <div className="utility-chips">
        {[...firstUse].map(([round, seconds]) => (
          <button key={round} type="button" className="utility-chip" aria-label={`Watch round ${round} in the Replay`}
            title={`Watch round ${round}`} onClick={() => watch(round, Math.max(0, seconds - watchLeadSeconds))}>
            R{round}
          </button>
        ))}
      </div>
    </section>
  );
}

export function UtilityPanel({ coachTeam, opponentTeam, watch, state }: UtilityPanelProps) {
  const teams = [coachTeam, opponentTeam].filter((team): team is Team => Boolean(team));
  const { stats: result, shown: stats, side, part } = state;

  const filters = (
    <div className="utility-filters">
      <Choices label="Side" options={sides} value={side} choose={state.setSide} />
      <Choices label="Part of the round" options={parts} value={part} choose={state.setPart} />
    </div>
  );

  // The opponent first: the team a coach scouts.
  const view = stats ? utilityView(stats, state, opponentTeam?.id ?? coachTeam?.id) : undefined;
  let body;
  if (result.error) body = <p role="alert">{result.error.message}</p>;
  else if (!stats || !view) body = <p role="status">Loading ability uses...</p>;
  else body = <UtilityBody stats={stats} view={view} state={state} watch={watch} />;

  return (
    <section className="utility-panel" aria-label="Utility" aria-busy={result.loading}>
      <div className="utility-teams" role="group" aria-label="Team">
        {teams.map((team) => (
          <button key={team.id} type="button" aria-pressed={team.id === view?.teamId}
            data-team={team.id === coachTeam?.id ? "coach" : "opponent"}
            onClick={() => state.setTeamId(team.id)}>
            {teamName(team)}
          </button>
        ))}
      </div>
      {filters}
      {body}
    </section>
  );
}

function UtilityBody({ stats, view, state, watch }: {
  stats: UtilityStats; view: UtilityView; state: UtilityState; watch: UtilityPanelProps["watch"];
}) {
  const { players, player, abilities, ability } = view;
  if (!players.length) return <p className="utility-muted">No player of this team was recorded in this game.</p>;
  const notes = notesFor(stats, view, state.side);
  const overall = ability?.row.overall;
  const time = overall?.usual_time;

  return (
    <>
      <div className="utility-pick">
        <div className="utility-faces" role="group" aria-label="Players">
          {players.map((item) => {
            const portrait = agentPortraitUrl(item.agent);
            const on = item === player;
            const name = `${playerName(item)}, ${agentName(item.agent)}`;
            return (
              <button key={`${item.player_id}|${item.agent}`} type="button" className="utility-face" aria-pressed={on}
                aria-label={name} title={name}
                onClick={() => state.setPlayer({ playerId: item.player_id, agent: item.agent })}>
                {portrait ? <img src={portrait} alt="" /> : <span aria-hidden="true">{agentName(item.agent).slice(0, 2)}</span>}
              </button>
            );
          })}
        </div>
        {abilities.length > 0 && (
          <div className="utility-abilities" role="group" aria-label="Abilities">
            {abilities.map((item) => {
              const on = item === ability;
              const counted = countedOverText(item.row.overall);
              return (
                <button key={item.row.ability_id} type="button" className="utility-ability" aria-pressed={on}
                  aria-label={`${item.info.name}, ${counted === "No rounds" ? "no rounds to count over" : `used in ${counted} rounds`}`}
                  onClick={() => state.setAbilityId(item.row.ability_id)}>
                  <AbilityIcon info={item.info} />
                  <span>{item.info.name}</span>
                  <em>{counted}</em>
                </button>
              );
            })}
          </div>
        )}
        {view.withoutRecord.length > 0 && (
          <p className="utility-muted utility-unrecorded">
            {view.withoutRecord.join(", ")}: no record in this game, so not known whether {view.withoutRecord.length === 1 ? "it was" : "they were"} used.
          </p>
        )}
      </div>

      {!ability || !overall ? (
        <p className="utility-muted">No ability of {playerName(player)} was recorded in this game.</p>
      ) : (
        <>
          <div className="utility-name">
            <h3><AbilityIcon info={ability.info} />{agentName(ability.row.agent)} {ability.info.name}</h3>
            <p>
              {usedText(playerName(player), overall, state.side, state.part)}
              {time && <>, <span title="Time after the barriers dropped">{timeText(time)}</span></>}.
            </p>
          </div>
          {notes.length > 0 && <ul className="utility-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}

          <h4 className="utility-hd" id="utility-where">Where</h4>
          {overall.places.length ? (
            <ul className="utility-places" aria-labelledby="utility-where">
              {overall.places.map((place) => (
                <PlaceRow key={placeKey(place)} place={place} playedCount={overall.rounds_played.length} state={state} />
              ))}
            </ul>
          ) : (
            <p className="utility-muted">
              {overall.rounds_played.length
                ? `Not used in these ${plural(overall.rounds_played.length, "round")}${state.side ? ` on ${sideWord[state.side]}` : ""}.`
                : "No rounds to count over."}
            </p>
          )}
          {state.keptPlace && overall.places.some((place) => placeKey(place) === state.keptPlace)
            ? <KeptPlace view={view} state={state} watch={watch} />
            : overall.places.length > 0 && (
              <p className="utility-muted utility-hint">Point at a place to see only those on the map. Click to keep it.</p>
            )}
          <p className="utility-muted utility-rule">{stats.place_rule.summary}</p>
        </>
      )}
    </>
  );
}
