"""The score after each round, counted from the round results."""

from collections.abc import Iterable

from .models import TeamScore


def running_score(rounds: Iterable[tuple[int, str | None]], team_ids: list[str]) -> dict[int, list[TeamScore] | None]:
    """Rounds won by each team up to and including each round, keyed by round number.

    A score is only known while every round from 1 has a recorded winner from this game. From the first gap in the
    round numbers or the first unknown winner on, the score is None for that round and every round after it.
    """
    wins = dict.fromkeys(team_ids, 0)
    known = True
    expected = 1
    result: dict[int, list[TeamScore] | None] = {}
    for number, winner in sorted(rounds):
        known = known and number == expected and winner in wins
        expected = number + 1
        if known:
            wins[winner] += 1
        result[number] = [TeamScore(team_id=t, rounds_won=wins[t]) for t in team_ids] if known else None
    return result
