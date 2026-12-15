"""Count selected rounds with the Economy and Duels panels' evidence."""

from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime

from pydantic import BaseModel, Field, validate_call

from ..duels import GameEvidence, collect_duel_evidence, count_duels, names_a_player
from ..economy import RULE, economy
from ..models import BuyKind, DuelFight, Game, RoundRef, Team, TeamBuy
from ..teams import nonblank_text
from ..utility import seconds_since, shown
from .find import FindTools, exclude, game_label, round_ref, team_name
from .results import (
    CountByGame,
    CountByOpponent,
    CountResult,
    CountRow,
    ExcludedGame,
    ExcludedRound,
    GameLabel,
    PlayerAgent,
    RoundMention,
    RoundSet,
    Sample,
)

BUY_KINDS: tuple[BuyKind, ...] = ("pistol", "eco", "half buy", "full buy")
DUEL_ROUND_REASONS = {
    "no_timeline": "round timeline not recorded",
    "times_unusable": "round times could not be used",
    "no_opposing_players": "no opposing players were recorded in this round",
}
DUEL_KILL_REASONS = {
    "ambiguous_team": "the records put a player on more than one team",
    "unknown_team": "a player's team was not recorded",
}
# A kill with a blank killer or victim ID doesn't say who that player was. It may have been a fight of any pair with
# the player it does name, or of any pair at all when it names neither, so those pairs leave its round out.
UNNAMED_KILL_REASON = "the kill does not say who one of its players was"
UNSURE_ROUND_REASON = "a kill in this round does not say who one of its players was, so it may have been their fight"
# The lowest and highest team loadout values of each buy level, by the Economy panel's rule.
LOADOUT_VALUES: dict[BuyKind, tuple[int | None, int | None]] = {
    "pistol": (None, None),
    "eco": (None, RULE.half_buy_from - 1),
    "half buy": (RULE.half_buy_from, RULE.full_buy_from - 1),
    "full buy": (RULE.full_buy_from, None),
}


class EconomyBuy(TeamBuy):
    game_id: str


class EconomyRow(CountRow):
    team_id: str
    buy_level: BuyKind
    # A claim about this row can give these, and only these, as its threshold.
    min_loadout_value: int | None = Field(
        description="Pistol rounds go by round number, and an eco has no lowest loadout value."
    )
    max_loadout_value: int | None = Field(
        description="Pistol rounds go by round number, and a full buy has no highest loadout value."
    )
    buys: list[EconomyBuy]


class EconomyRule(BaseModel):
    pistol_rounds: list[int]
    min_half_buy_loadout: int
    min_full_buy_loadout: int
    max_half_buy_loadout: int
    max_eco_loadout: int


class EconomyCount(CountResult):
    rule: EconomyRule


class DuelEvent(RoundMention):
    killer_id: str
    victim_id: str


class ExcludedDuelKill(DuelEvent):
    reason: str


class DuelCountPlayer(PlayerAgent):
    game_id: str
    player_id: str


class DuelRow(CountRow):
    player_ids: tuple[str, str]
    players: list[DuelCountPlayer]
    fight_count: int | None = Field(description="No round was available to count.")
    wins_by_player: dict[str, int] | None = Field(description="No round was available to count.")
    fights: list[DuelEvent]


class DuelCount(CountResult):
    excluded_kills: list[ExcludedDuelKill]


@dataclass
class TeamBuys:
    buys: list[EconomyBuy] = field(default_factory=list)
    left_out: list[ExcludedRound] = field(default_factory=list)


def mention(ref: RoundRef) -> RoundMention:
    return RoundMention(game_id=ref.game_id, round_number=ref.round_number)


def duel_event(fight: DuelFight, starts: dict[RoundRef, datetime | None]) -> DuelEvent:
    start = starts.get(round_ref(fight.game_id, fight.round_number))
    return DuelEvent(
        game_id=fight.game_id,
        round_number=fight.round_number,
        seconds=shown(seconds_since(start, fight.at)) if start is not None else None,
        killer_id=fight.killer_id,
        victim_id=fight.victim_id,
    )


def resolve_player(selector: str, players: Iterable[DuelCountPlayer]) -> str:
    key = selector.strip().casefold()
    matches = {
        player.player_id
        for player in players
        if key and (key == player.player_id.casefold() or key == (player.player_name or "").strip().casefold())
    }
    if not matches:
        raise ValueError(f"No player matches {selector!r} in the round set's games.")
    if len(matches) > 1:
        raise ValueError(f"More than one player matches {selector!r} in the round set's games. Ask by player id.")
    return matches.pop()


def roster_players(games: Iterable[GameEvidence]) -> list[DuelCountPlayer]:
    return [
        DuelCountPlayer(
            game_id=roster.game_id,
            player_id=player.player_id,
            player_name=player.name,
            team_id=player.team_id,
            agent=player.agent,
        )
        for game in games
        for roster in game.rosters
        for player in roster.players
    ]


class CountTools:
    def __init__(self, find: FindTools):
        self.find = find

    def _game(self, game_id: str) -> Game | None:
        entry = self.find.source.entries.get(game_id)
        return entry.game if entry is not None else None

    def _rounds_by_game(self, round_set: RoundSet) -> dict[str, list[RoundRef]]:
        by_game = defaultdict(list)
        for ref in round_set.sample.rounds:
            self.find.check_time()
            by_game[ref.game_id].append(ref)
        return dict(by_game)

    def _game_labels(self, game_ids: Iterable[str]) -> list[GameLabel]:
        return [
            game_label(game) if (game := self._game(game_id)) is not None else GameLabel(game_id=game_id)
            for game_id in game_ids
        ]

    def _breakdown(
        self,
        sample: Sample,
        labels: list[GameLabel],
        team_id: str | None,
        rows_for: Callable[[list[str], Sample], list[CountRow]],
        no_team: str,
    ) -> tuple[list[CountByGame], list[CountByOpponent], list[ExcludedGame]]:
        # A round set that spans several games is split per game, each of its games, including one in which no round
        # could be counted, and per opponent of the counted team. A game that no opponent split has is listed with
        # the reason, no_team when there is no counted team.
        if len(labels) < 2:
            return [], [], []
        round_groups: dict[str, list[RoundRef]] = defaultdict(list)
        for ref in sample.rounds:
            round_groups[ref.game_id].append(ref)

        by_game, by_opponent, without_opponent = [], [], []
        rows_by_game = {}
        opponents: dict[tuple[str, str], tuple[Team, list[str]]] = {}
        for label in labels:
            self.find.check_time()
            game_id = label.game_id
            here = Sample(rounds=round_groups[game_id], game_ids=[])
            rows = rows_for([game_id], here)
            rows_by_game[game_id] = rows
            by_game.append(CountByGame(game=label, rows=rows))
            if team_id is None:
                reason = no_team
            elif (game := self._game(game_id)) is None:
                reason = "game details not available"
            elif sum(team.id == team_id for team in game.teams) != 1:
                reason = "the counted team is not recorded once in this game"
            elif len(others := [team for team in game.teams if team.id != team_id]) != 1:
                reason = "this game does not record one other team"
            elif nonblank_text(others[0].id):
                opponents.setdefault(("id", others[0].id), (others[0], []))[1].append(game_id)
                continue
            elif name := nonblank_text(others[0].name):
                opponents.setdefault(("name", name), (others[0], []))[1].append(game_id)
                continue
            else:
                reason = "the opponent has neither an ID nor a name"
            without_opponent.append(ExcludedGame(label=label, reason=reason))

        for other, game_ids in opponents.values():
            self.find.check_time()
            if len(game_ids) == 1:
                rows = rows_by_game[game_ids[0]]
            else:
                over = Sample(rounds=[ref for game_id in game_ids for ref in round_groups[game_id]], game_ids=[])
                rows = rows_for(game_ids, over)
            by_opponent.append(CountByOpponent(opponent=self.find.team_label(other), game_ids=game_ids, rows=rows))
        return by_game, by_opponent, without_opponent

    def _economy_rows(
        self,
        games: Iterable[dict[str, TeamBuys]],
        sample: Sample,
        team_labels: dict[str, str],
        team_names: dict[str, str],
    ) -> list[CountRow]:
        combined: dict[str, TeamBuys] = {}
        sample_refs = set(sample.rounds)
        for evidence in games:
            self.find.check_time()
            # A team's denominator draws only from games it played. Leave out missing records in those games.
            for team_id, found in evidence.items():
                team = combined.setdefault(team_id, TeamBuys())
                team.buys.extend(found.buys)
                team.left_out.extend(
                    loss for loss in found.left_out if round_ref(loss.game_id, loss.round_number) in sample_refs
                )
        rows = []
        for team_id, team in combined.items():
            self.find.check_time()
            buys_by_kind = defaultdict(list)
            refs = []
            for buy in team.buys:
                self.find.check_time()
                buys_by_kind[buy.kind].append(buy)
                refs.append(round_ref(buy.game_id, buy.round_number))
            over = Sample(rounds=refs, game_ids=[])
            for kind in BUY_KINDS:
                buys = buys_by_kind[kind]
                rounds = [RoundMention(game_id=buy.game_id, round_number=buy.round_number) for buy in buys]
                lowest, highest = LOADOUT_VALUES[kind]
                rows.append(
                    EconomyRow(
                        label=f"{team_labels[team_id]}, {kind}",
                        # A team named like another team in the library is still called by its name in prose.
                        names=[team_names[team_id], kind],
                        team_id=team_id,
                        buy_level=kind,
                        min_loadout_value=lowest,
                        max_loadout_value=highest,
                        count=len(rounds) if over.round_count else None,
                        out_of=over.round_count,
                        rounds=rounds,
                        left_out=team.left_out,
                        sample=over,
                        buys=buys,
                    )
                )
        return rows

    @validate_call
    def economy(self, name: str, round_set: RoundSet, /, *, team: str | None = None) -> EconomyCount:
        # One team per result, the round set's team unless another is asked for, so a claim that names the other team
        # for context, as in "Cloud9 played an eco against Team Liquid", names one row of the result.
        if team is None:
            team = round_set.team_id
        matches_team = self.find.team_matcher(team)
        refs_by_game = self._rounds_by_game(round_set)
        evidence: dict[str, dict[str, TeamBuys]] = {}
        team_labels: dict[str, str] = {}
        team_names: dict[str, str] = {}
        kept, excluded = [], []

        for game_id, refs in refs_by_game.items():
            self.find.check_time()
            game = self._game(game_id)
            if game is None:
                excluded.extend(exclude(ref, "game no longer available") for ref in refs)
                continue
            matches = [(candidate, matches_team(candidate, game)) for candidate in game.teams]
            teams = [candidate for candidate, found in matches if found is True]
            if not teams or (team is not None and len(teams) > 1):
                if teams:
                    reason = "team is ambiguous"
                elif not matches or any(found is None for _, found in matches):
                    reason = "team not recorded"
                else:
                    reason = "team not found in this game"
                excluded.extend(exclude(ref, reason) for ref in refs)
                continue

            game_buys = evidence[game_id] = {selected.id: TeamBuys() for selected in teams}
            for selected in teams:
                if selected.id not in team_labels:
                    team_labels[selected.id] = self.find.team_label(selected)
                    team_names[selected.id] = team_name(selected)
            replay, problem = self.find.read(game_id)
            if replay is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in refs)
                continue
            detail, _ = replay
            panel = economy(
                detail,
                team_id=teams[0].id if team is not None else None,
                round_numbers={ref.round_number for ref in refs},
                check_time=self.find.check_time,
            )
            buys = {(buy.round_number, buy.team_id): buy for buy in panel.buys or []}
            available = {record.number for record in detail.rounds or []}
            for ref in refs:
                self.find.check_time()
                if ref.round_number not in available:
                    excluded.append(exclude(ref, problem or "round records not available"))
                    continue
                counted = False
                for team_id, totals in game_buys.items():
                    buy = buys.get((ref.round_number, team_id))
                    if buy is None or buy.kind is None:
                        reason = "team buy not recorded" if buy is None else "team loadout value not recorded"
                        totals.left_out.append(exclude(ref, reason))
                    else:
                        counted = True
                        totals.buys.append(EconomyBuy(game_id=game_id, **buy.model_dump(exclude={"missing"})))
                if counted:
                    kept.append(ref)
                else:
                    excluded.append(exclude(ref, "loadout value not recorded for the selected teams"))

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            return self._economy_rows(
                (evidence[game_id] for game_id in game_ids if game_id in evidence), sample, team_labels, team_names
            )

        sample = Sample(rounds=kept, game_ids=[])
        games = self._game_labels(refs_by_game)
        # The opponents are the counted team's.
        counted_team = next(iter(team_labels)) if len(team_labels) == 1 else None
        no_team = (
            "the result counts more than one team, so it has no one opponent"
            if team_labels
            else "the result counts no team, so it has no opponent"
        )
        by_game, by_opponent, games_without_opponent = self._breakdown(sample, games, counted_team, rows_for, no_team)
        return EconomyCount(
            name=name,
            tool="economy",
            round_set=round_set.name,
            definition=f"Rounds by the buy level of {' and '.join(team_labels.values()) or team or 'each team'} in "
            f"{round_set.name} ({round_set.definition}).",
            filters={"team": team},
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Economy",
            rule=EconomyRule(
                pistol_rounds=RULE.pistol_rounds,
                min_half_buy_loadout=RULE.half_buy_from,
                min_full_buy_loadout=RULE.full_buy_from,
                max_half_buy_loadout=RULE.full_buy_from - 1,
                max_eco_loadout=RULE.half_buy_from - 1,
            ),
        )

    def _duel_rows(
        self,
        games: list[GameEvidence],
        sample: Sample,
        player_ids: frozenset[str],
        players: list[DuelCountPlayer],
        starts: dict[RoundRef, datetime | None],
    ) -> list[CountRow]:
        totals = count_duels(games, player_ids)
        players_by_id = defaultdict(list)
        for player in players:
            players_by_id[player.player_id].append(player)
        game_ids = {game.scope.game_id for game in games}
        # The rounds of the kills left out that don't say who one of their players was, with the player each names,
        # or a blank ID for one that names neither, as it may have been any pair's fight.
        unsure: dict[RoundRef, set[str]] = defaultdict(set)
        for game in games:
            for kill in game.excluded_kills:
                named = {player_id for player_id in (kill.killer_id, kill.victim_id) if names_a_player(player_id)}
                if len(named) < 2:
                    unsure[round_ref(kill.game_id, kill.round_number)].update(named or {""})
        rows = []
        for pair in totals.pairs:
            self.find.check_time()
            counted = [
                round_ref(game.game_id, number) for game in pair.counted_over.games for number in game.round_numbers
            ]
            # A round with such a kill that names one of the two, or no one, may hold a fight between them: the count
            # can't say whether they fought in it, or how often.
            doubtful = {ref for ref in counted if ref in unsure and unsure[ref] & {"", *pair.player_ids}}
            over = Sample(rounds=[ref for ref in counted if ref not in doubtful], game_ids=[])
            counted_refs = set(counted)
            # Only a game in which the two played on opposing teams can leave a round out for the pair. The rounds of
            # the other games are outside the pair's count, and the checker turns down a round any row left out.
            pair_games = {game.scope.game_id for game in games if pair.player_ids in game.pairs}
            left_out = []
            for ref in sample.rounds:
                self.find.check_time()
                if ref.game_id not in pair_games:
                    continue
                if ref in doubtful:
                    left_out.append(exclude(ref, UNSURE_ROUND_REASON))
                elif ref not in counted_refs:
                    left_out.append(exclude(ref, "the records do not put both players on opposing teams in this round"))
            kept = [fight for fight in pair.fights if round_ref(fight.game_id, fight.round_number) not in doubtful]
            wins = Counter(fight.killer_id for fight in kept)
            fights = [duel_event(fight, starts) for fight in kept]
            fought_in = {(fight.game_id, fight.round_number) for fight in fights}
            rounds = [mention(ref) for ref in over.rounds if (ref.game_id, ref.round_number) in fought_in]
            names, playing = [], []
            for player_id in pair.player_ids:
                local = [player for player in players_by_id[player_id] if player.game_id in game_ids]
                # A game with no roster, as when none of its rounds could be read, has the player's name from the
                # round set's other games.
                names.append(
                    next(
                        (player.player_name for player in (*local, *players_by_id[player_id]) if player.player_name),
                        player_id,
                    )
                )
                playing.extend(local)
            rows.append(
                DuelRow(
                    label=" against ".join(names),
                    names=names,
                    player_ids=pair.player_ids,
                    players=playing,
                    count=len(rounds) if over.round_count else None,
                    out_of=over.round_count,
                    rounds=rounds,
                    left_out=left_out,
                    sample=over,
                    fight_count=len(kept) if over.round_count else None,
                    wins_by_player={player_id: wins[player_id] for player_id in pair.player_ids}
                    if over.round_count
                    else None,
                    fights=fights,
                )
            )
        return rows

    @validate_call
    def duels(
        self, name: str, round_set: RoundSet, /, *, player: str | None = None, against: str | None = None
    ) -> DuelCount:
        refs_by_game = self._rounds_by_game(round_set)
        evidence: dict[str, GameEvidence] = {}
        starts: dict[RoundRef, datetime | None] = {}
        kept, excluded, excluded_kills = [], [], []
        for game_id, refs in refs_by_game.items():
            self.find.check_time()
            if self._game(game_id) is None:
                excluded.extend(exclude(ref, "game no longer available") for ref in refs)
                continue
            replay, problem = self.find.read(game_id)
            if replay is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in refs)
                continue
            detail, data = replay
            game = evidence[game_id] = collect_duel_evidence(
                detail, data, round_numbers={ref.round_number for ref in refs}, check_time=self.find.check_time
            )
            counted = set(game.scope.round_numbers)
            reasons = {round_.round_number: DUEL_ROUND_REASONS[round_.reason] for round_ in game.excluded_rounds}
            for ref in refs:
                self.find.check_time()
                number = ref.round_number
                if number in data:
                    starts[ref] = data[number].started_at
                if number in counted:
                    kept.append(ref)
                else:
                    excluded.append(exclude(ref, reasons.get(number, problem or "round records not available")))
            for kill in game.excluded_kills:
                event = duel_event(kill, starts)
                named = names_a_player(kill.killer_id) and names_a_player(kill.victim_id)
                reason = DUEL_KILL_REASONS[kill.reason] if named else UNNAMED_KILL_REASON
                excluded_kills.append(ExcludedDuelKill(**event.model_dump(exclude={"missing"}), reason=reason))

        players = roster_players(evidence.values())
        selectors = [selector for selector in (player, against) if selector is not None]
        # With no round to read there is no roster to look a player up in, and no fight to count.
        player_ids = frozenset(resolve_player(selector, players) for selector in selectors) if evidence else frozenset()
        if evidence and len(player_ids) != len(selectors):
            raise ValueError("Ask about two different players.")

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            return self._duel_rows(
                [evidence[game_id] for game_id in game_ids if game_id in evidence], sample, player_ids, players, starts
            )

        sample = Sample(rounds=kept, game_ids=[])
        games = self._game_labels(refs_by_game)
        by_game, by_opponent, games_without_opponent = self._breakdown(
            sample, games, round_set.team_id, rows_for, "the round set has no team, so it has no opponent"
        )
        return DuelCount(
            name=name,
            tool="duels",
            round_set=round_set.name,
            definition=f"Rounds with a fight between opposing players in {round_set.name} ({round_set.definition}).",
            filters={"player": player, "against": against},
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            excluded_kills=excluded_kills,
            opens_in="Duels",
        )
