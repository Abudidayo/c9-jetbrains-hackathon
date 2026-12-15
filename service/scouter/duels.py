from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Set
from dataclasses import dataclass, field
from itertools import combinations

from .feed import RoundData
from .models import (
    DuelExcludedKill,
    DuelExcludedRound,
    DuelFight,
    DuelGameScope,
    DuelPair,
    DuelPlayer,
    DuelRoster,
    DuelScope,
    DuelStats,
    GameDetail,
    Kill,
)

type PairIds = tuple[str, str]


@dataclass
class PairEvidence:
    rounds: dict[str, list[int]] = field(default_factory=dict)
    fights: list[DuelFight] = field(default_factory=list)

    def result(self, ids: PairIds) -> DuelPair:
        wins = Counter(fight.killer_id for fight in self.fights)
        return DuelPair(
            player_ids=ids,
            fight_count=len(self.fights) or None,
            wins_by_player={player_id: wins[player_id] for player_id in ids} if self.fights else None,
            fights=self.fights,
            counted_over=DuelScope(
                games=[
                    DuelGameScope(game_id=game_id, round_numbers=numbers) for game_id, numbers in self.rounds.items()
                ]
            ),
        )


@dataclass
class GameEvidence:
    rosters: list[DuelRoster]
    scope: DuelGameScope
    pairs: dict[PairIds, PairEvidence]
    excluded_rounds: list[DuelExcludedRound] = field(default_factory=list)
    excluded_kills: list[DuelExcludedKill] = field(default_factory=list)


def opposing_pairs(players: Iterable[str], teams_by_player: dict[str, str]) -> Iterable[PairIds]:
    for left, right in combinations(sorted(players), 2):
        if teams_by_player[left] != teams_by_player[right]:
            yield left, right


def names_a_player(player_id: str) -> bool:
    """A blank player ID names no player: two of them are not known to be one player, or two."""
    return bool(player_id.strip())


def counts_as_fight(kill: Kill) -> bool:
    """Whether the feed's label lets this kill count as a fight: teamkills and self-kills never do (D-031), and two
    blank IDs are not known to be the same player. Duels also needs the two players on opposing teams."""
    return kill.label == "kill" and (kill.killer_id != kill.victim_id or not names_a_player(kill.killer_id))


def collect_duel_evidence(
    detail: GameDetail,
    rounds: dict[int, RoundData],
    *,
    round_numbers: Set[int] | None = None,
    check_time: Callable[[], None] | None = None,
) -> GameEvidence:
    """Count over selected rounds using rosters and team membership from the whole game."""
    game = detail.game
    rosters: dict[str, dict[str, DuelPlayer]] = {team.id: {} for team in game.teams}
    memberships: dict[str, set[str]] = defaultdict(set)
    round_players: dict[int, set[str]] = {}
    round_kills: dict[int, list[Kill] | None] = {}
    for number in sorted(rounds):
        if check_time is not None:
            check_time()
        timeline = rounds[number].timeline(game.id)
        players = round_players[number] = set()
        # One observation can list a player on both teams. The replayed state keeps only one, so read every report.
        for player_id, found in rounds[number].reported_teams.items():
            if names_a_player(player_id):
                memberships[player_id] |= found
        if round_numbers is None or number in round_numbers:
            round_kills[number] = (
                [event for event in timeline.events if isinstance(event, Kill)] if timeline.events is not None else None
            )
        for sample in timeline.players or []:
            player_id, team_id = sample.player_id, sample.team_id
            # A sample with a blank ID can't be told from another player's, in this game or the next, so it is no one.
            # A kill that names that ID is left out with an unknown team.
            if not names_a_player(player_id):
                continue
            if team_id:
                memberships[player_id].add(team_id)
            if not team_id or team_id not in rosters:
                continue
            players.add(player_id)
            roster = rosters[team_id]
            if player_id not in roster:
                roster[player_id] = DuelPlayer(player_id=player_id, team_id=team_id, name=None, agent=None)
            player = roster[player_id]
            player.name = sample.name or player.name
            player.agent = sample.agent or player.agent

    ambiguous = {player_id for player_id, teams in memberships.items() if len(teams) > 1}
    teams_by_player = {
        player_id: team_id for team_id, roster in rosters.items() for player_id in roster if player_id not in ambiguous
    }
    game_evidence = GameEvidence(
        rosters=[
            DuelRoster(game_id=game.id, team_id=team_id, players=[roster[player_id] for player_id in sorted(roster)])
            for team_id, roster in rosters.items()
        ],
        scope=DuelGameScope(game_id=game.id, round_numbers=[]),
        pairs={pair: PairEvidence() for pair in opposing_pairs(teams_by_player, teams_by_player)},
    )

    for number, kills in round_kills.items():
        if check_time is not None:
            check_time()
        if kills is None or rounds[number].times_unusable:
            game_evidence.excluded_rounds.append(
                DuelExcludedRound(
                    game_id=game.id,
                    round_number=number,
                    reason="times_unusable" if rounds[number].times_unusable else "no_timeline",
                )
            )
            continue

        round_pairs = set(opposing_pairs(round_players[number] & teams_by_player.keys(), teams_by_player))
        for kill in kills:
            if not counts_as_fight(kill):
                continue
            left, right = sorted((kill.killer_id, kill.victim_id))
            left_team, right_team = teams_by_player.get(left), teams_by_player.get(right)
            fight = {
                "game_id": game.id,
                "round_number": number,
                "at": kill.at,
                "killer_id": kill.killer_id,
                "victim_id": kill.victim_id,
            }
            if left_team is None or right_team is None:
                reason = "ambiguous_team" if left in ambiguous or right in ambiguous else "unknown_team"
                game_evidence.excluded_kills.append(DuelExcludedKill(**fight, reason=reason))
            elif left_team != right_team:
                # A corrected kill proves this pair met, even if one player has no sample in this round.
                pair = (left, right)
                round_pairs.add(pair)
                game_evidence.pairs[pair].fights.append(DuelFight(**fight))

        if round_pairs:
            game_evidence.scope.round_numbers.append(number)
            for pair in round_pairs:
                game_evidence.pairs[pair].rounds.setdefault(game.id, []).append(number)
        else:
            game_evidence.excluded_rounds.append(
                DuelExcludedRound(game_id=game.id, round_number=number, reason="no_opposing_players")
            )
    return game_evidence


def count_duels(games: Iterable[GameEvidence], player_ids: frozenset[str] = frozenset()) -> DuelStats:
    rosters: list[DuelRoster] = []
    game_scopes: list[DuelGameScope] = []
    excluded_rounds: list[DuelExcludedRound] = []
    excluded_kills: list[DuelExcludedKill] = []
    pairs: dict[PairIds, PairEvidence] = {}

    for game in games:
        rosters.extend(game.rosters)
        game_scopes.append(game.scope)
        excluded_rounds.extend(game.excluded_rounds)
        excluded_kills.extend(game.excluded_kills)
        for ids, evidence in game.pairs.items():
            if player_ids.issubset(ids):
                merged = pairs.setdefault(ids, PairEvidence())
                merged.rounds.update(evidence.rounds)
                merged.fights.extend(evidence.fights)

    if len(player_ids) == 2:
        # The coach asked about this exact pair. Missing evidence is reported as missing, never dropped.
        pairs.setdefault(tuple(sorted(player_ids)), PairEvidence())

    return DuelStats(
        rosters=rosters,
        pairs=[pairs[ids].result(ids) for ids in sorted(pairs)],
        counted_over=DuelScope(games=game_scopes),
        excluded_rounds=excluded_rounds,
        excluded_kills=excluded_kills,
    )
