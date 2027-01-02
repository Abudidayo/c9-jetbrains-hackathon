import { useEffect, useState } from "react";
import { getEconomy, getGameDuels } from "../../api/client";
import type { components } from "../../api/schema";
import type { ApiResult } from "../../api/useApi";

type DuelStats = components["schemas"]["DuelStats"];
type Economy = components["schemas"]["Economy"];
type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

export const statsViewNames = ["Duels", "Economy"] as const;
export type StatsViewName = typeof statsViewNames[number];

/** The two players of the fight list a coach opened, by player id. */
export interface OpenPair {
  row: string;
  col: string;
}

/**
 * Everything the Stats tab remembers. It lives above the tab, so a trip to the Replay and back finds
 * the same view, the same open cell and the same numbers without counting them again.
 */
export interface StatsState {
  view: StatsViewName;
  setView: (view: StatsViewName) => void;
  openPair: OpenPair | undefined;
  setOpenPair: (pair: OpenPair | undefined) => void;
  /** The cell the pointer or the focus is on, whose fights the map shows. */
  pointedPair: OpenPair | undefined;
  setPointedPair: (pair: OpenPair | undefined) => void;
  duels: ApiResult<DuelStats>;
  economy: ApiResult<Economy>;
  retryDuels?: () => void;
  retryEconomy?: () => void;
}

/** What every view inside Stats receives. A new view is one more entry in StatsPanel's list. */
export interface StatsViewProps {
  gameId: string;
  rounds: Round[] | null | undefined;
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  /** The round the round bar is on. Views that show one round follow it. */
  selectedRound: number | undefined;
  /** Chooses a round the way the round bar does: the Replay opens at its start. */
  selectRound: (roundNumber: number) => void;
  watch: (roundNumber: number, seconds: number) => void;
  state: StatsState;
}

const loading = { loading: true, error: null, data: null } as const;

/**
 * Asks once the answer is wanted, and keeps it for this game. Leaving before the answer arrives drops the
 * request. Coming back asks again, also after an error.
 */
function useKept<T>(
  gameId: string,
  wanted: boolean,
  load: (gameId: string, signal: AbortSignal) => Promise<T>,
  failure: string,
  /** A preloaded answer can be requested again once its own view is open. */
  retryOpen?: boolean,
): [ApiResult<T>, () => void] {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ gameId: string; result: ApiResult<T>; retry: boolean; attempt: number }>();
  const loaded = settled?.gameId === gameId && settled.attempt === attempt && settled.result.data !== null;
  const failed = settled?.gameId === gameId && settled.result.error !== null;
  // Opening Economy during preload keeps the same request. Its first failure starts a distinct
  // attempt if the view is open. A second failure leaves that attempt unchanged until reopening.
  const retry = failed && retryOpen !== undefined;
  const ask = wanted && !loaded && (!retry || retryOpen);

  useEffect(() => {
    if (!ask) return;
    const controller = new AbortController();
    const settle = (result: ApiResult<T>) => {
      if (!controller.signal.aborted) setSettled({ gameId, result, retry, attempt });
    };
    load(gameId, controller.signal).then(
      (data) => settle({ loading: false, error: null, data }),
      (cause) => settle({
        loading: false,
        error: cause instanceof Error ? cause : new Error(failure),
        data: null,
      }),
    );
    return () => controller.abort();
  }, [ask, gameId, load, failure, retry, attempt]);

  const result = settled?.gameId !== gameId || settled.attempt !== attempt || (ask && retry && !settled.retry)
    ? loading : settled.result;
  return [result, () => setAttempt((value) => value + 1)];
}

/**
 * Counts the fights once the Stats tab is first opened. The buys are read once when the game opens, as the round bar's
 * round buttons show buys on hover (D-057). The Economy view uses the same answer, so
 * neither asks again, however many rounds are hovered.
 */
export function useStatsState(gameId: string, active: boolean): StatsState {
  const [view, setView] = useState<StatsViewName>("Duels");
  const [openPair, setOpenPair] = useState<OpenPair>();
  const [pointedPair, setPointedPair] = useState<OpenPair>();
  const [duels, retryDuels] = useKept(gameId, active, getGameDuels, "The fights could not be loaded.");
  // Asked again when the Economy view opens after a failure, as before.
  const [economy, retryEconomy] = useKept(gameId, true, getEconomy, "The economy could not be loaded.", active && view === "Economy");
  return { view, setView, openPair, setOpenPair, pointedPair, setPointedPair, duels, economy, retryDuels, retryEconomy };
}
