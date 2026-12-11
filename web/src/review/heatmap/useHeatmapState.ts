import { useEffect, useState } from "react";
import { getGameHeatmap, getHeatmap, type HeatFilters } from "../../api/client";
import type { components } from "../../api/schema";
import type { HeatKind } from "./heatDrawing";
import { playerName } from "./shown";

type HeatStats = components["schemas"]["HeatStats"];
type Round = components["schemas"]["Round"];
export type HeatSide = "attacker" | "defender";
export type HeatPart = "whole" | "before_plant" | "after_plant";

/** Where the picture stands: the answer for the current filters, or the last answer while the new one is counted. */
export interface HeatAnswer {
  /**
   * The answer drawn. While the answer for the current filters is on its way it is the last one, for other filters, so
   * every label is built from its own `filters` and `game_ids`. Null when nothing is drawn.
   */
  data: HeatStats | null;
  /** The answer drawn is for other filters, and the answer for these is on its way. */
  stale: boolean;
  loading: boolean;
  error: Error | null;
  /** Pick rounds is on and no round is picked: nothing is asked and nothing is drawn until the coach picks. */
  waitingForPicks: boolean;
  /** The last answer, whatever its filters. Only for who plays in each team, never for a number. */
  roster: HeatStats | null;
}

/**
 * Everything the Heatmap tab remembers. It lives above the tab, so a trip to the Replay and back finds the same
 * filters and the same picture without asking again.
 */
export interface HeatmapState {
  teamId: string | undefined;
  setTeamId: (teamId: string) => void;
  /** One player, or null for the whole team. */
  playerId: string | null;
  /**
   * The player who was picked but is not in the games now shown, so the whole team is shown instead. Cleared when the
   * coach picks a team or player.
   */
  droppedPlayer: string | null;
  setPlayerId: (playerId: string | null) => void;
  side: HeatSide;
  setSide: (side: HeatSide) => void;
  part: HeatPart;
  setPart: (part: HeatPart) => void;
  kind: HeatKind;
  setKind: (kind: HeatKind) => void;
  /** Pick rounds is on. It applies to this game only, so it is off whenever other games are added. */
  picking: boolean;
  setPicking: (picking: boolean) => void;
  /** The picked rounds of the team shown that it played on the side shown. */
  picked: number[];
  /** Whether the team shown played the side shown in a round, so the round can be picked. */
  canPick: (round: Round) => boolean;
  /** Why a round cannot be picked, in a few words, or null when it can. */
  whyNot: (round: Round) => string | null;
  /** Every round the team shown played on the side shown. */
  pickable: number[];
  togglePick: (roundNumber: number) => void;
  setPicks: (roundNumbers: number[]) => void;
  /** Other games on the same map, added to this one, for the team shown. Each team keeps its own. */
  otherGames: string[];
  setOtherGames: (gameIds: string[]) => void;
  answer: HeatAnswer;
  /** Asks again after an error. */
  retry: () => void;
}

// The service counts a round on a side only when the round record says "attacker" or "defender", exactly. A round in
// any other words is counted on neither side, so it is never offered.
const sideOf = (round: Round, teamId: string | undefined): HeatSide | null => {
  const side = round.teams.find((team) => team.team_id === teamId)?.side;
  return side === "attacker" || side === "defender" ? side : null;
};

/**
 * Asks the service once per set of games, side, part of the round and rounds, and keeps each answer for the visit.
 * The answer holds every team, player and layer, so switching between those redraws at once without asking again.
 */
export function useHeatmapState(gameId: string, rounds: Round[] | null | undefined, coachTeamId: string | undefined,
  active: boolean): HeatmapState {
  const [teamId, setTeam] = useState(coachTeamId);
  const [playerId, setPlayer] = useState<string | null>(null);
  const [droppedPlayer, setDroppedPlayer] = useState<string | null>(null);
  const [side, setSide] = useState<HeatSide>("attacker");
  const [part, setPart] = useState<HeatPart>("whole");
  const [kind, setKind] = useState<HeatKind>("positions");
  const [pickOn, setPicking] = useState(false);
  // Picks are kept per team, across both sides, so switching side and back keeps each side's picks.
  const [picks, setPicksByTeam] = useState<Record<string, number[]>>({});
  // Other games are kept per team, as the games offered are the team's own.
  const [gamesByTeam, setGamesByTeam] = useState<Record<string, string[]>>({});
  const [answers, setAnswers] = useState<{ key: string; result: { data: HeatStats } | { error: Error } }[]>([]);

  const shownTeam = teamId ?? coachTeamId;
  const otherGames = gamesByTeam[shownTeam ?? ""] ?? [];
  const picking = pickOn && otherGames.length === 0;
  const canPick = (round: Round) => sideOf(round, shownTeam) === side;
  const whyNot = (round: Round) => canPick(round) ? null : sideOf(round, shownTeam) ? "not on the side shown" : "side not recorded";
  const picked = (picks[shownTeam ?? ""] ?? [])
    .filter((number) => rounds?.some((round) => round.number === number && canPick(round)))
    .sort((a, b) => a - b);

  // In one order, so the same games asked again in another order find the answer already counted.
  const gameIds = [gameId, ...[...otherGames].sort()];
  const filters: HeatFilters = {
    side,
    part: part === "whole" ? null : part,
    rounds: picking ? picked : undefined,
  };
  // Nothing to ask while Pick rounds is on and no round is picked: the screen asks the coach to pick.
  const waitingForPicks = picking && picked.length === 0;
  const wanted = active && !waitingForPicks;
  const key = JSON.stringify([gameIds, filters]);
  const settled = answers.find((answer) => answer.key === key);

  useEffect(() => {
    if (!wanted || settled) return;
    const controller = new AbortController();
    const [ids, asked] = JSON.parse(key) as [string[], HeatFilters];
    const load = ids.length === 1
      ? getGameHeatmap(ids[0], asked, controller.signal)
      : getHeatmap(ids, asked, controller.signal);
    load.then(
      (data) => ({ data }),
      (cause) => ({ error: cause instanceof Error ? cause : new Error("The heat map could not be loaded.") }),
    ).then((result) => {
      if (controller.signal.aborted) return;
      // An error is kept only until another answer arrives, so coming back to the same filters asks again.
      // The last few answers are kept, which covers going back and forth between filters.
      setAnswers((previous) => [
        ...previous.filter((answer) => answer.key !== key && "data" in answer.result).slice(-23),
        { key, result },
      ]);
    });
    return () => controller.abort();
  }, [wanted, settled, key]);

  // A player picked who is not in the answer for these filters (a substitute in a game no longer added) is let go,
  // so the screen shows the whole team as the whole team, and says why.
  const counted = settled && "data" in settled.result ? settled.result.data : null;
  const team = counted?.teams.find((item) => item.team_id === shownTeam);
  if (playerId !== null && team && !team.players.some((player) => player.player_id === playerId)) {
    const known = answers.flatMap((answer) => "data" in answer.result ? answer.result.data.teams : [])
      .flatMap((item) => item.players).find((player) => player.player_id === playerId);
    setPlayer(null);
    setDroppedPlayer(known ? playerName(known) : "The player picked");
  }

  const latest = [...answers].reverse().find((answer) => "data" in answer.result);
  const roster = latest && "data" in latest.result ? latest.result.data : null;
  const answer: HeatAnswer = waitingForPicks
    ? { data: null, stale: false, loading: false, error: null, waitingForPicks, roster }
    : settled
      ? "data" in settled.result
        ? { data: settled.result.data, stale: false, loading: false, error: null, waitingForPicks, roster }
        : { data: null, stale: false, loading: false, error: settled.result.error, waitingForPicks, roster }
      : { data: roster, stale: Boolean(roster), loading: wanted, error: null, waitingForPicks, roster };

  function setPicks(roundNumbers: number[]) {
    const team = shownTeam ?? "";
    // Picks on the other side are kept, so each side keeps its own picks.
    const otherSide = (picks[team] ?? []).filter((number) => !rounds?.some((round) => round.number === number && canPick(round)));
    setPicksByTeam({ ...picks, [team]: [...otherSide, ...roundNumbers] });
  }

  function setPlayerId(id: string | null) {
    setPlayer(id);
    setDroppedPlayer(null);
  }

  return {
    teamId: shownTeam,
    setTeamId: (id) => { setTeam(id); setPlayerId(null); },
    playerId,
    setPlayerId,
    droppedPlayer,
    side, setSide,
    part, setPart,
    kind, setKind,
    picking,
    setPicking,
    picked,
    canPick,
    whyNot,
    pickable: (rounds ?? []).filter(canPick).map((round) => round.number),
    togglePick: (number) => setPicks(picked.includes(number) ? picked.filter((item) => item !== number) : [...picked, number]),
    setPicks,
    otherGames,
    setOtherGames: (ids) => {
      setGamesByTeam({ ...gamesByTeam, [shownTeam ?? ""]: ids });
      // Pick rounds is for this game only. With other games added the picture goes back to all rounds.
      if (ids.length) setPicking(false);
    },
    answer,
    retry: () => setAnswers((previous) => previous.filter((item) => item.key !== key)),
  };
}
