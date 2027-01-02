import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { getRound } from "../../api/client";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { agentDisplayName, agentPortraitUrl, getMapByName, MapView, type BoardBox, type MapLayer } from "../../map";
import { AppearanceContext, iconScale } from "../../map/appearance";
import type { Timeline } from "../../map/frame";
import { playerName } from "../../map/playerDisplay";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { useBoardScale } from "../../map/zoom";
import { clockLabel, roundDuration } from "../roundClock";
import { PictureAction } from "../snapshot/snapshotParts";
import { shownPair, type StatsMapState } from "./shownPair";

type Game = components["schemas"]["Game"];
type Round = components["schemas"]["Round"];
type Colour = "coach" | "opponent";

// A killer's face has the size of a Utility mark: the prototype's 30px on a map about 700px tall, in the map's units.
const KILLER_SIZE = 44;
const VICTIM_SIZE = 32;
const HEAD_LENGTH = 9;

const emptyTimeline: Timeline = { game_id: "", round_number: 0, players: [], events: [], missing: {}, alive: [], star_uses: [] };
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
type RoundRequest = { data: Timeline | null; error: Error | null; retry?: () => void };
/** Reads one round's timeline. */
export type ReadRound = (round: number, signal: AbortSignal) => Promise<Timeline>;

type Sample = NonNullable<Timeline["players"]>[number];
type Recorded = { time: number; sample: Sample };

/**
 * Each player's recorded samples in time order, built once per timeline. Of the samples that share a time only the
 * first is kept: the service sends them in the order things happened, so the later ones can already hold what that
 * moment changed, such as the kill itself.
 */
const recordings = new WeakMap<Timeline, Map<string, Recorded[]>>();
function recordedOf(timeline: Timeline) {
  let tracks = recordings.get(timeline);
  if (tracks) return tracks;
  tracks = new Map();
  for (const sample of timeline.players ?? []) {
    const time = timestampMicros(sample.at);
    const track = tracks.get(sample.player_id) ?? [];
    if (!track.length) tracks.set(sample.player_id, track);
    if (track.at(-1)?.time !== time) track.push({ time, sample });
  }
  recordings.set(timeline, tracks);
  return tracks;
}

/**
 * The player's last sample recorded at or before `at`. A kill is drawn from where the players were reported then,
 * never from a place reported after it: unlike the Replay, it does not glide a player toward their next sample.
 */
function sampleAt(timeline: Timeline, playerId: string, at: string): Sample | undefined {
  const track = recordedOf(timeline).get(playerId) ?? [];
  const time = timestampMicros(at);
  let start = 0;
  let end = track.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (track[middle].time <= time) start = middle + 1;
    else end = middle;
  }
  return track[start - 1]?.sample;
}

/**
 * The timelines of the rounds asked for, each read once per game. The round the round bar is on was read by the replay
 * already, so it is passed in as `known` and not read again.
 */
function useTimelines(gameId: string, wanted: readonly number[], known: { round: number } & RoundRequest | undefined,
  readRound: ReadRound) {
  const [answers, setAnswers] = useState<{ gameId: string; rounds: ReadonlyMap<number, Loaded> }>(
    { gameId, rounds: new Map() });
  const [retried, setRetried] = useState<{ gameId: string; rounds: ReadonlySet<number> }>();
  const retriedRounds = retried?.gameId === gameId ? retried.rounds : undefined;
  const retryKnown = known?.error && retriedRounds?.has(known.round);
  // Keep successful reads. Only the failed rounds named by a retry need to be read again.
  const asked = useRef(new Set<string>());
  const key = wanted.filter((round) => round !== known?.round || retryKnown).join(",");
  const reader = useRef(readRound);
  useLayoutEffect(() => {
    reader.current = readRound;
  });

  useEffect(() => {
    const pending = new Set<string>();
    const controller = new AbortController();
    const askedNow = asked.current;
    for (const round of key ? key.split(",").map(Number) : []) {
      const id = `${gameId}:${round}`;
      if (askedNow.has(id)) continue;
      askedNow.add(id);
      pending.add(id);
      reader.current(round, controller.signal).then(
        (data): Loaded => ({ data }),
        // A cause that isn't an error has no reason to give, so the map only says which round it could not load.
        (cause: unknown): Loaded => ({ error: cause instanceof Error ? cause.message : "" }),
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
  }, [gameId, key, retried]);

  function timelineOf(round: number): Loaded | undefined {
    if (known?.round === round) {
      if (known.data) return { data: known.data };
      if (!retryKnown) return known.error ? { error: known.error.message } : undefined;
    }
    return answers.gameId === gameId ? answers.rounds.get(round) : undefined;
  }

  function retry(failed: number[]) {
    // Replay owns the current round. A snapshot has no player, so it retries here like any other round.
    const shared = known?.retry ? known.round : undefined;
    if (shared !== undefined && failed.includes(shared)) known?.retry?.();
    const rounds = failed.filter(round => round !== shared);
    if (!rounds.length) return;
    for (const round of rounds) asked.current.delete(`${gameId}:${round}`);
    setAnswers((previous) => {
      if (previous.gameId !== gameId) return previous;
      const kept = new Map(previous.rounds);
      for (const round of rounds) kept.delete(round);
      return { gameId, rounds: kept };
    });
    setRetried({ gameId, rounds: new Set([...(retriedRounds ?? []), ...rounds]) });
  }

  return { timelineOf, retry };
}

/** The killer's face, in a ring in their team's colour. */
function Face({ agent, size, at, team }: { agent: string | null; size: number; at: { x: number; y: number }; team?: Colour }) {
  const [broken, setBroken] = useState(false);
  const url = agentPortraitUrl(agent);
  // Drawn at its own size and scaled as a whole for the zoom, so it grows gently on screen (D-067).
  const { mark } = useBoardScale();
  return (
    <foreignObject x={at.x / mark - size / 2} y={at.y / mark - size / 2} width={size} height={size} overflow="visible"
      transform={mark === 1 ? undefined : `scale(${mark})`}>
      <span className="stats-kill-face" data-team={team}>
        {url && !broken
          ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          : agentLetters(agent)}
      </span>
    </foreignObject>
  );
}

const agentLetters = (agent: string | null) => (agentDisplayName(agent) ?? "?").slice(0, 2);

/** The face of the player who died: smaller, grey and faint. All of it is SVG, as Safari misplaces HTML on the map that
 *  is see-through or filtered (map.css), and only filters SVG through a filter of its own. */
function DeadFace({ agent, size, at }: { agent: string | null; size: number; at: { x: number; y: number } }) {
  const [broken, setBroken] = useState(false);
  const url = agentPortraitUrl(agent);
  const id = useId();
  const inside = size / 2 - 2;
  const { mark } = useBoardScale();
  return (
    <g className="stats-kill-dead" transform={`translate(${at.x} ${at.y})${mark === 1 ? "" : ` scale(${mark})`}`}>
      <circle r={inside + 1} />
      {url && !broken ? <>
        <filter id={`${id}-grey`}><feColorMatrix type="saturate" values="0" /></filter>
        <clipPath id={`${id}-round`}><circle r={inside} /></clipPath>
        <image href={url} x={-inside} y={-inside} width={inside * 2} height={inside * 2} preserveAspectRatio="xMidYMid slice"
          filter={`url(#${id}-grey)`} clipPath={`url(#${id}-round)`} onError={() => setBroken(true)} />
      </> : <text>{agentLetters(agent)}</text>}
    </g>
  );
}

// A tag's size on screen, in pixels, as stats.css draws it: 18px lines in a 1px border, about 7.5px a character at
// 12.5px, and 6px of padding each side. The width is a little generous, so tags that nearly touch are joined too.
const TAG_HEIGHT = 20;
const TAG_CHARACTER = 7.5;
const TAG_SIDES = 14;
// The least room between two tags on screen.
const TAG_GAP = 2;

const tagWidth = (tags: string[]) => tags.join(", ").length * TAG_CHARACTER + TAG_SIDES;

type TagPlace = { x: number; y: number; tags: string[]; weight: number };

/**
 * Where the tags go: each at the middle of its line, and tags that would cover each other on screen joined into one at
 * the middle of their lines, so none hides under another. One that would reach past the side of the part of the map in
 * sight (`seen`) moves in, and one wider than that part gets its width. One that is out of sight stays there. `unit` is
 * board units to one pixel on screen.
 */
function tagPlaces(marks: { from: { x: number; y: number }; to: { x: number; y: number }; tag: string }[], unit: number,
  seen: Pick<BoardBox, "x" | "width">) {
  const room = seen.width / unit - 2 * TAG_GAP;
  const width = (tags: string[]) => Math.min(tagWidth(tags), room);
  const inside = ({ x, tags }: TagPlace) => {
    if (x < seen.x || x > seen.x + seen.width) return x;
    const reach = (width(tags) / 2 + TAG_GAP) * unit;
    return Math.min(seen.x + seen.width - reach, Math.max(seen.x + reach, x));
  };
  const places: TagPlace[] = marks.map(({ from, to, tag }) =>
    ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, tags: [tag], weight: 1 }));
  const cover = (a: TagPlace, b: TagPlace) =>
    Math.abs(inside(a) - inside(b)) < ((width(a.tags) + width(b.tags)) / 2 + TAG_GAP) * unit
    && Math.abs(a.y - b.y) < (TAG_HEIGHT + TAG_GAP) * unit;
  // Joining two tags makes a wider one, which can then cover another: join until no two cover each other.
  for (let joined = true; joined;) {
    joined = false;
    for (let first = 0; first < places.length && !joined; first += 1) {
      for (let second = first + 1; second < places.length; second += 1) {
        const a = places[first];
        const b = places[second];
        if (!cover(a, b)) continue;
        const weight = a.weight + b.weight;
        places[first] = {
          x: (a.x * a.weight + b.x * b.weight) / weight, y: (a.y * a.weight + b.y * b.weight) / weight, weight,
          tags: [...a.tags, ...b.tags.filter((tag) => !a.tags.includes(tag))],
        };
        places.splice(second, 1);
        joined = true;
        break;
      }
    }
  }
  return places.map((place) => ({ ...place, x: inside(place), width: width(place.tags) }));
}

/** Each kill as a line from the killer to the player who died, with its tag in the middle. */
function KillMarks({ kills, project }: { kills: Located[]; project: (point: GamePoint) => { x: number; y: number } }) {
  const anchor = useRef<SVGGElement>(null);
  const unit = useScreenUnit(anchor);
  const scale = iconScale[useContext(AppearanceContext).icons];
  const { mark, visible } = useBoardScale();
  const killer = KILLER_SIZE * scale;
  const victim = VICTIM_SIZE * scale;
  const projected = kills.map((kill) => ({ kill, from: project(kill.from), to: project(kill.to) }));
  return (
    <g ref={anchor} className="stats-kills">
      {projected.map(({ kill, from, to }, index) => {
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
        // The line runs between the two faces, and its head touches the face of the player who died.
        const start = killer * mark / 2;
        const end = length - victim * mark / 2;
        const head = HEAD_LENGTH * mark;
        return (
          <g key={`${kill.roundNumber}-${kill.at}-${kill.killerId}-${kill.victimId}-${index}`} role="img"
            aria-label={kill.label} data-team={kill.team}>
            {end - start > head && (
              <g transform={`translate(${from.x} ${from.y}) rotate(${angle})`}>
                <path className="stats-kill-line" d={`M${start} 0H${end - head}`} />
                <path className="stats-kill-head" d={`M${end} 0l${-head} ${5 * mark}v${-10 * mark}z`} />
              </g>
            )}
            <DeadFace agent={kill.victimAgent} size={victim} at={to} />
            <Face agent={kill.killerAgent} size={killer} at={from} team={kill.team} />
          </g>
        );
      })}
      {/* Tags are drawn above every face and keep their size on screen, however large the map is drawn. */}
      {tagPlaces(projected.map(({ kill, from, to }) => ({ from, to, tag: kill.tag })), unit, visible).map(({ x, y, tags, width }) => {
        const room = Math.max(120, width + 20);
        return (
          <g key={tags.join(",")} transform={`translate(${x} ${y}) scale(${unit})`} aria-hidden="true">
            <foreignObject x={-room / 2} y={-11} width={room} height={22} overflow="visible">
              <span className="stats-kill-tag" style={width < tagWidth(tags) ? { width, whiteSpace: "normal" } : undefined}>
                {tags.join(", ")}
              </span>
            </foreignObject>
          </g>
        );
      })}
    </g>
  );
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const roundList = (rounds: number[]) => rounds.length === 1 ? `round ${rounds[0]}` : `rounds ${rounds.join(", ")}`;

/** The fights of the cell pointed at, or else of the open one, and the line that explains them. */
function duelKills(state: StatsMapState, game: Game, rounds: Round[] | null | undefined, coachTeamId?: string,
  opponentTeamId?: string): { kills: Kill[]; hint: string } {
  const shown = shownPair(state, game, rounds, coachTeamId, opponentTeamId);
  if (!shown) return { kills: [], hint: "" };
  const { grid, row, col, names } = shown;
  const cell = grid.cell(row, col);
  if (cell.kind === "missing") {
    return { kills: [], hint: `${names}: ${cell.reason === "never_met" ? "no fights" : "no data"}` };
  }
  const nameOf = (id: string) => playerName((id === row.id ? row : col).name);
  return {
    kills: cell.fights.map((fight) => ({
      roundNumber: fight.roundNumber, at: fight.at, killerId: fight.killerId, victimId: fight.victimId,
      tag: `R${fight.roundNumber}`,
      label: `Round ${fight.roundNumber}: ${nameOf(fight.killerId)} killed ${nameOf(fight.victimId)}`,
    })),
    hint: names,
  };
}

/** Every kill in the round, from its timeline. The tag is the time in the round, as the Replay's clock gives it. */
function roundKills(round: Round, timeline: Timeline | undefined): Kill[] {
  const roster = timeline?.roster ?? [];
  const nameOf = (id: string) => playerName(roster.find((player) => player.player_id === id)?.name);
  return (timeline?.events ?? []).flatMap((event) => {
    if (event.kind !== "kill" || event.label === "selfkill") return [];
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
  state: StatsMapState;
  /** The round the round bar is on, and its timeline as the replay reads it. */
  round: Round | undefined;
  request: RoundRequest;
  /** The coach's drawings, above the kills. */
  children?: MapLayer;
  /** The part of the board to show, for a snapshot's picture. The whole map when left out. */
  region?: BoardBox;
  /** Reads the other rounds the map needs. The service's round answer when left out. */
  readRound?: ReadRound;
}

/**
 * The map beside the Stats tab, as on the prototype's Stats boards. Duels: the fights of the cell pointed at. Economy:
 * every kill in the round the round bar is on. Each kill is drawn where the two players were when it happened.
 */
export function StatsMap({ game, rounds, coachTeamId, opponentTeamId, state, round, request, children, region,
  readRound }: StatsMapProps) {
  const duels = state.view === "Duels";
  const fights = duels ? duelKills(state, game, rounds, coachTeamId, opponentTeamId) : undefined;
  const wanted = fights ? [...new Set(fights.kills.map((kill) => kill.roundNumber))].sort((a, b) => a - b)
    : round ? [round.number] : [];
  const { timelineOf, retry } = useTimelines(game.id, wanted, round && { round: round.number, ...request },
    readRound ?? ((number, signal) => getRound(game.id, number, signal)));

  const roundAnswer = !duels && round ? timelineOf(round.number) : undefined;
  const kills = fights?.kills ?? (round && roundAnswer && "data" in roundAnswer ? roundKills(round, roundAnswer.data) : []);
  // The pair the map shows, by name. The round's kills need no words: the round bar says which round it is.
  const hint = fights?.hint ?? (round ? "" : "No round is available to show.");
  const loading = wanted.filter((number) => !timelineOf(number));
  const failed = wanted.filter((number) => {
    const answer = timelineOf(number);
    return answer && "error" in answer;
  });
  // Why, once for each reason, as the other panels say it: a reason such as "Reload the page" is never dropped.
  const reasons = [...new Set(failed.map((number) => {
    const answer = timelineOf(number);
    return answer && "error" in answer ? answer.error : "";
  }))].filter(Boolean);

  // Where both players were when each kill happened. A kill without both places is not drawn, and the map says so.
  const located: Located[] = [];
  let unplaced = 0;
  for (const kill of kills) {
    const answer = timelineOf(kill.roundNumber);
    if (!answer || !("data" in answer)) continue;
    const killer = sampleAt(answer.data, kill.killerId, kill.at);
    const victim = sampleAt(answer.data, kill.victimId, kill.at);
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
      {hint && !noKills && !killsUnavailable && <span className="review-map-key">{hint}</span>}
      {loading.length > 0 && <LoadingPlaceholder variant="line" label={`Loading ${roundList(loading)}...`} />}
      {failed.length > 0 && (
        <>
          <span className="form-error" role="alert">Could not load {roundList(failed)}. {reasons.join(" ")}</span>
          <PictureAction>
            <button type="button" className="button-quiet" onClick={() => retry(failed)}>Try again</button>
          </PictureAction>
        </>
      )}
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
        notices={notices} region={region}>
        {(projection) => <>
          <KillMarks kills={located} project={projection.project} />
          {children?.(projection)}
        </>}
      </MapView>
    </div>
  );
}
