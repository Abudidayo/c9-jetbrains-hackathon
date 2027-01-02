import { useEffect, useState } from "react";
import { getGameUtility } from "../../api/client";
import type { components } from "../../api/schema";
import type { ApiResult } from "../../api/useApi";
import { sameAbility, sameAgent } from "../../map";
import { sideWord } from "../roundHalves";

export type UtilityStats = components["schemas"]["UtilityStats"];
export type UtilityAbility = components["schemas"]["UtilityAbility"];
export type UtilityPlayer = components["schemas"]["UtilityPlayer"];
export type AbilityUse = components["schemas"]["AbilityUse"];
export type PlaceUsage = components["schemas"]["PlaceUsage"];
export type Side = NonNullable<UtilityStats["filters"]["side"]>;
export type Part = NonNullable<UtilityStats["filters"]["part"]>;
type Round = components["schemas"]["Round"];

/**
 * The side a team played first in the game: its side in the first round that recorded one. Undefined when no round did.
 * The Utility tab always shows one side, and opens on this one.
 */
export function firstSide(rounds: Round[] | null | undefined, teamId: string | undefined): Side | undefined {
  for (const round of [...(rounds ?? [])].sort((a, b) => a.number - b.number)) {
    const word = sideWord(round.teams.find((team) => team.team_id === teamId)?.side);
    if (word) return word === "attack" ? "attacker" : "defender";
  }
  return undefined;
}

/** The side the Utility tab shows: the coach's pick, else the side the team shown played first, else attack. */
export const utilitySide = (picked: Side | null | undefined, rounds: Round[] | null | undefined, teamId: string | undefined): Side =>
  picked ?? firstSide(rounds, teamId) ?? "attacker";

/** A player on one agent: the service counts a player who changed agent as two. */
export interface PlayerChoice {
  playerId: string;
  agent: string | null;
}

/** One place in the WHERE list. Elsewhere and unknown have no name, so the status is part of the key. */
export const placeKey = (place: Pick<PlaceUsage, "place" | "status">) => `${place.status}:${place.place ?? ""}`;
export const placeOfUse = (use: Pick<AbilityUse, "place" | "place_status">) =>
  placeKey({ place: use.place, status: use.place_status });

/**
 * What the Utility tab remembers. It lives above the tab, so a trip to the Replay and back finds the same team,
 * player, ability, filters and kept place, and the same numbers without counting them again.
 */
export interface UtilityState {
  /** The one side every Utility view is for: attack or defense, never both. */
  side: Side;
  setSide: (side: Side) => void;
  part: Part | null;
  setPart: (part: Part | null) => void;
  teamId: string | undefined;
  setTeamId: (teamId: string) => void;
  player: PlayerChoice | undefined;
  setPlayer: (player: PlayerChoice) => void;
  abilityId: string | undefined;
  setAbilityId: (abilityId: string) => void;
  /**
   * Makes the team, player and ability on screen the coach's choice where none was made, before a filter changes, so
   * the next answer is for the same ones and a first choice is not made again over different numbers.
   */
  keepChoices: (shown: { teamId: string | undefined; player: PlayerChoice | undefined; abilityId: string | undefined }) => void;
  /** The place clicked in the WHERE list, kept until it is clicked again. */
  keptPlace: string | undefined;
  setKeptPlace: (place: string | undefined) => void;
  /** The place the pointer or the keyboard is on. It wins over the kept place while it lasts. */
  pointedPlace: string | undefined;
  setPointedPlace: (place: string | undefined) => void;
  stats: ApiResult<UtilityStats>;
  retry?: () => void;
  /** The answer to show: the one asked for, or the last one while the next is on its way. */
  shown: UtilityStats | null;
  /** The answer shown is the last one, for other filters, while the one asked for is on its way. */
  stale: boolean;
  /** Puts back the choices saved with a snapshot. */
  restore: (choice: UtilityChoice) => void;
}

type UtilityChoice = components["schemas"]["UtilityChoice"];

/** Older snapshots could save a place across both sides. Keep the first side and explain any missing place. */
export function savedPlaceProblem(choice: UtilityChoice | undefined, answer: UtilityStats, fallbackTeamId?: string) {
  if (!choice?.place) return null;
  const teamId = choice.team_id ?? fallbackTeamId;
  const found = answer.abilities.some((row) => row.team_id === teamId
    && (!choice.player_id || (row.player_id === choice.player_id && sameAgent(row.agent, choice.agent)))
    && (!choice.ability_id || sameAbility(row.ability_id, choice.ability_id))
    && row.overall.places.some((place) => placeKey(place) === choice.place));
  if (found) return null;
  const side = answer.filters.side === "attacker" ? "attack" : "defense";
  if (answer.excluded_rounds.some(round => round.reason === "no_side" && round.team_id === teamId)) {
    return `Some rounds have no recorded side. We can't confirm the saved place on ${side}.`;
  }
  return `The saved place isn't in the ${side} records.`;
}

const loading = { loading: true, error: null, data: null } as const;
const failure = "The ability uses could not be loaded.";

/**
 * Asks the service for each side and part the coach picks, once the tab is opened, and keeps every answer for this
 * game. Leaving before an answer arrives drops the request; coming back asks again, also after an error.
 */
function useUtilityStats(gameId: string, wanted: boolean, side: Side, part: Part | null, legacy?: UtilityChoice, firstTeamId?: string) {
  const [attempt, setAttempt] = useState(0);
  const key = `${gameId}|${side}|${part ?? ""}`;
  const [kept, setKept] = useState<{
    gameId: string; results: Map<string, ApiResult<UtilityStats>>; last?: UtilityStats;
  }>(() => ({ gameId, results: new Map() }));
  const results = kept.gameId === gameId ? kept.results : undefined;
  const settled = results?.get(key);
  const last = kept.gameId === gameId ? kept.last : undefined;
  const loaded = settled?.data != null;

  useEffect(() => {
    if (!wanted || loaded) return;
    const controller = new AbortController();
    const settle = (result: ApiResult<UtilityStats>) => {
      if (controller.signal.aborted) return;
      setKept((previous) => {
        const next = new Map(previous.gameId === gameId ? previous.results : []);
        next.set(key, result);
        const last = result.data ?? (previous.gameId === gameId ? previous.last : undefined);
        return { gameId, results: next, last };
      });
    };
    getGameUtility(gameId, { side, part }, controller.signal).then(
      (data) => settle({ loading: false, error: null, data }),
      (cause) => settle({ loading: false, error: cause instanceof Error ? cause : new Error(failure), data: null }),
    );
    return () => controller.abort();
  }, [wanted, loaded, gameId, key, side, part, attempt]);

  const stats = settled ?? loading;
  const problem = stats.data && savedPlaceProblem(legacy, stats.data, firstTeamId);
  if (problem) {
    return { side, stats: { loading: false, error: new Error(problem), data: null } as const,
      shown: null, stale: false };
  }
  const shown = stats.data ?? (stats.loading && !legacy ? last ?? null : null);
  function retry() {
    setKept((previous) => {
      const results = new Map(previous.results);
      const last = results.get(key)?.data === previous.last ? undefined : previous.last;
      results.delete(key);
      return { ...previous, results, last };
    });
    setAttempt((value) => value + 1);
  }
  return { side, stats, shown, stale: !stats.data && shown !== null, retry };
}

/**
 * `rounds` and `firstTeamId` (the team the tab opens on) say which side to open on: the side the team shown played
 * first. A side the coach picks is kept for every team.
 */
export function useUtilityState(gameId: string, active: boolean, rounds: Round[] | null | undefined,
  firstTeamId: string | undefined): UtilityState {
  const [pickedSide, setSide] = useState<Side>();
  const [part, setPart] = useState<Part | null>(null);
  const [teamId, setTeam] = useState<string>();
  const [player, setChosenPlayer] = useState<PlayerChoice>();
  const [abilityId, setAbility] = useState<string>();
  const [keptPlace, setKeptPlace] = useState<string>();
  const [pointedPlace, setPointedPlace] = useState<string>();
  const [legacy, setLegacy] = useState<UtilityChoice>();
  const first = utilitySide(pickedSide, rounds, teamId ?? firstTeamId);
  const { side, stats, shown, stale, retry } = useUtilityStats(gameId, active, first, part, legacy, firstTeamId);

  function keepSide() {
    if (legacy) {
      setSide(side);
      setLegacy(undefined);
    }
  }

  // A new choice above starts the choices below it afresh, and a kept place belongs to one ability.
  function setTeamId(next: string) {
    keepSide();
    setTeam(next);
    setChosenPlayer(undefined);
    setAbility(undefined);
    setKeptPlace(undefined);
  }
  function setPlayer(next: PlayerChoice) {
    keepSide();
    setChosenPlayer(next);
    setAbility(undefined);
    setKeptPlace(undefined);
  }
  function setAbilityId(next: string) {
    keepSide();
    setAbility(next);
    setKeptPlace(undefined);
  }
  function keepChoices(shown: { teamId: string | undefined; player: PlayerChoice | undefined; abilityId: string | undefined }) {
    setTeam((chosen) => chosen ?? shown.teamId);
    setChosenPlayer((chosen) => chosen ?? shown.player);
    setAbility((chosen) => chosen ?? shown.abilityId);
  }

  function restore(choice: UtilityChoice) {
    setLegacy(!choice.side && choice.place ? choice : undefined);
    setSide(choice.side ?? undefined);
    setPart(choice.part);
    setTeam(choice.team_id ?? undefined);
    setChosenPlayer(choice.player_id ? { playerId: choice.player_id, agent: choice.agent } : undefined);
    setAbility(choice.ability_id ?? undefined);
    setKeptPlace(choice.place ?? undefined);
    setPointedPlace(undefined);
  }

  return {
    side, setSide: (next) => { setLegacy(undefined); setSide(next); },
    part, setPart: (next) => { keepSide(); setPart(next); },
    teamId, setTeamId, player, setPlayer, abilityId, setAbilityId, keepChoices,
    keptPlace, setKeptPlace: (next) => { keepSide(); setKeptPlace(next); },
    pointedPlace, setPointedPlace, stats, shown, stale, restore, retry,
  };
}
