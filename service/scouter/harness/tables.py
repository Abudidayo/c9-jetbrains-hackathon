"""Small tool replies for the open game, so round numbers need no game label."""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from itertools import groupby

from ..models import RoundRef
from .ability_order import AbilityOrderCount
from .checker import check_draft
from .compare import Comparison
from .draft import Claim, Draft
from .find import TEAM_NOT_IN_GAME
from .match_counts import KillTotalRow
from .reference import AgentAbilities
from .results import CountResult, CountRow, Coverage, ExcludedRound, RoundMention, RoundSet
from .runner import ToolResult
from .sentences import claim_rounds, sentence
from .similar import NOT_ALIKE, OPEN_ROUND
from .spike_count import SpikeCount
from .weapon_count import WeaponCount

MAX_ROWS = 15
COVERAGE_FIELDS = ("kills", "ability_casts", "positions", "caster_positions", "loadout_value", "spike_plant")
COUNT_FILTERS = {
    "kill_totals": "player",
    "economy": "team",
    "duels": "player",
    "count_kills": "player or area",
    "weapon_use": "player or gun",
    "position_heat": "player or area",
    "ability_use": "agent, player, area or ability",
    "ability_order": "ability",
    "spike": "player or area",
}


# A round set's own filters. Its definition already says these, so only rounds it could not check are listed.
FILTERED_OUT = {
    "different side",
    "different buy level",
    "not a pistol round",
    "pistol round",
    "different winner",
    "different end reason",
    NOT_ALIKE,
    OPEN_ROUND,
}


@dataclass(frozen=True)
class ShownRow:
    key: str
    row: CountRow
    claim: Claim | None
    reason: str | None = None


def round_ranges(refs: Iterable[RoundRef | RoundMention]) -> str:
    numbers = sorted({ref.round_number for ref in refs})
    spans = []
    for _, members in groupby(enumerate(numbers), key=lambda item: item[1] - item[0]):
        span = [number for _, number in members]
        spans.append(str(span[0]) if len(span) == 1 else f"{span[0]}-{span[-1]}")
    if len(numbers) == 1:
        return f"round {numbers[0]}"
    return "rounds " + ", ".join(spans) if spans else "no rounds"


def _exclusions(refs: Iterable[ExcludedRound], label: str = "Left out") -> list[str]:
    reasons = defaultdict(list)
    for ref in refs:
        reasons[ref.reason].append(ref)
    return [f"{label} {round_ranges(rounds)}: {reason}." for reason, rounds in reasons.items()]


def round_set_for(result: CountResult, results: Sequence[ToolResult]) -> RoundSet:
    return next(item for item in results if isinstance(item, RoundSet) and item.name == result.round_set)


def _count_exclusions(result: CountResult) -> list[str]:
    lines = _exclusions(result.excluded_rounds)
    if isinstance(result, SpikeCount):
        lines += _exclusions(result.unplaced_rounds, "No recorded place in")
    return lines


def _set_exclusions(round_set: RoundSet) -> list[str]:
    return _exclusions(ref for ref in round_set.excluded_rounds if ref.reason not in FILTERED_OUT)


def rounds_in(game_id: str, sets: Iterable[RoundSet]) -> tuple[int | None, str | None]:
    """How many of a game's rounds are in these sets, and why there may be more. The count is None when there are none
    and some could not be checked, as that is not the same as having none."""
    unread, unchecked, found = [], defaultdict(list), set()
    for rounds in sets:
        unread += [item.reason for item in rounds.unavailable_games if item.label.game_id == game_id]
        found |= {ref.round_number for ref in rounds.rounds if ref.game_id == game_id}
        for ref in rounds.excluded_rounds:
            if ref.game_id == game_id and ref.reason not in {*FILTERED_OUT, TEAM_NOT_IN_GAME}:
                unchecked[ref.reason].append(ref)
    problem = next((reason for reason in unread if reason != TEAM_NOT_IN_GAME), None)
    if not (problem or found) and unchecked:
        reason, refs = next(iter(unchecked.items()))
        problem = f"{reason} in {round_ranges(refs)}"
    return len(found) or (None if problem else 0), problem


def not_counted(row_left_out: Iterable[ExcludedRound], result: CountResult, round_set: RoundSet) -> list[str]:
    """The rounds a row says nothing about, each group with the reason, to show with its sentence. Rounds that the game
    has no record of come first, as no number names them."""
    gaps = [game.reason for game in round_set.unavailable_games]
    left_out = [*_set_exclusions(round_set), *_count_exclusions(result), *_exclusions(row_left_out)]
    return list(dict.fromkeys([*gaps, *left_out]))


def shown_rows(
    result: CountResult,
    results: Sequence[ToolResult],
    *,
    question: str,
    open_game_id: str,
    coach_team_id: str,
) -> list[ShownRow]:
    round_set = round_set_for(result, results)
    ordered = sorted(
        enumerate(result.rows, 1),
        key=lambda pair: (pair[1].count is not None, pair[1].count),
        reverse=True,
    )
    if result.tool == "kill_totals":
        ordered = list(enumerate(result.rows, 1))
    rows, claims = [], []
    for index, row in ordered[:MAX_ROWS]:
        key = f"{result.name}.{index}"
        line = sentence(row, result, round_set)
        if line is None:
            reason = (row.missing.get("total") if isinstance(row, KillTotalRow) else None) or row.missing.get(
                "count", "The records don't give all the names for this row."
            )
            rows.append(ShownRow(key, row, None, reason))
            continue
        claim = Claim(text=line, result=result.name, rounds=claim_rounds(row))
        claims.append(claim)
        rows.append(ShownRow(key, row, claim))
    if not claims:
        return rows
    verdict = check_draft(
        Draft(claims=claims), results, question=question, open_game_id=open_game_id, coach_team_id=coach_team_id
    )
    if verdict.passed:
        return rows
    reasons = defaultdict(list)
    for problem in verdict.problems:
        reasons[problem.part].append(problem.reason)
    checked, number = [], 0
    for shown in rows:
        if shown.claim is not None:
            number += 1
            problems = reasons[f"claim {number}"] + reasons["draft"]
            if problems:
                # Checker messages can quote the failing sentence. Keep the unverified text out of the table.
                reason = " ".join(problems).replace(shown.claim.text, "the generated sentence")
                shown = ShownRow(shown.key, shown.row, None, f"can't be used in an answer. {reason}")
        checked.append(shown)
    return checked


def table(
    result: ToolResult,
    results: Sequence[ToolResult],
    *,
    question: str,
    open_game_id: str,
    coach_team_id: str,
) -> str:
    context = dict(question=question, open_game_id=open_game_id, coach_team_id=coach_team_id)
    if isinstance(result, Comparison):
        return "\n".join(
            (
                f"{result.name} compare. Cite a row of {result.first.name} or {result.second.name}.",
                table(result.first, results, **context),
                table(result.second, results, **context),
            )
        )
    if isinstance(result, CountResult):
        scope = round_set_for(result, results)
        lines = [
            f"{result.name} {result.tool}. {scope.name} ({scope.definition}). "
            f"Checked {result.sample.round_count} rounds ({round_ranges(result.sample.rounds)})."
        ]
        for item in shown_rows(result, results, **context):
            if item.claim is None:
                lines.append(f"{item.key} {item.row.label}: {item.reason}")
            else:
                lines.append(f"{item.key} {item.claim.text} [{round_ranges(item.claim.rounds)}]")
            lines.extend(_exclusions(item.row.left_out, f"{item.key} left out"))
        if result.tool == "position_heat" and result.filters.get("area"):
            lines.append(f"ability_use on {scope.name} with area {result.filters['area']} shows what was used there.")
        if len(result.rows) > MAX_ROWS:
            ask = f" Ask for one {COUNT_FILTERS[result.tool]} to see them." if result.tool in COUNT_FILTERS else ""
            lines.append(f"{len(result.rows) - MAX_ROWS} more rows.{ask}")
        if not result.rows:
            lines.append("Found none in these rounds. Other rounds, or fewer filters, may have some.")
        lines.extend(_count_exclusions(result))
        if isinstance(result, AbilityOrderCount):
            lines.extend(_exclusions(result.unlisted, "Unlisted ability pairs may occur in"))
        if isinstance(result, WeaponCount):
            label = "Unlisted players" if result.filters.get("gun") else "Unlisted guns"
            lines.extend(_exclusions(result.unlisted, f"{label} may count in"))
        return "\n".join(lines)
    if isinstance(result, RoundSet):
        return "\n".join(
            [
                f"{result.name} {result.definition}: {result.sample.round_count} rounds "
                f"({round_ranges(result.rounds)}).",
                *_set_exclusions(result),
                *(excluded.reason for excluded in result.unavailable_games),
            ]
        )
    if isinstance(result, Coverage):
        lines = [f"{result.name} {result.definition}"]
        for kind in COVERAGE_FIELDS:
            row = getattr(result, kind)
            label = kind.replace("_", " ")
            value = row.missing["count"] if row.count is None else f"{row.count} of {row.out_of} rounds"
            lines.append(f"{label}: {value}")
            lines.extend(_exclusions(row.left_out, f"{label} left out"))
        lines.extend(_exclusions(result.excluded_rounds))
        lines.extend(excluded.reason for excluded in result.unavailable_games)
        lines.append("Does not have: " + "; ".join(result.does_not_have))
        return "\n".join(lines)
    if isinstance(result, AgentAbilities):
        return "\n".join(
            f"{kit.agent}: {kit.reason}"
            if kit.reason
            else "\n".join(
                f"{kit.agent} - {ability.name}: {ability.description or 'No description available.'}"
                for ability in kit.abilities
            )
            for kit in result.agents
        )
    raise ValueError("Use the open game's details from the first message.")
