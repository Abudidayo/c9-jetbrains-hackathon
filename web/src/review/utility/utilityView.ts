import { abilitiesWithoutRecord, abilityInfo, abilityKeyOrder, sameAbility, sameAgent, type AbilityInfo } from "../../map";
import { placeKey, type PlayerChoice, type UtilityAbility, type UtilityPlayer, type UtilityState, type UtilityStats } from "./useUtilityState";

export interface AbilityChoice {
  row: UtilityAbility;
  info: AbilityInfo;
}

/** What the Utility tab shows for the coach's choices, with a sensible first choice where none was made yet. */
export interface UtilityView {
  teamId: string | undefined;
  players: UtilityPlayer[];
  /** The side filter excluded rounds of this team, so an empty count cannot prove no rounds were played. */
  sideUnknown: boolean;
  player: UtilityPlayer | undefined;
  abilities: AbilityChoice[];
  ability: AbilityChoice | undefined;
  /** The player picked has no row in this answer, so another is shown. */
  playerNotFound: boolean;
  /** The name of the ability picked when the player has no row for it in this answer, so another is shown. */
  abilityNotFound: string | undefined;
  /** The agent's abilities with no recorded inventory or use, by name. */
  withoutRecord: string[];
  /** The kept place, while the chosen ability has uses there in the answer shown. A filter can empty it. */
  keptPlace: string | undefined;
  /** The place whose marks stand out on the map: the one pointed at, else the kept one. */
  activePlace: string | undefined;
}

// A snapshot keeps the agent and the ability as they were spelled when it was saved, which the answer may not.
const samePlayer = (player: UtilityPlayer, choice: PlayerChoice) =>
  player.player_id === choice.playerId && sameAgent(player.agent, choice.agent);
const rowOf = (row: UtilityAbility, player: UtilityPlayer) =>
  row.team_id === player.team_id && row.player_id === player.player_id && row.agent === player.agent;
const roundsUsed = (row: UtilityAbility) => row.overall.rounds_used.length;

export function utilityView(stats: UtilityStats,
  state: Pick<UtilityState, "teamId" | "player" | "abilityId" | "keptPlace" | "pointedPlace">,
  firstTeamId: string | undefined): UtilityView {
  const teamId = state.teamId ?? firstTeamId;
  const sideUnknown = Boolean(stats.filters.side && stats.excluded_rounds.some(
    (round) => round.reason === "no_side" && round.team_id === teamId,
  ));
  const players = stats.players.filter((player) => player.team_id === teamId);
  const rowsOf = (player: UtilityPlayer) => stats.abilities.filter((row) => rowOf(row, player));
  // First choice: the first player who used anything, so the map opens on something to see. A choice is kept across
  // filters (`keepChoices`), so a first choice is made again only for a player with no row in this answer, and said.
  const chosenPlayer = state.player && players.find((item) => samePlayer(item, state.player!));
  const player = chosenPlayer
    ?? players.find((item) => rowsOf(item).some((row) => roundsUsed(row) > 0))
    ?? players[0];
  const abilities = (player ? rowsOf(player) : [])
    .map((row) => ({ row, info: abilityInfo(row.agent, row.ability_id) }))
    // Most used first, as on the board (Lineups), and in key order on a tie.
    .sort((a, b) => roundsUsed(b.row) - roundsUsed(a.row) || abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  // First choice: the ability used in the most rounds, and in key order on a tie. A chosen ability with no row for
  // this player in this answer is named, so it is never swapped silently.
  const chosenAbility = abilities.find((item) => state.abilityId && sameAbility(item.row.ability_id, state.abilityId));
  const ability = chosenAbility
    ?? abilities.reduce<AbilityChoice | undefined>(
      (best, item) => (!best || roundsUsed(item.row) > roundsUsed(best.row) ? item : best), undefined);
  const playerNotFound = Boolean(state.player && !chosenPlayer && player);
  const abilityNotFound = state.abilityId && !chosenAbility && chosenPlayer
    ? abilityInfo(chosenPlayer.agent, state.abilityId).name : undefined;
  const withoutRecord = player ? abilitiesWithoutRecord(player.agent, abilities.map((item) => item.row.ability_id)) : [];
  const places = new Set(ability?.row.overall.places.map(placeKey));
  const present = (place: string | undefined) => (place !== undefined && places.has(place) ? place : undefined);
  const keptPlace = present(state.keptPlace);
  const activePlace = present(state.pointedPlace) ?? keptPlace;
  return {
    teamId, players, sideUnknown, player, playerNotFound, abilityNotFound, abilities, ability, withoutRecord, keptPlace, activePlace,
  };
}
