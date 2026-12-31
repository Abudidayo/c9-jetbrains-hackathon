"""Run the permitted read-only tools with one budget per question."""

from collections.abc import Callable
from functools import partial
from threading import Lock, Thread
from time import monotonic

from ..models import Side
from ..store import SnapshotView
from .compare import Comparison, compare_counts
from .count import CountTools
from .find import FindTools
from .game_state import ReviewContext, build_review_context
from .reference import AgentAbilities, MapAreas, agent_abilities, map_areas
from .results import CountResult, Coverage, GameRow, GameSet, RoundSet
from .similar import SimilarTools
from .source import GameSource

MAX_TOOL_CALLS = 12
QUESTION_SECONDS = 60

type ToolResult = GameSet | RoundSet | Coverage | CountResult | AgentAbilities | MapAreas | Comparison


class LimitReached(Exception):
    def __init__(self, reason: str, results: tuple[ToolResult, ...]):
        super().__init__(reason)
        self.results = results


class ToolRunner:
    """One question's tools and evidence. Twelve calls and sixty seconds are starting values.

    Each tool runs on a worker thread, and the runner stops waiting for it at the deadline, so a slow read can't hold
    the question past its time. The tools also check the deadline between reads and rounds, so a tool still running
    then stops at its next check and its result is dropped. A tool that finishes after the deadline keeps its result,
    so the answer can still show what was found.

    Calls that overlap, such as several asked for at once, run one at a time, so each result gets its own name. As a
    call holds the runner only until the deadline, none waits past it.
    """

    def __init__(
        self,
        source: GameSource,
        open_game_id: str,
        coach_team_id: str,
        *,
        clock: Callable[[], float] = monotonic,
        seconds: float = QUESTION_SECONDS,
    ):
        self.source = source
        self.open_game_id = open_game_id
        self.coach_team_id = coach_team_id
        self._clock = clock
        self._deadline = clock() + seconds
        self._calls = 0
        self._results: list[ToolResult] = []
        self._sets: dict[str, GameSet | RoundSet] = {}
        self._next_number = {"G": 1, "R": 1, "V": 1, "C": 1, "X": 1}
        self._lock = Lock()
        tools = FindTools(source, open_game_id, self._check_time)
        counts = CountTools(tools)
        similar = SimilarTools(tools, counts)
        self._tools = {
            "check_coverage": ("V", tools.check_coverage),
            "find_games": ("G", tools.find_games),
            "find_rounds": ("R", partial(self._from_games, tools.find_rounds)),
            "find_similar_rounds": ("R", partial(self._from_games, similar.find_similar_rounds)),
            "rounds_won": ("C", partial(self._count_rounds, counts.rounds_won)),
            "kill_totals": ("C", partial(self._count_rounds, counts.kill_totals)),
            "economy": ("C", partial(self._count_rounds, counts.economy)),
            "duels": ("C", partial(self._count_rounds, counts.duels)),
            "count_kills": ("C", partial(self._count_rounds, counts.count_kills)),
            "position_heat": ("C", partial(self._count_rounds, counts.position_heat)),
            "ability_use": ("C", partial(self._count_rounds, counts.ability_use)),
            "weapon_use": ("C", partial(self._count_rounds, counts.weapon_use)),
            "spike": ("C", partial(self._count_rounds, counts.spike)),
            "ability_order": ("C", partial(self._count_rounds, counts.ability_order)),
            "responses_to": ("C", partial(self._count_rounds, similar.responses_to)),
            "compare": ("X", self._compare),
            "agent_abilities": (None, agent_abilities),
            "map_areas": (None, map_areas),
        }
        self._find = tools

    @property
    def results(self) -> tuple[ToolResult, ...]:
        return tuple(self._results)

    @property
    def remaining_seconds(self) -> float:
        return max(0.0, self._deadline - self._clock())

    @property
    def remaining_calls(self) -> int:
        return MAX_TOOL_CALLS - self._calls

    def _check_time(self):
        if self._clock() >= self._deadline:
            raise LimitReached("The question ran out of time.", self.results)

    def _within_time[T](self, call: Callable[[], T]) -> T:
        finished: list[T] = []
        failed: list[BaseException] = []

        def work():
            try:
                finished.append(call())
            except BaseException as error:  # Raised again on the question's own thread below.
                failed.append(error)

        worker = Thread(target=work, name="little-homie-tool", daemon=True)
        worker.start()
        worker.join(max(0.0, self._deadline - self._clock()))
        if worker.is_alive():
            raise LimitReached("The question ran out of time.", self.results)
        if failed:
            raise failed[0]
        return finished[0]

    def review_context(
        self, view: SnapshotView, highlighted: list[str], game: GameRow, opponent_id: str
    ) -> ReviewContext:
        def describe() -> ReviewContext:
            replay, _ = self._find.read(self.open_game_id)
            return build_review_context(view, highlighted, game, replay, opponent_id)

        return self._within_time(describe)

    def open_sides(self) -> dict[tuple[str, int], Side]:
        """Each team's side in each round of the open game, where the records give one."""

        def read() -> dict[tuple[str, int], Side]:
            replay, _ = self._find.read(self.open_game_id)
            rounds = replay[0].rounds if replay else None
            return {
                (team.team_id, record.number): team.side
                for record in rounds or []
                for team in record.teams
                if team.side in ("attacker", "defender")
            }

        return self._within_time(read)

    def _from_games(self, tool: Callable[..., RoundSet], name: str, /, *, game_set: object = None, **filters):
        games = self._sets.get(game_set) if isinstance(game_set, str) else None
        if not isinstance(games, GameSet):
            raise ValueError(f"Unknown game set: {game_set!r}.")
        return tool(name, games, **filters)

    def _round_set(self, round_set: object) -> RoundSet:
        rounds = self._sets.get(round_set) if isinstance(round_set, str) else None
        if not isinstance(rounds, RoundSet):
            raise ValueError(f"Unknown round set: {round_set!r}.")
        return rounds

    def _count_rounds(self, tool: Callable[..., CountResult], name: str, /, *, round_set: object = None, **filters):
        return tool(name, self._round_set(round_set), **filters)

    def _compare(
        self, name: str, /, *, tool: object = None, first: object = None, second: object = None, filters=None
    ) -> Comparison:
        counts = {key: call for key, (prefix, call) in self._tools.items() if prefix == "C"}
        if not isinstance(tool, str) or tool not in counts:
            raise ValueError(f"Choose a count to compare: {', '.join(counts)}.")
        if filters is None:
            filters = {}
        if not isinstance(filters, dict) or any(not isinstance(key, str) for key in filters):
            raise ValueError("Give the count's filters as named values.")
        if filters.keys() & {"name", "round_set"}:
            raise ValueError("Give the round sets in first and second. Filters can't name a round set or a result.")
        first_set, second_set = self._round_set(first), self._round_set(second)
        if first_set.name == second_set.name:
            raise ValueError("Choose two different round sets to compare.")

        def count(round_set: RoundSet, number: int) -> CountResult:
            self._check_time()
            try:
                return counts[tool](f"C{number}", round_set=round_set.name, **filters)
            except ValueError as error:
                raise ValueError(f"In {round_set.name}: {error}") from error

        number = self._next_number["C"]
        left, right = count(first_set, number), count(second_set, number + 1)
        return compare_counts(name, left, right, first_set, second_set, filters)

    def prepare(self, tool_name: str, /, **arguments) -> ToolResult:
        """Run a step the app takes itself, which the model's call limit doesn't count. The time limit still holds."""
        return self._run(tool_name, arguments, counted=False)

    def run(self, tool_name: str, /, **arguments) -> ToolResult:
        return self._run(tool_name, arguments, counted=True)

    def _run(self, tool_name: str, arguments: dict, *, counted: bool) -> ToolResult:
        with self._lock:
            if counted and self._calls >= MAX_TOOL_CALLS:
                raise LimitReached("The question reached the tool call limit.", self.results)
            self._check_time()
            self._calls += counted
            if tool_name not in self._tools:
                raise ValueError(f"Unknown tool: {tool_name!r}.")
            prefix, tool = self._tools[tool_name]
            if prefix is None:
                result = self._within_time(lambda: tool(**arguments))
            else:
                name = f"{prefix}{self._next_number[prefix]}"
                result = self._within_time(lambda: tool(name, **arguments))
            if isinstance(result, (GameSet, RoundSet)):
                self._sets[result.name] = result
            if prefix is not None:
                self._next_number[prefix] += 1
            if isinstance(result, Comparison):
                # A claim cites one of its two counts, so they are results of their own.
                self._next_number["C"] += 2
                self._results.extend((result.first, result.second))
            self._results.append(result)
            self._check_time()
            return result
