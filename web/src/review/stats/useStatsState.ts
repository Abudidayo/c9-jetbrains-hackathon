import { useEffect, useState } from "react";
import { getGameDuels } from "../../api/client";
import type { components } from "../../api/schema";
import type { ApiResult } from "../../api/useApi";

type DuelStats = components["schemas"]["DuelStats"];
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
  duels: ApiResult<DuelStats>;
}

/** What every view inside Stats receives. A new view (Economy) is one more entry in StatsPanel's list. */
export interface StatsViewProps {
  gameId: string;
  rounds: Round[] | null | undefined;
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  watch: (roundNumber: number, seconds: number) => void;
  state: StatsState;
}

const loading = { loading: true, error: null, data: null } as const;

/** Counts the fights once the Stats tab is first opened, and keeps the answer for this game. */
export function useStatsState(gameId: string, active: boolean): StatsState {
  const [view, setView] = useState<StatsViewName>("Duels");
  const [openPair, setOpenPair] = useState<OpenPair>();
  const [settled, setSettled] = useState<{ gameId: string; result: ApiResult<DuelStats> }>();
  const loaded = settled?.gameId === gameId && settled.result.data !== null;

  useEffect(() => {
    // Leaving the tab before the answer arrives drops the request. Coming back asks again, also after an error.
    if (!active || loaded) return;
    const controller = new AbortController();
    const settle = (result: ApiResult<DuelStats>) => {
      if (!controller.signal.aborted) setSettled({ gameId, result });
    };
    getGameDuels(gameId, controller.signal).then(
      (data) => settle({ loading: false, error: null, data }),
      (cause) => settle({
        loading: false,
        error: cause instanceof Error ? cause : new Error("The fights could not be loaded."),
        data: null,
      }),
    );
    return () => controller.abort();
  }, [active, gameId, loaded]);

  return { view, setView, openPair, setOpenPair, duels: settled?.gameId === gameId ? settled.result : loading };
}
