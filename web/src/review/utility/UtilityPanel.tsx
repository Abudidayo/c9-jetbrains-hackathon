import type { CSSProperties, Ref } from "react";
import type { components } from "../../api/schema";
import { agentDisplayName, agentPortraitUrl } from "../../map";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { AbilityIcon } from "./AbilityIcon";
import { placeKey, placeOfUse, type Part, type PlaceUsage, type Side, type UtilityState, type UtilityStats } from "./useUtilityState";
import {
  countedOverLabel, countedOverText, filtersText, notUsedText, placeCountLabel, placeCountText, placeDetail, placeLabel, plural,
  timeCountText, timeText, usedText,
} from "./utilityText";
import { utilityView, type UtilityView } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];
type RoundRef = components["schemas"]["RoundRef"];
type Count = components["schemas"]["UtilityCount"];

export interface UtilityPanelProps {
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  watch: (roundNumber: number, seconds: number) => void;
  state: UtilityState;
}

const teamName = (team: Team) => team.name?.trim() || "Team unknown";
const playerName = (player: { name: string | null } | undefined) => player?.name?.trim() || "Unknown player";
// The feed can give an agent by its ID: it is named from the installed game data, and an unknown ID is never shown.
const agentName = (agent: string | null) => agentDisplayName(agent) ?? "Agent unknown";
// A face with no portrait shows the agent's first letters, or a question mark when the agent is unknown.
const agentInitials = (agent: string | null) => agentDisplayName(agent)?.slice(0, 2) ?? "?";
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

// A labelled row of choices, as the prototype's Heatmap filters are drawn.
function Choices<T extends string | null>({ name, label, options, value, choose }: {
  name: string; label: string; options: { value: T; label: string }[]; value: T; choose: (value: T) => void;
}) {
  return (
    <div className="utility-filter">
      <span aria-hidden="true">{name}</span>
      <div className="utility-seg" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option.label} type="button" aria-pressed={option.value === value}
            onClick={() => choose(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const initials = (team: Team) => team.name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("") || "?";

/**
 * Rounds and uses that are missing from the counts, and why. Nothing is left out without saying so. The side is the
 * one the answer was counted for, which differs from the one picked while the next answer loads.
 */
function notesFor(stats: UtilityStats, view: UtilityView) {
  const notes: string[] = [];
  const { player, ability } = view;
  const side = stats.filters.side;
  if (player?.rounds_without_inventory.length) {
    const rounds = player.rounds_without_inventory;
    notes.push(`Inventory not recorded in ${plural(rounds.length, "round")} (${roundList(rounds)}), so an ability not used there is unknown, not unused.`);
  }
  if (ability) {
    const uses = ability.row.uses;
    const noPosition = uses.filter((use) => !use.cast_position).length;
    if (noPosition) notes.push(`${plural(noPosition, "use")} with no recorded position ${noPosition === 1 ? "is" : "are"} not on the map.`);
    const untimed = ability.row.overall.uses_untimed;
    if (untimed) notes.push(`${plural(untimed, "use")} ${untimed === 1 ? "has" : "have"} no time, because the round did not record when the barriers dropped.`);
    if (!side) {
      const noSide = uses.filter((use) => !use.side).length;
      if (noSide) notes.push(`${plural(noSide, "use")} in rounds with no recorded side ${noSide === 1 ? "is" : "are"} counted only with both sides.`);
    }
  }
  // A player whose team is not confirmed has no face to pick, so their uses are noted for the whole game.
  const left = stats.excluded_uses.length;
  if (left) {
    const rounds = stats.excluded_use_rounds;
    notes.push(`${plural(left, "use")} left out because the player's team could not be confirmed (${rounds.length === 1 ? "round" : "rounds"} ${roundList(rounds)}).`);
  }
  const noTimeline = stats.excluded_rounds.filter((round) => round.reason === "no_timeline");
  if (noTimeline.length) {
    notes.push(`${noTimeline.length === 1 ? "Round" : "Rounds"} ${roundList(noTimeline)} left out: no recording of what happened.`);
  }
  const badTimes = stats.excluded_rounds.filter((round) => round.reason === "times_unusable");
  if (badTimes.length) {
    notes.push(`${badTimes.length === 1 ? "Round" : "Rounds"} ${roundList(badTimes)} left out: some event times were missing or out of order.`);
  }
  const noSide = stats.excluded_rounds.filter((round) => round.reason === "no_side" && round.team_id === view.teamId);
  if (noSide.length) {
    notes.push(`${noSide.length === 1 ? "Round" : "Rounds"} ${roundList(noSide)}: side not recorded, so not in the attack or defense counts.`);
  }
  return notes;
}

/** A place and the rounds with a use there, over the rounds of the ability's count where it is known. */
function PlaceRow({ place, count, kept, state }: {
  place: PlaceUsage; count: Count; kept: boolean; state: UtilityState;
}) {
  const key = placeKey(place);
  const used = place.rounds_used.length;
  const known = count.rounds_played.length - count.rounds_unknown.length;
  const label = placeLabel(place);
  const detail = placeDetail(place.status);
  const share = known ? Math.min(100, (used / known) * 100) : 0;
  return (
    <li>
      <button type="button" className="utility-place" aria-pressed={kept} data-pointed={state.pointedPlace === key || undefined}
        aria-label={`${label}${detail ? ` (${detail})` : ""}: ${placeCountLabel(place, count)}`}
        title={`${plural(place.use_count, "use")} in ${plural(used, "round")}`}
        onClick={() => state.setKeptPlace(kept ? undefined : key)}
        onPointerEnter={() => state.setPointedPlace(key)} onPointerLeave={() => state.setPointedPlace(undefined)}
        onFocus={() => state.setPointedPlace(key)} onBlur={() => state.setPointedPlace(undefined)}>
        <span className="utility-place-name">{label}{detail && <small>{detail}</small>}</span>
        <span className="utility-bar" aria-hidden="true"><i style={{ width: `${share}%` } as CSSProperties} /></span>
        <em>{placeCountText(place, count)}</em>
      </button>
    </li>
  );
}

/** The kept place's rounds, each a way into the Replay a moment before the use. */
function KeptPlace({ view, watch }: { view: UtilityView; watch: UtilityPanelProps["watch"] }) {
  const ability = view.ability;
  const place = ability?.row.overall.places.find((item) => placeKey(item) === view.keptPlace);
  if (!ability || !place) return null;
  const uses = ability.row.uses.filter((use) => placeOfUse(use) === view.keptPlace);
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

export function UtilityPanel({ ref, coachTeam, opponentTeam, watch, state, inert }: UtilityPanelProps & {
  ref?: Ref<HTMLElement>; inert?: boolean;
}) {
  const teams = [coachTeam, opponentTeam].filter((team): team is Team => Boolean(team));
  const { stats: result, shown: stats, side, part } = state;

  // The opponent first: the team a coach scouts.
  const view = stats ? utilityView(stats, state, opponentTeam?.id ?? coachTeam?.id) : undefined;

  // A new filter answers for the team, player and ability on screen, also when they were a first choice, not a click.
  function keepShown() {
    if (!view) return;
    state.keepChoices({
      teamId: view.teamId,
      player: view.player && { playerId: view.player.player_id, agent: view.player.agent },
      abilityId: view.ability?.row.ability_id,
    });
  }
  const filters = (
    <div className="utility-filters">
      <Choices name="Side" label="Side" options={sides} value={side}
        choose={(next) => { keepShown(); state.setSide(next); }} />
      <Choices name="Part" label="Part of the round" options={parts} value={part}
        choose={(next) => { keepShown(); state.setPart(next); }} />
    </div>
  );
  let body;
  if (result.error) body = <p role="alert">{result.error.message}</p>;
  else if (!stats || !view) body = <p role="status">Loading ability uses...</p>;
  else {
    // While the next answer loads, the last one stays, dimmed, and says which filters its numbers are for.
    const { side: shownSide, part: shownPart } = stats.filters;
    body = (
      <>
        {state.stale && (
          <p role="status" className="utility-loading">
            Loading the new counts. Until then, these are for {filtersText(shownSide, shownPart)}.
          </p>
        )}
        <div className="utility-shown" data-stale={state.stale || undefined}>
          <UtilityBody stats={stats} view={view} state={state} watch={watch} />
        </div>
      </>
    );
  }

  return (
    <section ref={ref} className="utility-panel" aria-label="Utility" aria-busy={result.loading} inert={inert}>
      <div className="utility-teams" role="group" aria-label="Team">
        {teams.map((team) => (
          <button key={team.id} type="button" aria-pressed={team.id === view?.teamId}
            data-team={team.id === coachTeam?.id ? "coach" : "opponent"}
            onClick={() => state.setTeamId(team.id)}>
            <span className="review-monogram" aria-hidden="true">{initials(team)}</span>{teamName(team)}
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
  const notes = notesFor(stats, view);
  const notesList = notes.length > 0 && <ul className="utility-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>;
  // With rounds left out, what has no record here may still be recorded in them, as Replay shows.
  const scope = stats.excluded_rounds.length ? "the rounds counted" : "this game";
  // A team can have no player left to pick because their uses were left out, so the notes say what and why.
  if (!players.length) {
    return (
      <>
        <p className="utility-muted">No player of this team was recorded in {scope}.</p>
        {notesList}
      </>
    );
  }
  // Every word next to a number is for the filters the answer was counted for.
  const { side, part } = stats.filters;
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
                {portrait ? <img src={portrait} alt="" /> : <span aria-hidden="true">{agentInitials(item.agent)}</span>}
              </button>
            );
          })}
        </div>
        {abilities.length > 0 && (
          <div className="utility-abilities" role="group" aria-label="Abilities">
            {abilities.map((item) => {
              const on = item === ability;
              return (
                <button key={item.row.ability_id} type="button" className="utility-ability" aria-pressed={on}
                  aria-label={`${item.info.name}, ${countedOverLabel(item.row.overall)}`}
                  onClick={() => state.setAbilityId(item.row.ability_id)}>
                  <AbilityIcon info={item.info} />
                  <span>{item.info.name}</span>
                  <em>{countedOverText(item.row.overall)}</em>
                </button>
              );
            })}
          </div>
        )}
        {view.playerNotFound && player && (
          <p className="utility-muted">The player picked has no record here, so {playerName(player)} is shown.</p>
        )}
        {view.abilityNotFound && ability && (
          <p className="utility-muted">
            {view.abilityNotFound} has no record for {playerName(player)} here, so {ability.info.name} is shown.
          </p>
        )}
        {view.withoutRecord.length > 0 && (
          <p className="utility-muted utility-unrecorded">
            {view.withoutRecord.join(", ")}: no record in {scope}, so not known whether {view.withoutRecord.length === 1 ? "it was" : "they were"} used.
          </p>
        )}
      </div>

      {!ability || !overall ? (
        <>
          <p className="utility-muted">No ability of {playerName(player)} was recorded in {scope}.</p>
          {notesList}
        </>
      ) : (
        <>
          <div className="utility-name">
            <h3><AbilityIcon info={ability.info} />{agentName(ability.row.agent)} {ability.info.name}</h3>
            <p>
              {usedText(playerName(player), overall, side, part)}
              {time && <>, <span title="Time after the barriers dropped">{timeText(time)}</span> ({timeCountText(time)})</>}.
            </p>
          </div>
          {notesList}

          <h4 className="utility-hd" id="utility-where">Where</h4>
          {overall.places.length ? (
            <ul className="utility-places" aria-labelledby="utility-where">
              {overall.places.map((place) => (
                <PlaceRow key={placeKey(place)} place={place} count={overall}
                  kept={view.keptPlace === placeKey(place)} state={state} />
              ))}
            </ul>
          ) : (
            <p className="utility-muted">{notUsedText(overall, side, part)}</p>
          )}
          {view.keptPlace
            ? <KeptPlace view={view} watch={watch} />
            : overall.places.length > 0 && (
              <p className="utility-muted utility-hint">Point at a place to see only those on the map. Click to keep it.</p>
            )}
          <p className="utility-muted utility-rule">{stats.place_rule.summary}</p>
        </>
      )}
    </>
  );
}
