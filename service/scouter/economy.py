"""What each team bought each round, and the one rule that names the kind of round (DECISIONS D-032)."""

from collections.abc import Callable, Set
from typing import get_args

from .feed import RoundData
from .models import BuyKind, BuyRule, Economy, GameDetail, PlayerLoadout, TeamBuy

PISTOL_ROUNDS = (1, 13)  # The first round of each half. Overtime rounds are never pistol rounds.
FULL_BUY_FROM = 17_500  # Team loadout value at the end of the buy phase.
HALF_BUY_FROM = 10_000

RULE = BuyRule(
    pistol_rounds=list(PISTOL_ROUNDS),
    full_buy_from=FULL_BUY_FROM,
    half_buy_from=HALF_BUY_FROM,
    summary=(
        f"Rounds {PISTOL_ROUNDS[0]} and {PISTOL_ROUNDS[1]} are pistol rounds. Any other round is a full buy at a team "
        f"loadout value of {FULL_BUY_FROM:,} or more, a half buy from {HALF_BUY_FROM:,} to {FULL_BUY_FROM - 1:,}, "
        f"and an eco below {HALF_BUY_FROM:,}."
    ),
)


def buy_kind(round_number: int, loadout_value: int | None) -> BuyKind | None:
    """Name the kind of round, or None when the loadout value that decides it was not recorded."""
    if round_number in PISTOL_ROUNDS:
        # The round number alone makes a pistol round, even when the loadout value is missing (D-032, agreed with
        # the team). The missing value is still reported as missing on the entry.
        return "pistol"
    if loadout_value is None:
        return None
    if loadout_value >= FULL_BUY_FROM:
        return "full buy"
    if loadout_value >= HALF_BUY_FROM:
        return "half buy"
    return "eco"


def ultimate_points_needed(rounds: dict[int, RoundData]) -> dict[tuple[str, str | None], int | None]:
    """The points each player's ultimate needs, by player and agent, read from the same game (D-057).

    The feed records a player's ultimate points and whether the ultimate is ready, but not the points it needs. Those
    are the points held whenever it was ready at barrier drop. They are known only when every such reading gives the
    same number and every reading while it was not ready is lower; otherwise they stay unknown, never guessed.
    """
    ready: dict[tuple[str, str | None], set[int]] = {}
    building: dict[tuple[str, str | None], set[int]] = {}
    for round_ in rounds.values():
        for team in round_.economy.values():
            for player in team.get("players") or []:
                if player.ultimate_points is None or player.ultimate_ready is None:
                    continue
                readings = ready if player.ultimate_ready else building
                readings.setdefault((player.player_id, player.agent), set()).add(player.ultimate_points)
    # A present key with no value distinguishes conflicting reports from no ready reading.
    needed: dict[tuple[str, str | None], int | None] = {}
    for key, held in ready.items():
        points = next(iter(held))
        consistent = len(held) == 1 and all(lower < points for lower in building.get(key, ()))
        needed[key] = points if consistent else None
    return needed


def _players(
    rounds: dict[int, RoundData] | None,
    round_number: int,
    team_id: str,
    needed: dict[tuple[str, str | None], int | None],
    patch: str | None,
) -> list[PlayerLoadout] | None:
    """Each player's loadout in a round. Without the round records it is unknown (None), never an empty list."""
    if rounds is None:
        return None
    players = rounds[round_number].economy.get(team_id, {}).get("players")
    if players is None:
        return None
    return [player.with_ultimate_requirement(needed, patch) for player in players]


def economy(
    detail: GameDetail,
    kinds: set[BuyKind] | None = None,
    team_id: str | None = None,
    *,
    rounds: dict[int, RoundData] | None = None,
    round_numbers: Set[int] | None = None,
    check_time: Callable[[], None] | None = None,
    patch: str | None = None,
) -> Economy:
    """Each team's buy, optionally limited by round number, buy kind or team. `patch`, the game's patch, gives the
    points an ultimate needs from the rules file when the game never shows them (D-061)."""
    buys = None
    needed = ultimate_points_needed(rounds) if rounds is not None else {}
    if detail.rounds is not None:
        buys = []
        for round_ in detail.rounds:
            if check_time is not None:
                check_time()
            if round_numbers is not None and round_.number not in round_numbers:
                continue
            buys.extend(
                TeamBuy(
                    round_number=round_.number,
                    team_id=team.team_id,
                    side=team.side,
                    credits=team.credits,
                    loadout_value=team.loadout_value,
                    players=_players(rounds, round_.number, team.team_id, needed, patch),
                    kind=buy_kind(round_.number, team.loadout_value),
                )
                for team in round_.teams
                if team_id in (None, team.team_id)
            )
        if kinds:
            buys = [buy for buy in buys if buy.kind in kinds]
    return Economy(
        game_id=detail.game.id,
        rule=RULE,
        kinds=[kind for kind in get_args(BuyKind.__value__) if not kinds or kind in kinds],
        team_ids=[team.id for team in detail.game.teams if team_id in (None, team.id)],
        buys=buys,
    )
