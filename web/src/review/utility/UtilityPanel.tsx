import type { CSSProperties, Ref } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { agentDisplayName, agentPortraitUrl } from "../../map";
import { isPlacedFromAfar } from "../../map/abilities";
import { abilityKeyLetter, abilityStyle } from "../../map/mapTheme";
import { TeamLogo } from "../../teams/TeamLogo";
import { snapshotPart } from "../snapshot/snapshotParts";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { AbilityIcon } from "./AbilityIcon";
import { placeKey, placeOfUse, type Part, type PlaceUsage, type Side, type UtilityState, type UtilityStats } from "./useUtilityState";
import {
  countedOverLabel, countedOverText, filtersText, notUsedText, placeCountLabel, placeCountText, placeDetail, placeLabel, playerName,
  plural, timeCountText, timeText, usedText, utilityNotes,
} from "./utilityText";
import { utilityView, type UtilityView } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];
type Count = components["schemas"]["UtilityCount"];

export interface UtilityPanelProps {
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  watch: (roundNumber: number, seconds: number) => void;
  state: UtilityState;
}

const teamName = (team: Team) => team.name?.trim() || "Team unknown";
// The feed can give an agent by its ID: it is named from the installed game data, and an unknown ID is never shown.
const agentName = (agent: string | null) => agentDisplayName(agent) ?? "Agent unknown";
// A face with no portrait shows the agent's first letters, or a question mark when the agent is unknown.
const agentInitials = (agent: string | null) => agentDisplayName(agent)?.slice(0, 2) ?? "?";

// One side at a time, never both: the choice is attack or defense.
const sides: { value: Side; label: string }[] = [
  { value: "attacker", label: "Attack" },
  { value: "defender", label: "Defense" },
];
const parts: { value: Part | null; label: string }[] = [
  { value: null, label: "Whole round" },
  { value: "before_plant", label: "Before the plant" },
  { value: "after_plant", label: "After the plant" },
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

/** A place and the rounds with a use there, over the rounds of the ability's count where it is known. */
function PlaceRow({ place, count, kept, afar, state }: {
  place: PlaceUsage; count: Count; kept: boolean; afar: boolean; state: UtilityState;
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
        aria-label={`${label}${detail ? ` (${detail})` : ""}: ${placeCountLabel(place, count, afar)}`}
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

/** What the camera calls the Utility panel's two parts while picking. */
const UTILITY_CHOICE_LABEL = "Utility: team, player and ability";
const UTILITY_PLACES_LABEL = "Utility: places and uses";

/**
 * The top of the Utility panel, laid out as on the board (Lineups): the players' faces first, then the abilities. The
 * board has no team or side choice there, so the team is two small logo tiles at the end of the faces' row, and the
 * side and part of the round are filter rows under the abilities, as the Heatmap board puts its filters under its
 * player tiles. Its parts are the panel's and the camera's, so a snapshot of the choice is drawn by the same code.
 * `onFilter` runs before a filter changes.
 */
export function UtilityChoice({ coachTeam, opponentTeam, state, view, onFilter }: {
  coachTeam: Team | undefined; opponentTeam: Team | undefined; state: UtilityState; view: UtilityView | undefined;
  onFilter?: () => void;
}) {
  const teams = [coachTeam, opponentTeam].filter((team): team is Team => Boolean(team));
  const { stats: result, shown: stats, side, part } = state;
  const ready = !result.error && stats && view;
  let body;
  if (result.error) body = <p role="alert">{result.error.message}</p>;
  else if (!stats || !view) body = <LoadingPlaceholder label="Loading ability uses..." variant="rows" />;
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
          <UtilityPick stats={stats} view={view} state={state} />
        </div>
      </>
    );
  }
  return (
    <>
      <div className="utility-who">
        {ready && view.players.length > 0 && (
          <div className="utility-shown" data-stale={state.stale || undefined}>
            <UtilityFaces view={view} state={state} />
          </div>
        )}
        <div className="utility-teams" role="group" aria-label="Team">
          {teams.map((team) => (
            <button key={team.id} type="button" aria-pressed={team.id === view?.teamId}
              data-team={team.id === coachTeam?.id ? "coach" : "opponent"} aria-label={teamName(team)}
              title={teamName(team)} onClick={() => state.setTeamId(team.id)}>
              <TeamLogo name={team.name} className="review-monogram" />
            </button>
          ))}
        </div>
      </div>
      {body}
      <div className="utility-filters">
        <Choices name="Side" label="Side" options={sides} value={side}
          choose={(next) => { onFilter?.(); state.setSide(next); }} />
        <Choices name="Part" label="Part of the round" options={parts} value={part}
          choose={(next) => { onFilter?.(); state.setPart(next); }} />
      </div>
    </>
  );
}

export function UtilityPanel({ ref, coachTeam, opponentTeam, watch, state, inert }: UtilityPanelProps & {
  ref?: Ref<HTMLElement>; inert?: boolean;
}) {
  const { stats: result, shown: stats } = state;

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
  // Each part can be taken with the camera once there is something in it to show.
  const shown = !result.error && stats && view;

  return (
    <section ref={ref} className="utility-panel" aria-label="Utility" aria-busy={result.loading} inert={inert}>
      <div className="utility-part" {...(shown ? snapshotPart({ part: "utility_choice" }, UTILITY_CHOICE_LABEL) : {})}>
        <UtilityChoice coachTeam={coachTeam} opponentTeam={opponentTeam} state={state} view={view} onFilter={keepShown} />
      </div>
      {shown && view.players.length > 0 && (
        <div className="utility-part utility-shown" data-stale={state.stale || undefined}
          {...snapshotPart({ part: "utility_places" }, UTILITY_PLACES_LABEL)}>
          <UtilityPlaces stats={stats} view={view} state={state} watch={watch} />
        </div>
      )}
    </section>
  );
}

function scopeOf(stats: UtilityStats) {
  // With rounds left out, what has no record here may still be recorded in them, as Replay shows.
  return stats.excluded_rounds.length ? "the rounds counted" : "this game";
}

function NotesList({ notes }: { notes: string[] }) {
  return notes.length > 0 ? <ul className="utility-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul> : null;
}

/** The players' faces, each a choice. */
function UtilityFaces({ view, state }: { view: UtilityView; state: UtilityState }) {
  const { players, player } = view;
  return (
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
  );
}

/** The chosen player's abilities, each a choice, with what has no record. */
function UtilityPick({ stats, view, state }: { stats: UtilityStats; view: UtilityView; state: UtilityState }) {
  const { players, player, abilities, ability } = view;
  const scope = scopeOf(stats);
  // A team can have no player left to pick because their uses were left out, so the notes say what and why.
  if (!players.length) {
    return (
      <>
        <p className="utility-muted">No player of this team was recorded in {scope}.</p>
        <NotesList notes={utilityNotes(stats, view)} />
      </>
    );
  }
  return (
    <div className="utility-pick">
      {abilities.length > 0 && (
        <div className="utility-abilities" role="group" aria-label="Abilities">
          {abilities.map((item) => {
            const on = item === ability;
            return (
              <button key={item.row.ability_id} type="button" className="utility-ability" aria-pressed={on}
                style={abilityStyle(item.info.slot)}
                aria-label={`${item.info.name}, ${countedOverLabel(item.row.overall, view.sideUnknown)}`}
                onClick={() => state.setAbilityId(item.row.ability_id)}>
                <span className="utility-swatch"><AbilityIcon info={item.info} letters /></span>
                <span>{item.info.name}</span>
                <b aria-hidden="true">{abilityKeyLetter(item.info.slot)}</b>
                <em>{countedOverText(item.row.overall, view.sideUnknown)}</em>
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
  );
}

/**
 * The ability picked: how often it was used, and where, each place a choice, with the kept place's rounds. A snapshot
 * of the places is drawn by the same code.
 */
export function UtilityPlaces({ stats, view, state, watch }: {
  stats: UtilityStats; view: UtilityView; state: UtilityState; watch: UtilityPanelProps["watch"];
}) {
  const { player, ability } = view;
  const notes = utilityNotes(stats, view);
  const scope = scopeOf(stats);
  // Every word next to a number is for the filters the answer was counted for.
  const { side, part } = stats.filters;
  const overall = ability?.row.overall;
  const time = overall?.usual_time;
  // Utility placed from afar acted somewhere the feed does not record, so its places are only where the player stood.
  const afar = ability ? isPlacedFromAfar(ability.row.ability_id) : false;

  if (!ability || !overall) {
    return (
      <>
        <p className="utility-muted">No ability of {playerName(player)} was recorded in {scope}.</p>
        <NotesList notes={notes} />
      </>
    );
  }
  return (
    <>
      <div className="utility-name">
        <h3>
          <span className="utility-swatch" style={abilityStyle(ability.info.slot)}><AbilityIcon info={ability.info} letters /></span>
          {agentName(ability.row.agent)} {ability.info.name}
        </h3>
        <p>
          {usedText(playerName(player), overall, side, part, view.sideUnknown)}
          {time && <>, <span title="Time after the barriers dropped">{timeText(time)}</span> ({timeCountText(time)})</>}.
        </p>
      </div>
      <NotesList notes={notes} />

      <h4 className="utility-hd" id="utility-where">Where</h4>
      {afar && (
        <p className="utility-muted utility-afar">
          {ability.info.name} is placed from afar and where is not in the data. These are the places {playerName(player)} stood
          to cast it.
        </p>
      )}
      {overall.places.length ? (
        <ul className="utility-places" aria-labelledby="utility-where">
          {overall.places.map((place) => (
            <PlaceRow key={placeKey(place)} place={place} count={overall}
              kept={view.keptPlace === placeKey(place)} afar={afar} state={state} />
          ))}
        </ul>
      ) : (
        <p className="utility-muted">{notUsedText(overall, side, part, view.sideUnknown)}</p>
      )}
      {view.keptPlace
        ? <KeptPlace view={view} watch={watch} />
        : overall.places.length > 0 && (
          <p className="utility-muted utility-hint">Point at a place to see only those on the map. Click to keep it.</p>
        )}
      <p className="utility-muted utility-rule">{stats.place_rule.summary}</p>
    </>
  );
}
