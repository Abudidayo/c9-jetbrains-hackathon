"""Write a count in the form the checker reads."""

from collections.abc import Sequence

from .ability_count import AbilityRow
from .ability_order import AbilityOrderCount
from .checker import MIN_ROUNDS
from .count import HEAT_PART_LABELS, DuelRow, EconomyRow, HeatCount, HeatRow
from .find import side_label
from .results import CountResult, CountRow, RoundMention, RoundSet
from .similar import ResponseRow
from .spike_count import SPIKE_VERBS, SpikeCount, SpikeRow
from .weapon_count import WeaponRow


def _round_words(row: CountRow, round_set: RoundSet) -> str:
    team_id = getattr(row, "team_id", None)
    other_team = team_id is not None and round_set.team_id is not None and team_id != round_set.team_id
    noun = "round" if row.out_of == 1 else "rounds"
    if isinstance(row, DuelRow) or (isinstance(row, EconomyRow) and other_team):
        return noun
    side = round_set.side
    if other_team and side is not None:
        side = "attacker" if side == "defender" else "defender"
    buy = "pistol" if round_set.pistol else round_set.buy_level
    words = [side_label(side)] if side else []
    if buy and not other_team:
        words.append(buy)
    words.append(noun)
    return " ".join(words)


def _winner(row: DuelRow) -> int | None:
    """Which of the two players won more fights, 0 or 1. None when neither did or the wins can't be counted."""
    if not row.fight_count or row.wins_by_player is None:
        return None
    left, right = (row.wins_by_player[player] for player in row.player_ids)
    return None if left == right else int(right > left)


def _duel(row: DuelRow, rounds: str) -> str:
    winner = _winner(row)
    if winner is None:
        return f"{row.names[0]} and {row.names[1]} fought in {row.count} of {row.out_of} {rounds}"
    wins = row.wins_by_player[row.player_ids[winner]]
    fights = "fight" if row.fight_count == 1 else "fights"
    return (
        f"{row.names[winner]} won {wins} of {row.fight_count} {fights} against {row.names[1 - winner]} "
        f"over {row.out_of} {rounds}"
    )


def sentence(row: CountRow, result: CountResult, round_set: RoundSet, games: str = "") -> str | None:
    """The row as one line. `games` says which games it is about, such as "in this game" or "against Paper Rex"."""
    if row.count is None or not row.names:
        return None
    rounds = _round_words(row, round_set)
    tail = f"in {row.count} of {row.out_of} {rounds}"
    who = row.names[0]
    part = getattr(result, "part", None)
    when = f" {HEAT_PART_LABELS[part]}" if part else ""
    if isinstance(row, EconomyRow):
        buy = "an eco" if row.buy_level == "eco" else f"a {row.buy_level}"
        if row.buy_level == "pistol":
            buy += " round"
        line = f"{who} played {buy} {tail}"
    elif isinstance(row, DuelRow):
        line = _duel(row, rounds)
    elif isinstance(result, HeatCount) and isinstance(row, HeatRow):
        recorded = "was recorded" if row.player_id is not None else "were recorded"
        verb = {"moments": recorded, "kills": "got a kill", "deaths": "died"}[result.unit]
        line = f"{who} {verb} in {row.names[1]}{when} {tail}"
    elif isinstance(result, AbilityOrderCount):
        line = f"{who} used {row.names[1]}{when} {tail}"
    elif isinstance(row, WeaponRow | ResponseRow):
        line = f"{who} {row.names[1]} {tail}"
    elif isinstance(result, SpikeCount) and isinstance(row, SpikeRow):
        where = f" at {row.area}" if row.area else ""
        planted = " with a plant" if result.action == "defuse" else ""
        line = f"{who} {SPIKE_VERBS[result.action]}{where} {tail}{planted}"
    elif isinstance(row, AbilityRow):
        where = f" from {row.area}" if row.area else ""
        facing = f", facing {row.facing}," if row.facing else ""
        if row.on_both_teams and len(row.players) == 1 and row.players[0].player_name:
            who += f" ({row.players[0].player_name})"
        line = f"{who} used {row.names[1]}{where}{facing}{when} {tail}"
    else:
        return None
    if row.sample.game_count > 1:
        line += f" across {row.sample.game_count} games"
    if games:
        line += f" {games}"
    return line + (". Only a few rounds." if row.out_of < MIN_ROUNDS else ".")


def claim_events(row: CountRow) -> Sequence[RoundMention]:
    """What the row's sentence is about: the fights the winner won for a duel, otherwise the row's own rounds."""

    if isinstance(row, DuelRow):
        winner = _winner(row)
        return [fight for fight in row.fights if winner is None or fight.killer_id == row.player_ids[winner]]
    return row.rounds


def claim_rounds(row: CountRow) -> list[RoundMention]:
    """The rounds the row's sentence is about: the winner's fights for a duel, the checked rounds for a zero."""

    refs = row.sample.rounds if row.count == 0 else claim_events(row)
    return [
        RoundMention(game_id=game, round_number=number)
        for game, number in dict.fromkeys((ref.game_id, ref.round_number) for ref in refs)
    ]
