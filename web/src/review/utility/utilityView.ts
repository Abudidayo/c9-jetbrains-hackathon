import { abilitiesWithoutRecord, abilityInfo, abilityKeyOrder, type AbilityInfo } from "../../map";
import type { PlayerChoice, UtilityAbility, UtilityPlayer, UtilityState, UtilityStats } from "./useUtilityState";

export interface AbilityChoice {
  row: UtilityAbility;
  info: AbilityInfo;
}

/** What the Utility tab shows for the coach's choices, with a sensible first choice where none was made yet. */
export interface UtilityView {
  teamId: string | undefined;
  players: UtilityPlayer[];
  player: UtilityPlayer | undefined;
  abilities: AbilityChoice[];
  ability: AbilityChoice | undefined;
  /** The agent's abilities with no recorded inventory or use, by name. */
  withoutRecord: string[];
}

const samePlayer = (player: UtilityPlayer, choice: PlayerChoice) =>
  player.player_id === choice.playerId && player.agent === choice.agent;
const rowOf = (row: UtilityAbility, player: UtilityPlayer) =>
  row.team_id === player.team_id && row.player_id === player.player_id && row.agent === player.agent;
const roundsUsed = (row: UtilityAbility) => row.overall.rounds_used.length;

export function utilityView(stats: UtilityStats, state: Pick<UtilityState, "teamId" | "player" | "abilityId">,
  firstTeamId: string | undefined): UtilityView {
  const teamId = state.teamId ?? firstTeamId;
  const players = stats.players.filter((player) => player.team_id === teamId);
  const rowsOf = (player: UtilityPlayer) => stats.abilities.filter((row) => rowOf(row, player));
  // First choice: the first player who used anything, so the map opens on something to see.
  const player = (state.player && players.find((item) => samePlayer(item, state.player!)))
    ?? players.find((item) => rowsOf(item).some((row) => roundsUsed(row) > 0))
    ?? players[0];
  const abilities = (player ? rowsOf(player) : [])
    .map((row) => ({ row, info: abilityInfo(row.agent, row.ability_id) }))
    .sort((a, b) => abilityKeyOrder(a.info) - abilityKeyOrder(b.info));
  // First choice: the ability used in the most rounds, and in key order on a tie.
  const ability = abilities.find((item) => item.row.ability_id === state.abilityId)
    ?? abilities.reduce<AbilityChoice | undefined>(
      (best, item) => (!best || roundsUsed(item.row) > roundsUsed(best.row) ? item : best), undefined);
  const withoutRecord = player ? abilitiesWithoutRecord(player.agent, abilities.map((item) => item.row.ability_id)) : [];
  return { teamId, players, player, abilities, ability, withoutRecord };
}
