import { useContext, useEffect, useRef, useState } from "react";
import { getRound } from "../../api/client";
import type { components } from "../../api/schema";
import { agentDisplayName, agentPortraitUrl, getMapByName, MapView, type MapLayer } from "../../map";
import { AppearanceContext, iconScale } from "../../map/appearance";
import { indexRound, type Timeline } from "../../map/frame";
import { playerName } from "../../map/playerDisplay";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { clockLabel, roundDuration } from "../roundClock";
import { buildDuelsGrid } from "./duelsGrid";
import type { StatsState } from "./useStatsState";

type Game = components["schemas"]["Game"];
type Round = components["schemas"]["Round"];
type Colour = "coach" | "opponent";

// A killer's face has the size of a Utility mark: the prototype's 30px on a map about 700px tall, in the map's units.
const KILLER_SIZE = 44;
const VICTIM_SIZE = 32;
const HEAD_LENGTH = 9;
const pointHint = "Point at a cell in the table to see those fights on the map.";

const emptyTimeline: Timeline = { game_id: "", round_number: 0, players: [], events: [], missing: {} };
const emptyTime = "1970-01-01T00:00:00Z";

/** One kill to draw: who killed whom and when, and the tag beside it. */
interface Kill {
  roundNumber: number;
  at: string;
  killerId: string;
  victimId: string;
  tag: string;
  label: string;
}

/** A kill with the places of both players when it happened, as the Replay shows them then. */
interface Located extends Kill {
  from: GamePoint;
  to: GamePoint;
  team: Colour;
  killerAgent: string | null;
  victimAgent: string | null;
}

type Loaded = { data: Timeline } | { error: string };
type RoundRequest = { data: Timeline | null; error: Error | null };

// A round's index is built once per timeline, however often the map is drawn.
const indexes = new WeakMap<Timeline, ReturnType<typeof indexRound>>();
function frameAtOf(timeline: Timeline) {
  let frameAt = indexes.get(timeline);
  if (!frameAt) {
    frameAt = indexRound(timeline);
    indexes.set(timeline, frameAt);
  }
  return frameAt;
}

/**
 * The timelines of the rounds asked for, each read once per game. The round the round bar is on was read by the replay
 * already, so it is passed in as `known` and not read again.
 */
function useTimelines(gameId: string, wanted: readonly number[], known: { round: number } & RoundRequest | undefined) {
  const [answers, setAnswers] = useState<{ gameId: string; rounds: ReadonlyMap<number, Loaded> }>(
    { gameId, rounds: new Map() });
  // Rounds asked for or answered, so a round is read only once.
  const asked = useRef(new Set<string>());
  const key = wanted.filter((round) => round !== known?.round).join(",");

  useEffect(() => {
    const pending = new Set<string>();
    const controller = new AbortController();
    const askedNow = asked.current;
    for (const round of key ? key.split(",").map(Number) : []) {
      const id = `${gameId}:${round}`;
      if (askedNow.has(id)) continue;
      askedNow.add(id);
      pending.add(id);
      getRound(gameId, round, controller.signal).then(
        (data): Loaded => ({ data }),
        (cause: unknown): Loaded => ({ error: cause instanceof Error ? cause.message : "The round could not be loaded." }),
      ).then((answer) => {
        if (controller.signal.aborted) return;
        pending.delete(id);
        setAnswers((previous) => {
          const rounds = new Map(previous.gameId === gameId ? previous.rounds : []);
          rounds.set(round, answer);
          return { gameId, rounds };
        });
      });
    }
    // A round no longer wanted before its answer came is asked again the next time.
    return () => {
      controller.abort();
      for (const id of pending) askedNow.delete(id);
    };
  }, [gameId, key]);

  return (round: number): Loaded | undefined => {
    if (known?.round === round) {
      if (known.data) return { data: known.data };
      return known.error ? { error: known.error.message } : undefined;
    }
    return answers.gameId === gameId ? answers.rounds.get(round) : undefined;
  };
}

function Face({ agent, size, at, team }: { agent: string | null; size: number; at: { x: number; y: number }; team?: Colour }) {
  const [broken, setBroken] = useState(false);
  const url = agentPortraitUrl(agent);
  return (
    <foreignObject x={at.x - size / 2} y={at.y - size / 2} width={size} height={size} overflow="visible">
      <span className="stats-kill-face" data-team={team} data-dead={team ? undefined : true}>
        {url && !broken
          ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          : (agentDisplayName(agent) ?? "?").slice(0, 2)}
      </span>
    </foreignObject>
  );
}

/** Kills that share a midpoint share one tag: the tags are joined, so none hides under another. */
function tagPlaces(marks: { from: { x: number; y: number }; to: { x: number; y: number }; tag: string }[]) {
  const places = new Map<string, { x: number; y: number; tags: string[] }>();
  for (const { from, to, tag } of marks) {
    const x = (from.x + to.x) / 2;
    const y = (from.y + to.y) / 2;
    const key = `${Math.round(x)}:${Math.round(y)}`;
    const place = places.get(key) ?? { x, y, tags: [] };
    if (!place.tags.includes(tag)) place.tags.push(tag);
    places.set(key, place);
  }
  return [...places.entries()];
}

/** Each kill as a line from the killer to the player who died, with its tag in the middle. */
function KillMarks({ kills, project }: { kills: Located[]; project: (point: GamePoint) => { x: number; y: number } }) {
  const anchor = useRef<SVGGElement>(null);
  const unit = useScreenUnit(anchor);
  const scale = iconScale[useContext(AppearanceContext).icons];
  const killer = KILLER_SIZE * scale;
  const victim = VICTIM_SIZE * scale;
  const projected = kills.map((kill) => ({ kill, from: project(kill.from), to: project(kill.to) }));
  return (
    <g ref={anchor} className="stats-kills">
      {projected.map(({ kill, from, to }, index) => {
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
        // The line runs between the two faces, and its head touches the face of the player who died.
        const start = killer / 2;
        const end = length - victim / 2;
        return (
          <g key={`${kill.roundNumber}-${kill.at}-${kill.killerId}-${kill.victimId}-${index}`} role="img"
            aria-label={kill.label} data-team={kill.team}>
            {end - start > HEAD_LENGTH && (
              <g transform={`translate(${from.x} ${from.y}) rotate(${angle})`}>
                <path className="stats-kill-line" d={`M${start} 0H${end - HEAD_LENGTH}`} />
                <path className="stats-kill-head" d={`M${end} 0l${-HEAD_LENGTH} 5v-10z`} />
              </g>
            )}
            <Face agent={kill.victimAgent} size={victim} at={to} />
            <Face agent={kill.killerAgent} size={killer} at={from} team={kill.team} />
          </g>
        );
      })}
      {/* Tags are drawn above every face and keep their size on screen, however large the map is drawn. */}
      {tagPlaces(projected.map(({ kill, from, to }) => ({ from, to, tag: kill.tag }))).map(([key, place]) => (
        <g key={key} transform={`translate(${place.x} ${place.y}) scale(${unit})`} aria-hidden="true">
          <foreignObject x={-60} y={-11} width={120} height={22} overflow="visible">
            <span className="stats-kill-tag">{place.tags.join(", ")}</span>
          </foreignObject>
        </g>
      ))}
    </g>
  );
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const roundList = (rounds: number[]) => rounds.length === 1 ? `round ${rounds[0]}` : `rounds ${rounds.join(", ")}`;

/** The fights of the cell pointed at, or else of the open one, and the line that explains them. */
function duelKills(state: StatsState, game: Game, rounds: Round[] | null | undefined, coachTeamId?: string,
  opponentTeamId?: string): { kills: Kill[]; hint: string } {
  const pair = state.pointedPair ?? state.openPair;
  const data = state.duels.data;
  if (!pair || !data || !coachTeamId || !opponentTeamId) return { kills: [], hint: pointHint };
  const grid = buildDuelsGrid(data, rounds, game.id, coachTeamId, opponentTeamId);
  const row = grid.rows.find((player) => player.id === pair.row);
  const col = grid.cols.find((player) => player.id === pair.col);
  if (!row || !col) return { kills: [], hint: pointHint };
  const cell = grid.cell(row, col);
  const names = `${playerName(row.name)} vs ${playerName(col.name)}`;
  if (cell.kind !== "fights" || !cell.fights.length) return { kills: [], hint: `${names}: no fights to show.` };
  const nameOf = (id: string) => playerName((id === row.id ? row : col).name);
  return {
    kills: cell.fights.map((fight) => ({
      roundNumber: fight.roundNumber, at: fight.at, killerId: fight.killerId, victimId: fight.victimId,
      tag: `R${fight.roundNumber}`,
      label: `Round ${fight.roundNumber}: ${nameOf(fight.killerId)} killed ${nameOf(fight.victimId)}`,
    })),
    hint: `${names}. Line: from the killer to the player who died. Tag: the round.`,
  };
}

/** Every kill in the round, from its timeline. The tag is the time in the round, as the Replay's clock gives it. */
function roundKills(round: Round, timeline: Timeline | undefined): Kill[] {
  const roster = timeline?.roster ?? [];
  const nameOf = (id: string) => playerName(roster.find((player) => player.player_id === id)?.name);
  return (timeline?.events ?? []).flatMap((event) => {
    if (event.kind !== "kill") return [];
    const seconds = roundDuration(round.started_at, event.at);
    const time = seconds === null || event.time_recorded === false ? null : clockLabel(seconds);
    return [{
      roundNumber: round.number, at: event.at, killerId: event.killer_id, victimId: event.victim_id,
      tag: time ?? "No time",
      label: `${time ?? "Time not recorded"}: ${nameOf(event.killer_id)} killed ${nameOf(event.victim_id)}`,
    }];
  });
}

interface StatsMapProps {
  game: Game;
  rounds: Round[] | null | undefined;
  coachTeamId: string | undefined;
  opponentTeamId: string | undefined;
  state: StatsState;
  /** The round the round bar is on, and its timeline as the replay reads it. */
  round: Round | undefined;
  request: RoundRequest;
  /** The coach's drawings, above the kills. */
  children?: MapLayer;
}

/**
 * The map beside the Stats tab, as on the prototype's Stats boards. Duels: the fights of the cell pointed at. Economy:
 * every kill in the round the round bar is on. Each kill is drawn where the two players were when it happened.
 */
export function StatsMap({ game, rounds, coachTeamId, opponentTeamId, state, round, request, children }: StatsMapProps) {
  const duels = state.view === "Duels";
  const fights = duels ? duelKills(state, game, rounds, coachTeamId, opponentTeamId) : undefined;
  const wanted = fights ? [...new Set(fights.kills.map((kill) => kill.roundNumber))].sort((a, b) => a - b)
    : round ? [round.number] : [];
  const timelineOf = useTimelines(game.id, wanted, round && { round: round.number, ...request });

  const roundAnswer = !duels && round ? timelineOf(round.number) : undefined;
  const kills = fights?.kills ?? (round && roundAnswer && "data" in roundAnswer ? roundKills(round, roundAnswer.data) : []);
  const hint = fights?.hint ?? (round ? `Every kill in round ${round.number}. Tag: the time in the round.`
    : "No round is available to show.");
  const loading = wanted.filter((number) => !timelineOf(number));
  const failed = wanted.filter((number) => {
    const answer = timelineOf(number);
    return answer && "error" in answer;
  });

  // Where both players were when each kill happened. A kill without both places is not drawn, and the map says so.
  const located: Located[] = [];
  let unplaced = 0;
  for (const kill of kills) {
    const answer = timelineOf(kill.roundNumber);
    if (!answer || !("data" in answer)) continue;
    const { players } = frameAtOf(answer.data)(kill.at);
    const killer = players.find((player) => player.player_id === kill.killerId);
    const victim = players.find((player) => player.player_id === kill.victimId);
    if (!killer?.position || !victim?.position) {
      unplaced += 1;
      continue;
    }
    located.push({
      ...kill, from: killer.position, to: victim.position, team: killer.team_id === coachTeamId ? "coach" : "opponent",
      killerAgent: killer.agent, victimAgent: victim.agent,
    });
  }
  // A round with no event list has unknown kills, which is not the same as no kills.
  const roundData = !duels && round && roundAnswer && "data" in roundAnswer ? roundAnswer.data : undefined;
  const killsUnavailable = Boolean(round && roundData && !roundData.events);
  const noKills = Boolean(round && roundData?.events && !kills.length);

  if (!getMapByName(game.map)) {
    return (
      <div className="review-map-content">
        <div className="review-map-notices"><p>{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p></div>
      </div>
    );
  }
  const notices = (
    <>
      {!noKills && !killsUnavailable && <span className="review-map-key">{hint}</span>}
      {loading.length > 0 && <span role="status">Loading {roundList(loading)}...</span>}
      {failed.length > 0 && <span role="alert">Could not load {roundList(failed)}.</span>}
      {killsUnavailable && <span>The kills of round {round?.number} are unavailable.</span>}
      {noKills && <span>No kill was recorded in round {round?.number}.</span>}
      {unplaced > 0 && (
        <span>{plural(unplaced, "kill")} not drawn: where the players were was not recorded.</span>
      )}
    </>
  );
  return (
    <div className="review-map-content">
      <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId="" showPlayers={false}
        notices={notices}>
        {(projection) => <>
          <KillMarks kills={located} project={projection.project} />
          {children?.(projection)}
        </>}
      </MapView>
    </div>
  );
}
