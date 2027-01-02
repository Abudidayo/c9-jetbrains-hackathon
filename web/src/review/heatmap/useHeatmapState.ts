import { useContext, useEffect, useState } from "react";
import { getGameHeatmap, getHeatmap, listGames, type HeatFilters } from "../../api/client";
import type { components } from "../../api/schema";
import { SessionContext } from "../../auth/session";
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
  /**
   * The last answer drawn, whatever its filters. Only for who plays in each team, never for a number. It is the last
   * one on screen, not the last one fetched, so going back to an answer already counted makes it the one kept.
   */
  roster: HeatStats | null;
}

/**
 * Everything the Heatmap tab remembers. It lives above the tab, so a trip to the Replay and back finds the same
 * filters and the same picture without asking again.
 */
export interface HeatmapState {
  teamId: string | undefined;
  setTeamId: (teamId: string) => void;
  /** The player shown, or null for the whole team. */
  playerId: string | null;
  /**
   * The name of the player the coach picked when that player is not in the answer drawn, so the whole team is shown
   * instead, or null. Worked out from the answer drawn each time, so the player is shown again once back in it.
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
  /** Turns Pick rounds on from the panel. Each time counts up `askedToPick`, which opens the player's rounds pop-up. */
  askToPick: () => void;
  askedToPick: number;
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
  /**
   * Other games on the same map, added to this one, for the team shown. Each team keeps its own. For someone invited,
   * only the games shared with them: others added, as by the owner they follow, are left out.
   */
  otherGames: string[];
  setOtherGames: (gameIds: string[]) => void;
  answer: HeatAnswer;
  /**
   * The filters the picture on screen was counted for. They are the filters chosen, except while the answer for new
   * ones is counted and the last answer is still drawn: then they are the last answer's.
   */
  drawn: DrawnFilters;
  /** Asks again after an error. */
  retry: () => void;
  /** Puts back filters saved with a snapshot: the team, player, side, part, layer, picked rounds and other games. */
  restore: (choice: HeatChoice) => void;
}

type HeatChoice = components["schemas"]["HeatChoice"];

/** The filters an answer was asked for: the side, the part of the round, the picked rounds and the games added. */
export interface DrawnFilters {
  side: HeatSide;
  part: HeatPart;
  /** The picked rounds, or null for every round. */
  rounds: number[] | null;
  otherGames: string[];
}

// The service counts a round on a side only when the round record says "attacker" or "defender", exactly. A round in
// any other words is counted on neither side, so it is never offered.
const sideOf = (round: Round, teamId: string | undefined): HeatSide | null => {
  const side = round.teams.find((team) => team.team_id === teamId)?.side;
  return side === "attacker" || side === "defender" ? side : null;
};

/**
 * Whether someone invited to a game on the coach's computer can open each of the games added (docs/LIVE_SHARING.md).
 * They reach only the games shared with them, so games added that they can't open are never asked for: the picture is
 * of the others, and says so. Their Library is read again whenever the games added or the question change, as they
 * can be taken out of a game meanwhile: that game then drops out. `ready` is false while it is read; until then only
 * the games known to be theirs count.
 */
function useCanOpen(guest: boolean, added: string[], question: string) {
  const asked = guest && added.length ? JSON.stringify([added, question]) : null;
  const [read, setRead] = useState<{ asked: string; games: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    if (asked === null) return;
    const controller = new AbortController();
    listGames(controller.signal).then(
      (list) => new Set(list.games.map((game) => game.id)),
      // Without their Library nothing added is known to be theirs, so only this game is asked for.
      () => new Set<string>(),
    ).then((games) => {
      if (!controller.signal.aborted) setRead({ asked, games });
    });
    return () => controller.abort();
  }, [asked]);
  return {
    ready: asked === null || read?.asked === asked,
    canOpen: (id: string) => asked === null || Boolean(read?.games.has(id)),
  };
}

/**
 * Asks the service once per set of games, side, part of the round and rounds, and keeps each answer for the visit.
 * The answer holds every team, player and layer, so switching between those redraws at once without asking again.
 */
export function useHeatmapState(gameId: string, rounds: Round[] | null | undefined, coachTeamId: string | undefined,
  active: boolean): HeatmapState {
  const guest = useContext(SessionContext)?.coach?.guest === true;
  const [teamId, setTeam] = useState(coachTeamId);
  // The player the coach picked. The player shown is this one only while the answer drawn has them.
  const [pickedPlayer, setPlayerId] = useState<string | null>(null);
  const [side, setSide] = useState<HeatSide>("defender");
  const [part, setPart] = useState<HeatPart>("whole");
  const [kind, setKind] = useState<HeatKind>("positions");
  const [pickOn, setPicking] = useState(false);
  const [askedToPick, setAskedToPick] = useState(0);
  // Picks are kept per team, across both sides, so switching side and back keeps each side's picks.
  const [picks, setPicksByTeam] = useState<Record<string, number[]>>({});
  // Other games are kept per team, as the games offered are the team's own.
  const [gamesByTeam, setGamesByTeam] = useState<Record<string, string[]>>({});
  const [answers, setAnswers] = useState<{ key: string; result: { data: HeatStats } | { error: Error } }[]>([]);
  // The last answer on screen. While a new answer is counted it stays drawn, dimmed.
  // Kept with the question it answered, so a snapshot taken while the next answer is counted keeps what is drawn.
  const [lastDrawn, setLastDrawn] = useState<{ data: HeatStats; key: string } | null>(null);
  const [retries, setRetries] = useState(0);

  const shownTeam = teamId ?? coachTeamId;
  const added = gamesByTeam[shownTeam ?? ""] ?? [];
  const { ready, canOpen } = useCanOpen(guest, added, JSON.stringify([side, part, retries]));
  const otherGames = added.filter(canOpen);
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
  const asking = active && !waitingForPicks;
  // A guest's games added are asked for once it is known which they can open.
  const wanted = asking && ready;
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

  const counted = !waitingForPicks && settled && "data" in settled.result ? settled.result.data : null;
  if (counted && counted !== lastDrawn?.data) setLastDrawn({ data: counted, key });
  const roster = counted ?? lastDrawn?.data ?? null;
  const answer: HeatAnswer = waitingForPicks
    ? { data: null, stale: false, loading: false, error: null, waitingForPicks, roster }
    : settled
      ? "data" in settled.result
        ? { data: settled.result.data, stale: false, loading: false, error: null, waitingForPicks, roster }
        : { data: null, stale: false, loading: false, error: settled.result.error, waitingForPicks, roster }
      : { data: roster, stale: Boolean(roster), loading: asking, error: null, waitingForPicks, roster };

  // The side, part, picked rounds and added games of the answer drawn: the last one while the next is counted.
  const drawnKey = answer.stale && lastDrawn ? lastDrawn.key : key;
  const [drawnIds, drawnFilters] = JSON.parse(drawnKey) as [string[], HeatFilters];
  const drawn: DrawnFilters = {
    side: drawnFilters.side ?? side,
    part: drawnFilters.part ?? "whole",
    rounds: drawnFilters.rounds ?? null,
    otherGames: drawnIds.slice(1),
  };

  // A player picked who is not in the answer drawn (a substitute in a game no longer added) is not shown: the screen
  // shows the whole team as the whole team, and says why. Once an answer with the player is drawn, they are shown again.
  const team = (answer.data ?? roster)?.teams.find((item) => item.team_id === shownTeam);
  const absent = pickedPlayer !== null && team !== undefined
    && !team.players.some((player) => player.player_id === pickedPlayer);
  const known = absent ? answers.flatMap((item) => "data" in item.result ? item.result.data.teams : [])
    .flatMap((item) => item.players).find((player) => player.player_id === pickedPlayer) : undefined;
  const playerId = absent ? null : pickedPlayer;
  const droppedPlayer = absent ? known ? playerName(known) : "The player picked" : null;

  function setPicks(roundNumbers: number[]) {
    const team = shownTeam ?? "";
    // Picks on the other side are kept, so each side keeps its own picks.
    const otherSide = (picks[team] ?? []).filter((number) => !rounds?.some((round) => round.number === number && canPick(round)));
    setPicksByTeam({ ...picks, [team]: [...otherSide, ...roundNumbers] });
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
    askToPick: () => { setPicking(true); setAskedToPick((count) => count + 1); },
    askedToPick,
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
    drawn,
    retry: () => {
      setRetries((count) => count + 1);
      setAnswers((previous) => previous.filter((item) => item.key !== key));
      setLastDrawn((previous) => previous?.key === key ? null : previous);
    },
    restore: (choice) => {
      const team = choice.team_id ?? coachTeamId ?? "";
      setTeam(choice.team_id ?? coachTeamId);
      setPlayerId(choice.player_id);
      setSide(choice.side);
      setPart(choice.part ?? "whole");
      setKind(choice.kind);
      setGamesByTeam((previous) => ({ ...previous, [team]: choice.other_games }));
      setPicking(Boolean(choice.rounds) && choice.other_games.length === 0);
      // Picks are kept per side: the side saved gets the rounds saved, the other side keeps its own.
      if (choice.rounds) {
        const saved = choice.rounds;
        setPicksByTeam((previous) => {
          const otherSide = (previous[team] ?? []).filter((number) => !saved.includes(number)
            && !rounds?.some((round) => round.number === number && sideOf(round, team) === choice.side));
          return { ...previous, [team]: [...otherSide, ...saved] };
        });
      }
    },
  };
}
