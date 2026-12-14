"""Find games and rounds in the question's local library."""

from collections.abc import Callable, Iterator
from datetime import date
from typing import Literal

from pydantic import validate_call

from ..agents import agent_name, name_key
from ..catalog import Entry
from ..economy import buy_kind
from ..feed import RoundData
from ..library import READ_ERRORS, PickError
from ..models import BuyKind, Cast, Game, GameDetail, Kill, Round, RoundRef, RoundTeam, Side, Spike, Team, Timeline
from ..teams import game_date_key, game_players, map_key, named_teams, nonblank_text, plain_text, start_date
from ..utility import PLANT_ACTION, recorded_side, timeline_problem
from .results import (
    Coverage,
    CoverageRow,
    ExcludedGame,
    ExcludedRound,
    GameLabel,
    GameRow,
    GameSet,
    PlayerAgent,
    RoundSet,
    Sample,
)
from .source import GameReplay, GameSource

DOES_NOT_HAVE = (
    "Continuous movement",
    "Where an ability landed",
    "Who could see whom, sound, or comms",
    "Tournament names, map picks and bans",
    "Video",
)
ROUND_PROBLEMS = {"times_unusable": "round times unusable", "no_timeline": "round timeline not recorded"}
type SideQuery = Literal["attack", "defense", "attacker", "defender"]
type Winner = Literal["team", "opponent"]


def game_label(game: Game) -> GameLabel:
    names = [nonblank_text(team.name) for team in game.teams[:2]]
    started = start_date(game)
    return GameLabel(
        game_id=nonblank_text(game.id),
        team_one=names[0] if names else None,
        team_two=names[1] if len(names) > 1 else None,
        map=nonblank_text(game.map),
        date=started.date() if started else None,
    )


def side_value(side: SideQuery | None) -> Side | None:
    if side == "attack":
        return "attacker"
    if side == "defense":
        return "defender"
    return side


def side_label(side: Side) -> str:
    return "attack" if side == "attacker" else "defense"


def team_name(team: Team) -> str:
    return nonblank_text(team.name) or nonblank_text(team.id) or "Unknown team"


def round_ref(game_id: str, number: int) -> RoundRef:
    return RoundRef(game_id=game_id, round_number=number)


def exclude(ref: RoundRef, reason: str) -> ExcludedRound:
    return ExcludedRound(game_id=ref.game_id, round_number=ref.round_number, reason=reason)


def has_agents(players: list[PlayerAgent], team: Team, agents: set[str]) -> bool:
    return bool(nonblank_text(team.id)) and agents <= {
        name_key(player.agent) for player in players if team.id == player.team_id and player.agent
    }


def round_team(round_: Round, team: Team) -> RoundTeam | None:
    if not nonblank_text(team.id):
        return None
    return next((reading for reading in round_.teams if team.id == reading.team_id), None)


def coverage_row(sample: Sample, present: list[RoundRef]) -> CoverageRow:
    return CoverageRow(count=len(present) if sample.round_count else None, out_of=sample.round_count, rounds=present)


class FindTools:
    def __init__(self, source: GameSource, open_game_id: str, check_time: Callable[[], None]):
        self.source = source
        self.open_game_id = open_game_id
        self.check_time = check_time

    def entries(self, map_name: str | None) -> list[Entry]:
        key = map_key(map_name)
        return sorted(
            (entry for entry in self.source.entries.values() if key is None or map_key(entry.game.map) == key),
            key=lambda entry: (entry.game.id == self.open_game_id, game_date_key(entry.game)),
            reverse=True,
        )

    def team_matcher(self, selector: str | None) -> Callable[[Team], bool]:
        if selector is None:
            return lambda team: True
        selector = selector.strip()
        directory = named_teams(self.source.entries.values())
        if selector in directory:
            return lambda team: team.id == selector
        name = plain_text(selector)
        if not name:
            return lambda team: False
        matching_ids = {team.id for team in directory.values() if plain_text(team.name or "") == name}
        return lambda team: team.id in matching_ids or plain_text(team.name or "") == name

    def read(self, game_id: str) -> tuple[GameReplay | None, str | None]:
        self.check_time()
        try:
            detail, rounds = self.source.read_game(game_id)
        except PickError as exc:
            return None, str(exc)
        except READ_ERRORS:
            return None, "The game's round records could not be read."
        self.check_time()
        return (detail, rounds), detail.missing.get("rounds")

    def players_in_game(self, game_id: str, rounds: dict[int, RoundData]) -> list[PlayerAgent]:
        def in_round_order():
            for number in sorted(rounds):
                self.check_time()
                yield rounds[number]

        players = game_players(game_id, in_round_order(), {})
        return [
            PlayerAgent(player_id=player_id, player_name=player.name, team_id=player.team_id, agent=agent)
            for player_id, player in players.items()
            for agent in (sorted(player.agents) or [None])
        ]

    def round_records(
        self, detail: GameDetail, rounds: dict[int, RoundData]
    ) -> Iterator[tuple[RoundRef, Round, Timeline | None, str | None]]:
        game_id = detail.game.id
        for round_ in sorted(detail.rounds or [], key=lambda record: record.number):
            self.check_time()
            ref = round_ref(game_id, round_.number)
            data = rounds.get(round_.number)
            timeline = data.timeline(game_id) if data is not None else None
            problem = timeline_problem(data, timeline) if data is not None and timeline is not None else "no_timeline"
            yield ref, round_, timeline, ROUND_PROBLEMS[problem] if problem else None

    @validate_call
    def find_games(
        self,
        name: str,
        /,
        *,
        team: str | None = None,
        opponent: str | None = None,
        map: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        agents: list[str] | None = None,
    ) -> GameSet:
        if date_from and date_to and date_from > date_to:
            raise ValueError("The first date must be on or before the last date.")
        matches_team = self.team_matcher(team)
        matches_opponent = self.team_matcher(opponent)
        agent_keys = {name_key(agent_name(agent)) for agent in agents or []}
        games = []
        refs = []
        game_ids = []
        for entry in self.entries(map):
            self.check_time()
            label = game_label(entry.game)
            if date_from is not None and (label.date is None or label.date < date_from):
                continue
            if date_to is not None and (label.date is None or label.date > date_to):
                continue
            eligible_teams = [
                candidate
                for candidate in entry.game.teams
                if matches_team(candidate)
                and (
                    opponent is None
                    or any(other is not candidate and matches_opponent(other) for other in entry.game.teams)
                )
            ]
            if not eligible_teams and (team is not None or opponent is not None):
                continue
            replay, problem = self.read(entry.game.id)
            players, game_refs = [], None
            if replay is not None:
                detail, rounds = replay
                players = self.players_in_game(entry.game.id, rounds)
                if detail.rounds is not None:
                    game_refs = [
                        round_ref(entry.game.id, number) for number in sorted({r.number for r in detail.rounds})
                    ]
            if agent_keys and not any(has_agents(players, candidate, agent_keys) for candidate in eligible_teams):
                continue
            game_ids.append(entry.game.id)
            refs.extend(game_refs or [])
            games.append(GameRow(label=label, players=players or None, rounds=game_refs, rounds_problem=problem))
        return GameSet(name=name, games=games, sample=Sample(rounds=refs, game_ids=game_ids))

    @validate_call
    def find_rounds(
        self,
        name: str,
        game_set: GameSet,
        /,
        *,
        team: str,
        side: SideQuery | None = None,
        buy_level: BuyKind | None = None,
        pistol: bool | None = None,
        plant_site: str | None = None,
        winner: Winner | None = None,
        end_reason: str | None = None,
    ) -> RoundSet:
        chosen_side = side_value(side)
        matches_team = self.team_matcher(team)
        definition = team.strip()
        filters = [
            f"buy level {buy_level}" if buy_level else None,
            "pistol rounds" if pistol else "non-pistol rounds" if pistol is False else None,
            f"plant site {plant_site}" if plant_site is not None else None,
            f"won by the {winner}" if winner else None,
            f"ended by {end_reason}" if end_reason else None,
        ]
        refs, excluded, problems = [], [], []
        display_team = None
        for row in game_set.games:
            self.check_time()
            game_id = row.label.game_id
            if game_id is None:
                continue
            game = self.source.entries[game_id].game
            teams = [candidate for candidate in game.teams if matches_team(candidate)]
            if len(teams) != 1 or not nonblank_text(teams[0].id):
                reason = (
                    "team is ambiguous"
                    if len(teams) > 1
                    else "team not recorded"
                    if teams
                    else "team not found in this game"
                )
                excluded.extend(exclude(ref, reason) for ref in row.rounds or [])
                if row.rounds is None:
                    problems.append(ExcludedGame(label=row.label, reason=reason))
                continue
            selected = teams[0]
            display_team = display_team or team_name(selected)
            opponents = {other.id for other in game.teams if other is not selected and nonblank_text(other.id)}
            replay, problem = self.read(game_id)
            if problem:
                problems.append(ExcludedGame(label=row.label, reason=problem))
            if replay is None or replay[0].rounds is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in row.rounds or [])
                continue
            for ref, round_, _, reason in self.round_records(*replay):
                if reason is None:
                    reason = round_filter_problem(
                        round_, selected, opponents, chosen_side, buy_level, pistol, plant_site, winner, end_reason
                    )
                if reason:
                    excluded.append(exclude(ref, reason))
                else:
                    refs.append(ref)
        definition = display_team or definition
        if chosen_side is not None:
            definition += f" on {side_label(chosen_side)}"
        definition = ", ".join([definition, *(item for item in filters if item)])
        sample = Sample(rounds=refs, game_ids=[])
        return RoundSet(
            name=name,
            game_set=game_set.name,
            definition=definition,
            rounds=sample.rounds,
            excluded_rounds=excluded,
            unavailable_games=problems,
            sample=sample,
        )

    @validate_call
    def check_coverage(
        self,
        name: str,
        /,
        *,
        team: str,
        map: str | None = None,
        side: SideQuery | None = None,
        agents: list[str] | None = None,
    ) -> Coverage:
        chosen_side = side_value(side)
        agent_names = [agent_name(agent) for agent in agents or []]
        agent_keys = {name_key(agent) for agent in agent_names}
        matches_team = self.team_matcher(team)
        games, game_ids, refs, excluded, problems = [], [], [], [], []
        kills, casts, positions, loadouts, plants = [], [], [], [], []
        display_team = None
        for entry in self.entries(map):
            self.check_time()
            candidates = [candidate for candidate in entry.game.teams if matches_team(candidate)]
            if len(candidates) != 1:
                continue
            selected = candidates[0]
            display_team = display_team or team_name(selected)
            label = game_label(entry.game)
            replay, problem = self.read(entry.game.id)
            if problem:
                problems.append(ExcludedGame(label=label, reason=problem))
            if agent_keys and (
                replay is None or not has_agents(self.players_in_game(entry.game.id, replay[1]), selected, agent_keys)
            ):
                continue
            start = len(refs)
            if replay is not None:
                for ref, round_, timeline, reason in self.round_records(*replay):
                    reading = round_team(round_, selected)
                    if reason is None and chosen_side is not None:
                        side_found = recorded_side(reading.side) if reading else None
                        if side_found != chosen_side:
                            reason = "side not recorded" if side_found is None else "different side"
                    if reason:
                        excluded.append(exclude(ref, reason))
                        continue
                    refs.append(ref)
                    if timeline is not None:
                        events = timeline.events or []
                        if any(isinstance(event, Kill) for event in events):
                            kills.append(ref)
                        if any(isinstance(event, Cast) for event in events):
                            casts.append(ref)
                        if any(player.position is not None for player in timeline.players or []):
                            positions.append(ref)
                        if any(isinstance(event, Spike) and event.action.lower() == PLANT_ACTION for event in events):
                            plants.append(ref)
                    if reading is not None and reading.loadout_value is not None:
                        loadouts.append(ref)
            if chosen_side is None or len(refs) > start:
                games.append(label)
                game_ids.append(entry.game.id)
        sample = Sample(rounds=refs, game_ids=game_ids)
        definition = display_team or team.strip()
        if map and map.strip():
            definition += f" on {map.strip()}"
        if chosen_side:
            definition += f", {side_label(chosen_side)}"
        if agent_names:
            definition += f", with {' and '.join(agent_names)}"
        return Coverage(
            name=name,
            definition=definition,
            games=games,
            sample=sample,
            kills=coverage_row(sample, kills),
            ability_casts=coverage_row(sample, casts),
            positions=coverage_row(sample, positions),
            loadout_value=coverage_row(sample, loadouts),
            spike_plant=coverage_row(sample, plants),
            does_not_have=list(DOES_NOT_HAVE),
            excluded_rounds=excluded,
            unavailable_games=problems,
        )


def round_filter_problem(
    round_: Round,
    team: Team,
    opponents: set[str],
    side: Side | None,
    buy_level: BuyKind | None,
    pistol: bool | None,
    plant_site: str | None,
    winner: Winner | None,
    end_reason: str | None,
) -> str | None:
    # The corrected Spike records have no site or plant coordinates. A player's position cannot supply them.
    if plant_site is not None:
        return "plant site not recorded"
    reading = round_team(round_, team)
    if side is not None:
        side_found = recorded_side(reading.side) if reading else None
        if side_found != side:
            return "side not recorded" if side_found is None else "different side"
    if buy_level is not None or pistol is not None:
        kind = buy_kind(round_.number, reading.loadout_value if reading else None)
        if kind is None:
            return "buy level not recorded"
        if (buy_level is not None and buy_level != kind) or (pistol is not None and pistol != (kind == "pistol")):
            return "different buy level"
    if winner is not None:
        if round_.winner_team_id not in {team.id, *opponents}:
            return "winner not recorded"
        if (round_.winner_team_id == team.id) != (winner == "team"):
            return "different winner"
    if end_reason is not None:
        if not nonblank_text(round_.end_reason):
            return "end reason not recorded"
        if plain_text(round_.end_reason) != plain_text(end_reason):
            return "different end reason"
    return None
