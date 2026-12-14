"""Find games and rounds in the question's local library."""

import re
from collections import defaultdict
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from pydantic import validate_call

from ..agents import agent_name, name_key
from ..catalog import Entry
from ..duels import counts_as_fight
from ..economy import buy_kind
from ..feed import RoundData
from ..library import ABILITIES_UNREADABLE, READ_ERRORS, PickError
from ..models import (
    BuyKind,
    Cast,
    Game,
    Kill,
    Round,
    RoundEvent,
    RoundRef,
    RoundTeam,
    Side,
    Spike,
    Team,
    UnreadableGame,
)
from ..teams import game_date_key, map_key, named_teams, nonblank_text, plain_text, read_game_players, start_date
from ..utility import PLANT_ACTION, recorded_side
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
# The spike actions the Replay reads as the spike defused or exploded (web/src/map/frame.ts). Both follow a plant.
AFTER_PLANT = frozenset({"player-completed-defusebomb", "player-completed-explodebomb"})
# An end reason that says the spike was defused or exploded, in the words the Replay reads (web/src/review/
# roundResult.ts), also when run together, as in "SpikeDefused".
SPIKE_ENDING = re.compile(r"defus|explo|deton")
type SideQuery = Literal["attack", "defense", "attacker", "defender"]
type Winner = Literal["team", "opponent"]
type Match = bool | None  # None when the records can't tell.


def game_label(game: Game) -> GameLabel:
    names = [nonblank_text(team.name) for team in game.teams[:2]]
    started = start_date(game)
    return GameLabel(
        game_id=nonblank_text(game.id),
        team_one=names[0] if names else None,
        team_two=names[1] if len(names) > 1 else None,
        map=nonblank_text(game.map),
        date=started.date() if started else None,
        source=game.source,
    )


def unreadable_game(problem: UnreadableGame) -> ExcludedGame:
    """A game in the library whose details could not be read, so it may match any question."""
    return ExcludedGame(label=GameLabel(game_id=nonblank_text(problem.id)), reason=problem.reason)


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


def agents_played(players: list[PlayerAgent], team: Team, agents: set[str]) -> Match:
    """Whether the team played all these agents in the game, or None when its records can't tell: a player on the
    team with no recorded agent, or a player whose team is not recorded, could have played one of them. So could
    another player without an id, as in each event the reader keeps one report for each player id."""
    if not nonblank_text(team.id):
        return None
    team_players = [player for player in players if player.team_id == team.id]
    missing = agents - {name_key(player.agent) for player in team_players if player.agent}
    if not missing:
        return True
    if not team_players or any(player.agent is None for player in team_players):
        return None
    if any(
        player.team_id is None and (player.agent is None or name_key(player.agent) in missing) for player in players
    ):
        return None
    if any(player.player_id is None for player in players):
        return None
    return False


def rules_out(
    players: list[PlayerAgent], records: list[Round] | None, team: Team, agents: set[str], side: Side | None
) -> bool:
    """Whether the agents or side asked for rule this team out: the records show it did not play all the agents, or
    give its side in every round and none is this side."""
    if agents and agents_played(players, team, agents) is False:
        return True
    if side is None or not records:
        return False
    sides = {recorded_side(reading.side) if reading else None for reading in (round_team(r, team) for r in records)}
    return side not in sides and None not in sides


def on_a_game_team(team_id: str | None, game: Game) -> Match:
    """Whether a player the records put on this team is on one of the game's teams. None when the records give the
    player no team, or a team other than the game's while one of the game's teams has no id, as it may be that one."""
    known = {team.id for team in game.teams if nonblank_text(team.id)}
    if team_id in known:
        return True
    return False if team_id is not None and len(known) == len(game.teams) else None


def round_team(round_: Round, team: Team) -> RoundTeam | None:
    if not nonblank_text(team.id):
        return None
    return next((reading for reading in round_.teams if team.id == reading.team_id), None)


def spike_went_off(round_: Round, events: Sequence[RoundEvent]) -> bool:
    """Whether the round's records say the spike was defused or exploded, which needs a plant."""
    if any(isinstance(event, Spike) and event.action.lower() in AFTER_PLANT for event in events):
        return True
    return bool(round_.end_reason and SPIKE_ENDING.search(plain_text(round_.end_reason)))


@dataclass
class Tally:
    """A coverage row as it is counted: the rounds it was checked in, the ones that record the item, and the ones it
    could not be checked in."""

    checked: list[RoundRef] = field(default_factory=list)
    present: list[RoundRef] = field(default_factory=list)
    left_out: list[ExcludedRound] = field(default_factory=list)

    def check(self, ref: RoundRef, found: bool):
        self.checked.append(ref)
        if found:
            self.present.append(ref)

    def leave_out(self, ref: RoundRef, reason: str):
        self.left_out.append(exclude(ref, reason))

    def row(self) -> CoverageRow:
        checked, present = list(dict.fromkeys(self.checked)), list(dict.fromkeys(self.present))
        return CoverageRow(
            count=len(present) if checked else None, out_of=len(checked), rounds=present, left_out=self.left_out
        )


class FindTools:
    def __init__(self, source: GameSource, open_game_id: str, check_time: Callable[[], None]):
        self.source = source
        self.open_game_id = open_game_id
        self.check_time = check_time

    def entries(self, map_name: str | None, game_id: str | None) -> Iterator[tuple[Entry, str | None]]:
        """The library's games, the open game first, then newest first, or only the game asked for. With a map: the
        games on it, and the games whose map was not recorded, with that as the reason."""
        key = map_key(map_name)
        entries = self.source.entries
        if game_id is None:
            ordered = sorted(
                entries.values(),
                key=lambda entry: (entry.game.id == self.open_game_id, game_date_key(entry.game)),
                reverse=True,
            )
        else:
            entry = entries.get(game_id)
            ordered = [entry] if entry is not None else []
        for entry in ordered:
            game_map = map_key(entry.game.map)
            if key is None or game_map == key:
                yield entry, None
            elif game_map is None:
                yield entry, "map not recorded"

    def unreadable_games(self, game_id: str | None) -> list[ExcludedGame]:
        games = [unreadable_game(game) for game in self.source.unreadable if game_id is None or game.id == game_id]
        if game_id is not None and game_id not in self.source.entries and not games:
            raise ValueError(f"The library has no game {game_id!r}.")
        return games

    def team_matcher(self, selector: str | None) -> Callable[[Team], Match]:
        """True for the team asked for, False for another team, None when the team's records can't tell."""
        if selector is None:
            return lambda team: True
        directory = named_teams(self.source.entries.values())
        # An id as given, then without the spaces around it.
        team_id = next((key for key in (selector, selector.strip()) if key in directory), None)
        if team_id is not None:
            return lambda team: True if team.id == team_id else None if not nonblank_text(team.id) else False
        name = plain_text(selector)
        if not name:
            return lambda team: False
        matching_ids = {
            team.id
            for entry in self.source.entries.values()
            for team in entry.game.teams
            if nonblank_text(team.id) and plain_text(team.name or "") == name
        }
        if len(matching_ids) > 1:
            listed = ", ".join(sorted(matching_ids))
            raise ValueError(f"More than one team is called {selector.strip()!r} ({listed}). Ask for one by its id.")

        def matches(team: Team) -> Match:
            if not nonblank_text(team.id):
                # Without an id, even a different name may be the same team's, from before a rename.
                return None
            if team.id in matching_ids or plain_text(team.name or "") == name:
                return True
            known = directory.get(team.id)
            return False if nonblank_text(team.name) or (known and known.name) else None

        return matches

    def team_label(self, team: Team) -> str:
        """The team's name, with its id when another team in the library goes by the same name."""
        label = team_name(team)
        if nonblank_text(team.name) and any(
            nonblank_text(other.id) and other.id != team.id and plain_text(other.name or "") == plain_text(team.name)
            for entry in self.source.entries.values()
            for other in entry.game.teams
        ):
            return f"{label} (id {team.id})"
        return label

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

        unnamed = []
        players, teams_by_player = read_game_players(game_id, in_round_order(), {}, unnamed)
        roster_teams: dict[str, set[str]] = defaultdict(set)
        roster_names: dict[str, str] = {}
        for data in in_round_order():
            for member in data.roster:
                player_id = member.player_id
                if not player_id.strip():
                    continue
                teams = roster_teams[player_id]
                if team_id := nonblank_text(member.team_id):
                    teams.add(team_id)
                if player_name := nonblank_text(member.name):
                    roster_names.setdefault(player_id, player_name)
            for player_id, team_ids in data.roster_teams.items():
                if player_id.strip():
                    roster_teams[player_id] |= {team_id for team_id in team_ids if nonblank_text(team_id)}
        # As in game_players, a player the records put on two teams counts for neither, but keeps their agent. Here
        # every team the game's reports gave a player counts, in the rounds or outside them. A report with a blank team
        # gives none.
        rows = []
        for player_id, player in players.items():
            teams = {team_id for team_id in teams_by_player[player_id] if nonblank_text(team_id)}
            teams |= roster_teams.get(player_id, set())
            team_id = next(iter(teams)) if len(teams) == 1 else None
            rows += [
                PlayerAgent(player_id=player_id, player_name=player.name, team_id=team_id, agent=agent)
                for agent in sorted(player.agents) or [None]
            ]
        for player_id, teams in roster_teams.items():
            if player_id in players:
                continue
            teams |= {team_id for team_id in teams_by_player.get(player_id, ()) if nonblank_text(team_id)}
            rows.append(
                PlayerAgent(
                    player_id=player_id,
                    player_name=roster_names.get(player_id),
                    team_id=next(iter(teams)) if len(teams) == 1 else None,
                    agent=None,
                )
            )
        # A report without a player id can't be matched to a player, but it still shows its team played its agent.
        reports: dict[tuple[str | None, str | None], str | None] = {}
        for sample in unnamed:
            key = (nonblank_text(sample.team_id), (agent_name(sample.agent) if sample.agent else None) or None)
            reports[key] = reports.get(key) or nonblank_text(sample.name)
        rows += [
            PlayerAgent(player_id=None, player_name=name, team_id=team_id, agent=agent)
            for (team_id, agent), name in reports.items()
        ]
        return rows

    @validate_call
    def find_games(
        self,
        name: str,
        /,
        *,
        team: str | None = None,
        opponent: str | None = None,
        map: str | None = None,
        side: SideQuery | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        agents: list[str] | None = None,
        game_id: str | None = None,
    ) -> GameSet:
        if date_from and date_to and date_from > date_to:
            raise ValueError("The first date must be on or before the last date.")
        if side is not None and team is None:
            raise ValueError("A side needs a team: say whose side it is.")
        chosen_side = side_value(side)
        unreadable = self.unreadable_games(game_id)
        matches_team = self.team_matcher(team)
        matches_opponent = self.team_matcher(opponent)
        agent_keys = {name_key(agent_name(agent)) for agent in agents or []}
        filtered = team is not None or opponent is not None
        games, unavailable, refs, game_ids = [], [], [], []
        for entry, map_problem in self.entries(map, game_id):
            self.check_time()
            label = game_label(entry.game)
            eligible_teams, unsure_teams, unsure = [], [], None
            for candidate in entry.game.teams:
                is_team = matches_team(candidate)
                others = [matches_opponent(other) for other in entry.game.teams if other is not candidate]
                has_opponent = True if opponent is None or True in others else None if None in others else False
                if is_team is True and has_opponent is True:
                    eligible_teams.append(candidate)
                elif is_team is not False and has_opponent is not False:
                    unsure_teams.append(candidate)
                    unsure = unsure or ("team not recorded" if is_team is None else "opponent not recorded")
            if filtered and not eligible_teams and not unsure:
                continue
            if label.date is not None and (
                (date_from is not None and label.date < date_from) or (date_to is not None and label.date > date_to)
            ):
                continue
            if (date_from is not None or date_to is not None) and label.date is None:
                reason = "date not recorded"
            elif team is not None and len(eligible_teams) > 1:
                reason = "team is ambiguous"
            elif (
                opponent is not None and [matches_opponent(candidate) for candidate in entry.game.teams].count(True) > 1
            ):
                reason = "opponent is ambiguous"
            elif filtered and not eligible_teams:
                reason = unsure
            else:
                reason = map_problem
            if reason and not (agent_keys or chosen_side):
                unavailable.append(ExcludedGame(label=label, reason=reason))
                continue
            replay, problem = self.read(entry.game.id)
            players = self.players_in_game(entry.game.id, replay[1]) if replay is not None else []
            records = replay[0].rounds if replay is not None else None
            # The agents or side asked for can rule a game out even when another filter can't be checked: they rule out
            # every team that could be the one asked for. A read with a problem may have left out rounds, so it can't.
            candidates = eligible_teams + unsure_teams
            if (
                candidates
                and replay is not None
                and not problem
                and all(rules_out(players, records, candidate, agent_keys, chosen_side) for candidate in candidates)
            ):
                continue
            if reason:
                unavailable.append(ExcludedGame(label=label, reason=reason))
                continue
            if agent_keys:
                played = [agents_played(players, candidate, agent_keys) for candidate in eligible_teams]
                if True not in played:
                    # A read with a problem may have left out rounds, and the players recorded only in them.
                    if replay is None or problem or None in played or not played:
                        unavailable.append(ExcludedGame(label=label, reason=problem or "agents not recorded"))
                    elif unsure and any(
                        agents_played(players, candidate, agent_keys) is not False for candidate in unsure_teams
                    ):
                        unavailable.append(ExcludedGame(label=label, reason=unsure))
                    continue
            if chosen_side is not None:
                # A side picks the games in which the team played it. `find_rounds` picks the rounds of a side and
                # names it in the round set's definition (rule 14).
                if records is None:
                    unavailable.append(ExcludedGame(label=label, reason=problem or "round records not available"))
                    continue
                readings = [round_team(record, eligible_teams[0]) for record in records]
                sides = {recorded_side(reading.side) if reading else None for reading in readings}
                if chosen_side not in sides:
                    # A read with a problem may have left out the rounds in which the team played that side.
                    if None in sides or problem:
                        unavailable.append(ExcludedGame(label=label, reason=problem or "side not recorded"))
                    continue
            game_refs = None
            if records is not None:
                game_refs = [round_ref(entry.game.id, number) for number in sorted({r.number for r in records})]
            games.append(GameRow(label=label, players=players or None, rounds=game_refs, rounds_problem=problem))
            if game_refs:
                game_ids.append(entry.game.id)
                refs.extend(game_refs)
        return GameSet(
            name=name,
            games=games,
            unavailable_games=unavailable + unreadable,
            sample=Sample(rounds=refs, game_ids=game_ids),
        )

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
        # Games the game set could not check may hold such rounds too.
        refs, excluded, problems = [], [], list(game_set.unavailable_games)
        display_team = None
        for row in game_set.games:
            self.check_time()
            game_id = row.label.game_id
            if game_id is None:
                continue
            game = self.source.entries[game_id].game
            checks = [(candidate, matches_team(candidate)) for candidate in game.teams]
            teams = [candidate for candidate, found in checks if found]
            if len(teams) != 1 or not nonblank_text(teams[0].id):
                if len(teams) > 1:
                    reason = "team is ambiguous"
                elif teams or any(found is None for _, found in checks):
                    reason = "team not recorded"
                else:
                    reason = "team not found in this game"
                excluded.extend(exclude(ref, reason) for ref in row.rounds or [])
                if row.rounds is None:
                    problems.append(ExcludedGame(label=row.label, reason=reason))
                continue
            selected = teams[0]
            display_team = display_team or self.team_label(selected)
            opponents = {other.id for other in game.teams if other is not selected and nonblank_text(other.id)}
            replay, problem = self.read(game_id)
            if problem:
                problems.append(ExcludedGame(label=row.label, reason=problem))
            if replay is None or replay[0].rounds is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in row.rounds or [])
                continue
            # Every filter reads the round's own record, so a round whose timeline can't be used still counts here,
            # as it does in Economy. The Count tools leave such rounds out where their panels do.
            for round_ in sorted(replay[0].rounds, key=lambda record: record.number):
                self.check_time()
                ref = round_ref(game_id, round_.number)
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
        game_id: str | None = None,
    ) -> Coverage:
        unreadable = self.unreadable_games(game_id)
        chosen_side = side_value(side)
        agent_names = [agent_name(agent) for agent in agents or []]
        agent_keys = {name_key(agent) for agent in agent_names}
        matches_team = self.team_matcher(team)
        labels, refs, excluded, problems = {}, [], [], []
        kills, casts, positions, caster_positions, loadouts, plants = (Tally() for _ in range(6))
        display_team = None
        for entry, map_problem in self.entries(map, game_id):
            self.check_time()
            checks = [(candidate, matches_team(candidate)) for candidate in entry.game.teams]
            candidates = [candidate for candidate, found in checks if found]
            if not candidates and not any(found is None for _, found in checks):
                continue
            label = game_label(entry.game)
            if len(candidates) != 1:
                problems.append(
                    ExcludedGame(label=label, reason="team is ambiguous" if candidates else "team not recorded")
                )
                continue
            if map_problem:
                problems.append(ExcludedGame(label=label, reason=map_problem))
                continue
            selected = candidates[0]
            display_team = display_team or self.team_label(selected)
            replay, problem = self.read(entry.game.id)
            in_game = self.players_in_game(entry.game.id, replay[1]) if replay is not None else []
            if agent_keys:
                played = agents_played(in_game, selected, agent_keys) if replay is not None else None
                # A read with a problem may have left out rounds, and the players recorded only in them.
                if played is None or (not played and problem):
                    problems.append(ExcludedGame(label=label, reason=problem or "agents not recorded"))
                    continue
                if not played:
                    continue
            if problem:
                problems.append(ExcludedGame(label=label, reason=problem))
            if replay is None:
                continue
            detail, rounds = replay
            # As in the Positions panel, a player counts only on one of the game's teams.
            game_teams = {team.id for team in detail.game.teams}
            # As in Utility, a cast counts when the game puts its player on one of its teams. None when the records
            # can't tell, such as for a player they give no team or two.
            on_game_team = {
                player.player_id: on_a_game_team(player.team_id, detail.game)
                for player in in_game
                if player.player_id is not None
            }
            # The ability file holds most caster positions. A game opens without it when it is missing from the game's
            # folder, as in the app, and an added copy's read with a problem may have left it out.
            casts_problem = None
            if entry.supplement is not None:
                if not entry.supplement.is_file():
                    casts_problem = ABILITIES_UNREADABLE
                elif entry.game.added:
                    casts_problem = problem
            for round_ in sorted(detail.rounds or [], key=lambda record: record.number):
                self.check_time()
                ref = round_ref(entry.game.id, round_.number)
                reading = round_team(round_, selected)
                if chosen_side is not None:
                    side_found = recorded_side(reading.side) if reading else None
                    if side_found != chosen_side:
                        excluded.append(exclude(ref, "side not recorded" if side_found is None else "different side"))
                        continue
                refs.append(ref)
                labels.setdefault(entry.game.id, label)
                data = rounds.get(round_.number)
                if reading is not None and reading.loadout_value is not None:
                    loadouts.check(ref, True)
                elif data is not None and selected.id in data.economy:
                    # The report at the end of the buy phase gives the team no loadout value.
                    loadouts.check(ref, False)
                else:
                    loadouts.leave_out(ref, "round records not available" if data is None else "buy phase not recorded")
                if data is None:
                    for tally in (kills, casts, positions, caster_positions, plants):
                        tally.leave_out(ref, "round records not available")
                    continue
                timeline = data.timeline(entry.game.id)
                players = [player for player in timeline.players or [] if player.team_id in game_teams]
                if players:
                    positions.check(ref, any(player.position is not None for player in players))
                else:
                    # As the Positions panel says of such a round.
                    positions.leave_out(ref, "no player was recorded in this round")
                if timeline.events is None:
                    # The feed drops a round's events when the round's start was not recorded.
                    for tally in (kills, casts, caster_positions, plants):
                        tally.leave_out(ref, "round start not recorded")
                    continue
                events = timeline.events
                kills.check(ref, any(isinstance(event, Kill) and counts_as_fight(event) for event in events))
                # A cast by a player on neither of the game's teams doesn't count. One by a player whose team the
                # records can't tell could be either team's.
                round_casts = [event for event in events if isinstance(event, Cast)]
                team_casts = [cast for cast in round_casts if on_game_team.get(cast.player_id) is True]
                unknown_casts = [cast for cast in round_casts if on_game_team.get(cast.player_id) is None]
                if team_casts or not unknown_casts:
                    casts.check(ref, bool(team_casts))
                else:
                    casts.leave_out(ref, "caster's team unknown")
                if any(cast.cast_position is not None for cast in team_casts):
                    caster_positions.check(ref, True)
                elif casts_problem and (team_casts or unknown_casts):
                    caster_positions.leave_out(ref, casts_problem)
                elif any(cast.cast_position is not None for cast in unknown_casts):
                    caster_positions.leave_out(ref, "caster's team unknown")
                else:
                    caster_positions.check(ref, False)
                if any(isinstance(event, Spike) and event.action.lower() == PLANT_ACTION for event in events):
                    plants.check(ref, True)
                elif spike_went_off(round_, events):
                    # The spike was planted first, but the plant was not recorded.
                    plants.leave_out(ref, "spike plant not recorded")
                else:
                    plants.check(ref, False)
        sample = Sample(rounds=refs, game_ids=[])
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
            games=[labels[game_id] for game_id in sample.game_ids],
            sample=sample,
            kills=kills.row(),
            ability_casts=casts.row(),
            positions=positions.row(),
            caster_positions=caster_positions.row(),
            loadout_value=loadouts.row(),
            spike_plant=plants.row(),
            does_not_have=list(DOES_NOT_HAVE),
            excluded_rounds=excluded,
            unavailable_games=problems + unreadable,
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
    if buy_level is not None:
        kind = buy_kind(round_.number, reading.loadout_value if reading else None)
        if kind is None:
            return "buy level not recorded"
        if kind != buy_level:
            return "different buy level"
    # The round number alone makes a pistol round (D-032), so this filter needs no loadout value.
    if pistol is not None and pistol != (buy_kind(round_.number, None) == "pistol"):
        return "not a pistol round" if pistol else "pistol round"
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
