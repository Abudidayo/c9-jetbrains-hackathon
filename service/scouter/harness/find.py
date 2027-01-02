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
from ..library import (
    ABILITIES_UNREADABLE,
    READ_ERRORS,
    ROUNDS_UNREADABLE,
    PickError,
    ability_file_failed,
    ability_read_error,
    copy_version,
    failed_records,
)
from ..models import (
    PLANT_SITE_REASONS,
    BuyKind,
    Cast,
    Game,
    GameDetail,
    Kill,
    PlantSiteStatus,
    PlayerSample,
    Round,
    RoundEvent,
    RoundRef,
    RoundTeam,
    Side,
    Spike,
    Team,
    UnreadableGame,
)
from ..places import MapPlace, places_for_map
from ..places import plant_site as site_at_position
from ..teams import game_date_key, map_key, named_teams, nonblank_text, plain_text, read_game_players, start_date
from ..utility import PLANT_ACTION, recorded_side
from .kept import keep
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
# Why a round isn't one with a plant at the site asked for.
NO_PLANT = "no plant"
OTHER_SITE = "different plant site"
TEAM_NOT_IN_GAME = "team not found in this game"
# A spike action that needs a planted spike: any step of a defuse, such as "player-completed-beginDefuseBomb" in
# GRID's event list, or the explosion. Compared in lower case.
AFTER_PLANT = re.compile(r"defusebomb|explodebomb")
# The words the Replay reads a round's end reason from (web/src/review/roundResult.ts).
NEUTRAL_WORDS = frozenset(
    {"spike", "bomb", "round", "team", "opponent", "opponents", "all", "player", "players", "win", "won", "type"}
)
REASON_WORDS = NEUTRAL_WORDS | {
    *("forfeit", "forfeited", "surrender", "surrendered", "elimination", "eliminated", "defuse", "defused"),
    *("defusal", "explosion", "exploded", "detonation", "detonated", "time", "timer", "up", "over", "out", "of"),
    *("limit", "expired", "elapsed", "reached", "ran", "run"),
}
TIME_RAN_OUT = re.compile(
    r"time ?up|time ?over|out ?of ?time|timer? (?:limit )?(?:expired|elapsed|reached|ran out|run out)"
)
type Ending = Literal["surrendered", "eliminated", "defused", "exploded", "time ran out"]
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


def teams_told_apart(game: Game) -> bool:
    """Whether the game's teams have different ids. The records place each player and side by team id, so for teams
    that share one they can't tell whose it is."""
    return len({team.id for team in game.teams}) == len(game.teams)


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


def without_contradictions(round_: Round, data: RoundData | None) -> Round:
    """The round without what its final report gives two different values for (rule 10): the winner (a result that
    names none disagrees with one that does), how the round was won, read as the Replay reads it, or a team's side. A
    result that gives no end reason disagrees with none, so the round keeps the one the others give, whichever result
    comes last. A round whose start replaced an earlier attempt has no known result unless it ended at or before the
    final report, as the one that report gives may be for the earlier attempt, and only its own reports give its
    sides."""
    if data is None:
        return round_
    update = {}
    winners = [winner for winner, _ in data.results_given]
    reasons = given_reasons(data)
    if data.replaces_attempt or any(winner != winners[0] for winner in winners):
        update |= {"winner_team_id": None, "end_reason": None}
    elif len({round_ending(reason) or plain_text(reason) for reason in reasons}) > 1:
        update["end_reason"] = None
    elif len(data.results_given) > 1 and reasons:
        # The Replay keeps the last result's end reason, which may give none.
        update["end_reason"] = reasons[-1]
    if data.replaces_attempt:
        update["teams"] = [team.model_copy(update={"side": data.own_sides.get(team.team_id)}) for team in round_.teams]
    elif disputed := {team_id for team_id, sides in data.sides_given.items() if len(sides) > 1}:
        teams = [team.model_copy(update={"side": None}) if team.team_id in disputed else team for team in round_.teams]
        update["teams"] = teams
    return round_.model_copy(update=update) if update else round_


def given_reasons(data: RoundData) -> list[str]:
    """The end reasons, as text, that the round's final report gives it. None count when that result may be for an
    earlier attempt."""
    if data.replaces_attempt:
        return []
    return [reason for _, reason in data.results_given if nonblank_text(reason)]


def counts_as_kill(kill: Kill) -> bool:
    """As in Duels, a kill counts unless the feed labels it a teamkill or self-kill (D-031). Two players without an id
    are not known to be the same player."""
    return counts_as_fight(kill)


def on_a_game_team(team_id: str | None, game: Game) -> Match:
    """Whether a player the records put on this team is on one of the game's teams, as Utility places them: by the
    team's exact id, even a blank one. None when the records give the player no team, or a team other than the game's
    while one of the game's teams has no id, as it may be that one."""
    if team_id is not None and team_id in {team.id for team in game.teams}:
        return True
    if not nonblank_text(team_id):
        return None
    return False if all(nonblank_text(team.id) for team in game.teams) else None


def round_team(round_: Round, team: Team) -> RoundTeam | None:
    if not nonblank_text(team.id):
        return None
    return next((reading for reading in round_.teams if team.id == reading.team_id), None)


def split_run_together(word: str) -> list[str]:
    """A word the Replay reads as the known words it is made of exactly, as in "spikedefused"."""
    if word in REASON_WORDS:
        return [word]
    splits: list[list[str] | None] = [[], *([None] * len(word))]
    for end in range(1, len(word) + 1):
        for start in range(end):
            head = splits[start]
            if head is not None and word[start:end] in REASON_WORDS:
                splits[end] = [*head, word[start:end]]
                break
    return splits[len(word)] or [word]


def round_ending(reason: str | None) -> Ending | None:
    """How a round ended, read from its end reason as the Replay reads it (web/src/review/roundResult.ts), whatever the
    case and spacing. None when the wording isn't one the Replay recognises."""
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", (reason or "").strip()).lower()
    words = [part for word in re.split(r"[^a-z0-9]+", spaced) if word for part in split_run_together(word)]
    # Overtime says when the round was played. The other neutral words name the participants or the round.
    cause = [word for word in re.sub(r"\bover ?time\b", "", " ".join(words)).split(" ") if word not in NEUTRAL_WORDS]
    cause = [word for word in cause if word]
    if all(word in REASON_WORDS for word in words) and any(
        re.fullmatch(r"forfeit(ed)?|surrender(ed)?", word) for word in words
    ):
        return "surrendered"
    for ending, pattern in (
        ("eliminated", r"elimination|eliminated"),
        ("defused", r"defuse|defused|defusal"),
        ("exploded", r"explosion|exploded|detonation|detonated"),
    ):
        if cause and all(re.fullmatch(pattern, word) for word in cause):
            return ending
    if TIME_RAN_OUT.fullmatch(" ".join(cause)):
        return "time ran out"
    return None


def spike_was_planted(round_: Round, data: RoundData, events: Sequence[RoundEvent]) -> bool:
    """Whether the round's records show the spike was planted: any step of a defuse, the explosion, or an end reason the
    Replay reads as defused or exploded. When the final report gives the round more than one result, any of them can
    show it."""
    if any(isinstance(event, Spike) and AFTER_PLANT.search(event.action.lower()) for event in events):
        return True
    reasons = [round_.end_reason, *(given_reasons(data) if len(data.results_given) > 1 else [])]
    return any(round_ending(reason) in {"defused", "exploded"} for reason in reasons)


def unsure_end(data: RoundData) -> str | None:
    """Why something the round lacks may still have happened in it. A round whose end was not recorded may have been cut
    short, and one whose end was reported again may have had the events in between, so it may have come after the
    round's records stop."""
    if not data.ended:
        return "round end not recorded"
    return "round end recorded more than once" if data.ended_again else None


def site_reason(status: PlantSiteStatus, verb: str = "planted") -> str:
    """Why a spike action's site can't be named, in Replay's words (D-055), worded as the reason a round is left out."""
    if status == "no_position":
        return f"no position was recorded for the player who {verb}"
    text = PLANT_SITE_REASONS[status].rstrip(".").replace("The planter", f"the player who {verb}")
    return text[0].lower() + text[1:]


def match_plant_site(
    round_: Round, data: RoundData | None, game_id: str, places: list[MapPlace], asked: str
) -> tuple[bool | None, str | None]:
    if data is None:
        return None, "round records not available"
    events = data.timeline(game_id).events
    if events is None:
        return None, "round start not recorded"
    plant = next((event for event in events if isinstance(event, Spike) and event.action.lower() == PLANT_ACTION), None)
    if plant is None:
        if spike_was_planted(round_, data, events):
            return None, "spike plant not recorded"
        if reason := unsure_end(data):
            return None, reason
        return False, NO_PLANT
    site, status = site_at_position(places, plant.actor_position)
    if status != "named":
        return None, site_reason(status)
    return (True, None) if site == asked else (False, OTHER_SITE)


@dataclass
class Tally:
    """A coverage row as it is counted: the rounds it was checked in, the ones that record the item, and the ones it
    could not be checked in."""

    checked: list[RoundRef] = field(default_factory=list)
    present: list[RoundRef] = field(default_factory=list)
    left_out: list[ExcludedRound] = field(default_factory=list)

    def check(self, ref: RoundRef, found: bool, *, unsure: str | None = None):
        """Count a round checked for the item. `unsure` says why a round without the item may still have had it, and
        leaves such a round out with that reason."""
        if not found and unsure:
            self.leave_out(ref, unsure)
            return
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

    def team_matcher(self, selector: str | None) -> Callable[[Team, Game], Match]:
        """True for the team asked for in a game, False for another team, None when the team's records can't tell."""
        if selector is None:
            return lambda team, game: True
        directory = named_teams(self.source.entries.values())
        # An id as given, then without the spaces around it.
        team_id = next((key for key in (selector, selector.strip()) if key in directory), None)
        if team_id is not None:
            return lambda team, game: True if team.id == team_id else None if not nonblank_text(team.id) else False
        name = plain_text(selector)
        if not name:
            return lambda team, game: False
        matching_ids = {
            team.id
            for entry in self.source.entries.values()
            for team in entry.game.teams
            if nonblank_text(team.id) and plain_text(team.name or "") == name
        }
        if len(matching_ids) > 1:
            listed = ", ".join(sorted(matching_ids))
            raise ValueError(f"More than one team is called {selector.strip()!r} ({listed}). Ask for one by its id.")

        def matches(team: Team, game: Game) -> Match:
            if (
                plain_text(team.name or "") == name
                and [plain_text(other.name or "") for other in game.teams].count(name) > 1
            ):
                # Two of the game's teams go by the name asked for, so either may be the team.
                return True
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
            other.id != team.id and plain_text(other.name or "") == plain_text(team.name)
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
        except READ_ERRORS as exc:
            return None, self.unreadable_reason(game_id, exc)
        self.check_time()
        # A round's final report can give it two different results. What they disagree on is then unknown (rule 10).
        corrected = keep(detail, rounds, "corrected", lambda: self._without_contradictions(detail, rounds))
        detail = corrected or detail
        return (detail, rounds), detail.missing.get("rounds")

    @staticmethod
    def _without_contradictions(detail: GameDetail, rounds: dict[int, RoundData]) -> GameDetail | None:
        """A copy without them, or None when there are none: what is kept of a read must not hold on to the read."""
        records = [without_contradictions(record, rounds.get(record.number)) for record in detail.rounds or []]
        if all(record is kept for record, kept in zip(records, detail.rounds or [], strict=True)):
            return None
        return detail.model_copy(update={"rounds": records})

    def unreadable_reason(self, game_id: str, exc: Exception) -> str:
        """The reason the Library gives: the ability file is named only when the rounds read without it, and after a
        failed read from disk only when the ability file failed."""
        entry = self.source.entries.get(game_id)
        if entry is None or entry.supplement is None:
            return ROUNDS_UNREADABLE
        if isinstance(exc, OSError):
            return ABILITIES_UNREADABLE if ability_file_failed(entry, exc) else ROUNDS_UNREADABLE
        try:
            return failed_records(copy_version(entry))
        except (PickError, *READ_ERRORS):
            return ROUNDS_UNREADABLE

    def players_in_game(self, replay: GameReplay) -> list[PlayerAgent]:
        """Every player the game's reports give, with each agent they played."""
        detail, rounds = replay
        return list(keep(detail, rounds, "players", lambda: self._read_players(detail.game.id, rounds)))

    def _read_players(self, game_id: str, rounds: dict[int, RoundData]) -> list[PlayerAgent]:
        def in_round_order():
            for number in sorted(rounds):
                self.check_time()
                yield rounds[number]

        unnamed: list[PlayerSample] = []
        players, teams_by_player = read_game_players(game_id, in_round_order(), {}, unnamed)
        roster_teams: dict[str, set[str]] = defaultdict(set)
        roster_names: dict[str, str] = {}
        unnamed_teams: set[str | None] = set()
        # One report can list a player twice, with two agents, and the replayed state keeps only one of them.
        reported_agents: dict[str, set[str]] = defaultdict(set)
        for data in in_round_order():
            for player_id, agents in data.reported_agents.items():
                reported_agents[player_id] |= {agent for recorded in agents if (agent := agent_name(recorded))}
            for member in data.roster:
                player_id = member.player_id
                if not player_id.strip():
                    continue
                # The roster's team for the player is the last one reported, even one a full report in the same event
                # replaced, so only the teams below count.
                roster_teams.setdefault(player_id, set())
                if player_name := nonblank_text(member.name):
                    roster_names.setdefault(player_id, player_name)
            for player_id, team_ids in data.roster_teams.items():
                if player_id.strip():
                    roster_teams[player_id] |= {team_id for team_id in team_ids if nonblank_text(team_id)}
                else:
                    # None for a report without a player id that gives no team.
                    unnamed_teams |= {nonblank_text(team_id) for team_id in team_ids}
        # As in game_players, a player the records put on two teams counts for neither, but keeps their agent. Here
        # every team the game's reports gave a player counts, in the rounds or outside them. A report with a blank team
        # gives none.
        rows = []
        for player_id, player in players.items():
            teams = {team_id for team_id in teams_by_player[player_id] if nonblank_text(team_id)}
            teams |= roster_teams.get(player_id, set())
            team_id = next(iter(teams)) if len(teams) == 1 else None
            rows += [
                PlayerAgent(
                    player_id=player_id,
                    player_name=player.name or roster_names.get(player_id),
                    team_id=team_id,
                    agent=agent,
                )
                for agent in sorted(player.agents | reported_agents[player_id]) or [None]
            ]
        for player_id, teams in roster_teams.items():
            if player_id in players:
                continue
            teams |= {team_id for team_id in teams_by_player.get(player_id, ()) if nonblank_text(team_id)}
            rows += [
                PlayerAgent(
                    player_id=player_id,
                    player_name=roster_names.get(player_id),
                    team_id=next(iter(teams)) if len(teams) == 1 else None,
                    agent=agent,
                )
                for agent in sorted(reported_agents[player_id]) or [None]
            ]
        # A report without a player id can't be matched to a player, but it still shows its team played its agent.
        reports: dict[tuple[str | None, str | None], str | None] = {}
        for sample in unnamed:
            key = (nonblank_text(sample.team_id), (agent_name(sample.agent) if sample.agent else None) or None)
            reports[key] = reports.get(key) or nonblank_text(sample.name)
        # So does one the rounds don't keep, such as one before the first round, one before the feed clock starts or one
        # another report hid, with the agent missing, and the team when it gives none.
        for team_id in sorted(unnamed_teams - {team_id for team_id, _ in reports}, key=lambda team_id: team_id or ""):
            reports[(team_id, None)] = None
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
                is_team = matches_team(candidate, entry.game)
                others = [matches_opponent(other, entry.game) for other in entry.game.teams if other is not candidate]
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
            elif (
                team is not None
                and [matches_team(candidate, entry.game) for candidate in entry.game.teams].count(True) > 1
            ):
                # Either of two teams may be the one asked for. The opponent asked for doesn't settle it, as it may be
                # that same team.
                reason = "team is ambiguous"
            elif (
                opponent is not None
                and [matches_opponent(candidate, entry.game) for candidate in entry.game.teams].count(True) > 1
            ):
                reason = "opponent is ambiguous"
            elif filtered and not eligible_teams:
                reason = unsure
            elif agent_keys and not teams_told_apart(entry.game):
                # The records place each player by team id, so they can't tell which of these teams played an agent.
                reason = "team is ambiguous"
            else:
                reason = map_problem
            if reason and not (agent_keys or chosen_side):
                unavailable.append(ExcludedGame(label=label, reason=reason))
                continue
            replay, problem = self.read(entry.game.id)
            players = self.players_in_game(replay) if replay is not None else []
            records = replay[0].rounds if replay is not None else None
            # The agents or side asked for can rule a game out even when another filter can't be checked: they rule out
            # every team that could be the one asked for. A read with a problem may have left out rounds, so it can't.
            candidates = eligible_teams + unsure_teams
            if (
                candidates
                and replay is not None
                and not problem
                and teams_told_apart(entry.game)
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
        if plant_site is not None:
            open_game = self.source.entries.get(self.open_game_id)
            map_name = open_game.game.map if open_game else None
            sites = {name_key(place.name): place.name for place in places_for_map(map_name) if place.region == "Site"}
            if not sites:
                raise ValueError("No spike sites are known for the open map.")
            if name_key(plant_site) not in sites:
                raise ValueError(f"Choose a plant site on {map_name}: {', '.join(sorted(sites.values()))}.")
            plant_site = sites[name_key(plant_site)]
        filters = [
            f"{buy_level} rounds" if buy_level else None,
            "pistol rounds" if pistol else "non-pistol rounds" if pistol is False else None,
            f"with the spike planted at {plant_site}" if plant_site is not None else None,
            f"won by the {winner}" if winner else None,
            f"ended by {end_reason}" if end_reason else None,
        ]
        # Games the game set could not check may hold such rounds too.
        refs, excluded, problems = [], [], list(game_set.unavailable_games)
        display_team = team_id = None
        for row in game_set.games:
            self.check_time()
            game_id = row.label.game_id
            if game_id is None:
                continue
            game = self.source.entries[game_id].game
            checks = [(candidate, matches_team(candidate, game)) for candidate in game.teams]
            teams = [candidate for candidate, found in checks if found]
            if len(teams) != 1 or not nonblank_text(teams[0].id):
                if len(teams) > 1:
                    reason = "team is ambiguous"
                elif teams or any(found is None for _, found in checks):
                    reason = "team not recorded"
                else:
                    reason = TEAM_NOT_IN_GAME
                excluded.extend(exclude(ref, reason) for ref in row.rounds or [])
                if row.rounds is None:
                    problems.append(ExcludedGame(label=row.label, reason=reason))
                continue
            selected = teams[0]
            if team_id is None:
                team_id = selected.id
                display_team = self.team_label(selected)
            opponents = {other.id for other in game.teams if other is not selected and nonblank_text(other.id)}
            replay, problem = self.read(game_id)
            if problem:
                problems.append(ExcludedGame(label=row.label, reason=problem))
            records = {record.number: record for record in replay[0].rounds or []} if replay is not None else {}
            # Only the plant-site filter needs the timeline. Other filters can still read the round's own record.
            places = places_for_map(game.map) if plant_site is not None else []
            for ref in row.rounds or []:
                self.check_time()
                round_ = records.get(ref.round_number)
                if round_ is None:
                    # The game's records no longer have the round, as when its file changed since the game set.
                    excluded.append(exclude(ref, problem or "round records not available"))
                    continue
                plant_match = (True, None)
                if plant_site is not None:
                    plant_match = match_plant_site(round_, replay[1].get(ref.round_number), game_id, places, plant_site)
                reason = round_filter_problem(
                    round_, selected, opponents, chosen_side, buy_level, pistol, plant_match, winner, end_reason
                )
                if reason:
                    excluded.append(exclude(ref, reason))
                else:
                    refs.append(ref)
        on_side = f" on {side_label(chosen_side)}" if chosen_side is not None else ""
        # A pistol buy level and the pistol filter say the same words.
        which = ", ".join([on_side, *dict.fromkeys(item for item in filters if item)])
        sample = Sample(rounds=refs, game_ids=[])
        return RoundSet(
            name=name,
            game_set=game_set.name,
            definition=(display_team or definition) + which,
            which=which,
            team_id=team_id,
            team_label=display_team,
            side=chosen_side,
            buy_level=buy_level,
            pistol=pistol,
            winner=winner,
            plant_site=plant_site,
            rounds=sample.rounds,
            excluded_rounds=excluded,
            unavailable_games=problems,
            sample=sample,
        )

    def _seen_in_rounds(
        self, detail: GameDetail, rounds: dict[int, RoundData]
    ) -> tuple[dict[int, SeenRound], dict[str, bool | None]]:
        """What each round shows, and whether each player is on one of the game's teams."""
        # As in the Positions panel, a player counts only on one of the game's teams.
        game_teams = {team.id for team in detail.game.teams}
        seen = {}
        # As in Utility, a cast counts when the game's rounds put its player, by their exact id, on one team only, and
        # it is one of the game's. One report can hide another in the same event, so every team a report gives counts.
        # None when the rounds can't tell, such as for a player they give no team or two.
        memberships: dict[str, set[str]] = defaultdict(set)
        for number in sorted(rounds):
            self.check_time()
            timeline = rounds[number].timeline(detail.game.id)
            placed = [sample.position is not None for sample in timeline.players or [] if sample.team_id in game_teams]
            seen[number] = SeenRound(any(placed) if placed else None, timeline.events)
            for player_id, found in rounds[number].reported_teams.items():
                memberships[player_id] |= found
            for sample in timeline.players or []:
                if sample.team_id:
                    memberships[sample.player_id].add(sample.team_id)
        on_game_team = {
            player_id: on_a_game_team(next(iter(found)), detail.game) if len(found) == 1 else None
            for player_id, found in memberships.items()
        }
        return seen, on_game_team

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
            checks = [(candidate, matches_team(candidate, entry.game)) for candidate in entry.game.teams]
            candidates = [candidate for candidate, found in checks if found]
            unsure_teams = [candidate for candidate, found in checks if found is None]
            if not candidates and not unsure_teams:
                continue
            label = game_label(entry.game)
            reason = "team is ambiguous" if len(candidates) > 1 else "team not recorded" if not candidates else None
            reason = reason or map_problem
            if reason and not (agent_keys or chosen_side):
                problems.append(ExcludedGame(label=label, reason=reason))
                continue
            replay, problem = self.read(entry.game.id)
            # Only the agents asked for are checked against the players.
            in_game = self.players_in_game(replay) if replay is not None and agent_keys else []
            records = replay[0].rounds if replay is not None else None
            # As in find_games, the agents or side asked for can rule a game out even when another filter can't be
            # checked. A read with a problem may have left out rounds, so it can't.
            can_rule_out = replay is not None and not problem and teams_told_apart(entry.game)
            if reason:
                # They rule out every team that could be the one asked for.
                if not (
                    can_rule_out
                    and all(
                        rules_out(in_game, records, candidate, agent_keys, chosen_side)
                        for candidate in candidates or unsure_teams
                    )
                ):
                    problems.append(ExcludedGame(label=label, reason=reason))
                continue
            selected = candidates[0]
            display_team = display_team or self.team_label(selected)
            if agent_keys:
                played = agents_played(in_game, selected, agent_keys) if replay is not None else None
                # A read with a problem may have left out rounds, and the players recorded only in them.
                if played is None or (not played and problem):
                    if not (can_rule_out and rules_out(in_game, records, selected, set(), chosen_side)):
                        problems.append(ExcludedGame(label=label, reason=problem or "agents not recorded"))
                    continue
                if not played:
                    continue
            if problem:
                problems.append(ExcludedGame(label=label, reason=problem))
            if replay is None:
                continue
            detail, rounds = replay
            seen, on_game_team = keep(detail, rounds, "seen", lambda read=replay: self._seen_in_rounds(*read))
            # The ability file holds most caster positions. A game opens without it when it is missing from the game's
            # folder, as in the app, and an added copy's read with a problem may have left it out.
            casts_problem = None
            if entry.supplement is None:
                # The library lists no ability file for the game, so most caster positions were never recorded.
                casts_problem = "ability records not available"
            elif not entry.supplement.is_file():
                casts_problem = ABILITIES_UNREADABLE
            elif entry.game.added and problem:
                # An added copy with a problem is read without its ability file when the file can't be read. Its problem
                # can name another fault found first, such as the copy being unfinished.
                if problem == ABILITIES_UNREADABLE or ability_read_error(entry) is not None:
                    casts_problem = ABILITIES_UNREADABLE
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
                here = seen[round_.number]
                unsure = unsure_end(data)
                if here.placed is not None:
                    positions.check(ref, here.placed, unsure=unsure)
                else:
                    # As the Positions panel says of such a round.
                    positions.leave_out(ref, "no player was recorded in this round")
                if here.events is None:
                    # The feed drops a round's events when the round's start was not recorded.
                    for tally in (kills, casts, caster_positions, plants):
                        tally.leave_out(ref, "round start not recorded")
                    continue
                events = here.events
                killed = any(isinstance(event, Kill) and counts_as_kill(event) for event in events)
                kills.check(ref, killed, unsure=unsure)
                # A cast by a player on neither of the game's teams doesn't count. One by a player whose team the
                # records can't tell could be either team's.
                round_casts = [event for event in events if isinstance(event, Cast)]
                caster_on_team = [on_game_team.get(cast.player_id) for cast in round_casts]
                team_casts = [cast for cast, found in zip(round_casts, caster_on_team, strict=True) if found is True]
                unknown_casts = [cast for cast, found in zip(round_casts, caster_on_team, strict=True) if found is None]
                if team_casts or not unknown_casts:
                    casts.check(ref, bool(team_casts), unsure=unsure)
                else:
                    casts.leave_out(ref, "caster's team unknown")
                if any(cast.cast_position is not None for cast in team_casts):
                    caster_positions.check(ref, True)
                elif casts_problem and (team_casts or unknown_casts):
                    caster_positions.leave_out(ref, casts_problem)
                elif any(cast.cast_position is not None for cast in unknown_casts):
                    caster_positions.leave_out(ref, "caster's team unknown")
                else:
                    caster_positions.check(ref, False, unsure=unsure)
                if any(isinstance(event, Spike) and event.action.lower() == PLANT_ACTION for event in events):
                    plants.check(ref, True)
                elif spike_was_planted(round_, data, events):
                    # The spike was planted first, but the plant was not recorded.
                    plants.leave_out(ref, "spike plant not recorded")
                else:
                    plants.check(ref, False, unsure=unsure)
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


@dataclass(frozen=True)
class SeenRound:
    """What a round's timeline shows, without its thousands of positions."""

    placed: bool | None  # Whether a player on one of the game's teams has a position. None without such a player.
    events: list[RoundEvent] | None


def round_filter_problem(
    round_: Round,
    team: Team,
    opponents: set[str],
    side: Side | None,
    buy_level: BuyKind | None,
    pistol: bool | None,
    plant_match: tuple[bool | None, str | None],
    winner: Winner | None,
    end_reason: str | None,
) -> str | None:
    """Why the round is left out, or None when it matches. A filter that rules the round out gives its reason before
    one that can't be checked, as the round is left out whatever that one would find."""
    different, unknown = [], []
    site_matches, site_reason = plant_match
    if site_reason is not None:
        (unknown if site_matches is None else different).append(site_reason)
    reading = round_team(round_, team)
    if side is not None:
        side_found = recorded_side(reading.side) if reading else None
        if side_found is None:
            unknown.append("side not recorded")
        elif side_found != side:
            different.append("different side")
    if buy_level is not None:
        kind = buy_kind(round_.number, reading.loadout_value if reading else None)
        if kind is None:
            unknown.append("buy level not recorded")
        elif kind != buy_level:
            different.append("different buy level")
    # The round number alone makes a pistol round (D-032), so this filter needs no loadout value.
    if pistol is not None and pistol != (buy_kind(round_.number, None) == "pistol"):
        different.append("not a pistol round" if pistol else "pistol round")
    if winner is not None:
        if round_.winner_team_id not in {team.id, *opponents}:
            unknown.append("winner not recorded")
        elif (round_.winner_team_id == team.id) != (winner == "team"):
            different.append("different winner")
    if end_reason is not None:
        same = same_ending(end_reason, round_.end_reason)
        if same is None:
            recorded = nonblank_text(round_.end_reason)
            unknown.append("end reason not recognised" if recorded else "end reason not recorded")
        elif not same:
            different.append("different end reason")
    return next(iter(different + unknown), None)


def same_ending(asked: str, reason: str | None) -> Match:
    """Whether a round with this end reason ended as asked, read as the Replay reads endings, so "explosion" and "spike
    exploded" are the same ending. None when the reason is missing, or its wording is not one the Replay recognises and
    not the one asked for."""
    if not nonblank_text(reason):
        return None
    if plain_text(asked) == plain_text(reason):
        return True
    ending = round_ending(reason)
    return None if ending is None else round_ending(asked) == ending
