"""Missing data is never shown as zero, empty or confirmed (AGENTS.md hard rule; Junie category `missing_as_known`).

Each variant of the invented practice game takes away one input the service reads: a field of the match feed, the
ability file or the game index, removed, set to null or blanked, or a team, player, game or round result dropped from
a full report. The fields are not listed here. They are every field of the invented game itself, and
`test_every_field_the_reader_uses_is_varied` fails when the reader starts using a field the invented game does not
have. A blank text value counts as unknown, as the service treats it ("A blank ID names no player").

Every route and every counting tool is then asked about the variant. Taking an input away can only make an answer
less known. So each answer has to be one of:

- the same as with the full game,
- an error that says so, for that game (404, 422 or 503 with a sentence, never a 500), or
- different, and saying more is unknown than before: a new null with its reason in `missing`, an excluded or left-out
  round, an unreadable game, an untimed or unplaced event, or an event whose time was not recorded.

A number, a list or a status that changes to another known value with nothing new marked unknown is the bug Junie kept
finding: missing data shown as a confirmed zero, an empty list, or "none".
"""

import ast
import csv
import json
import os
import re
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import pytest
from invented_variants import (
    CASTS,
    FEED,
    GAMES_INDEX,
    SERIES_INDEX,
    Outcome,
    invented_game,
    invented_records,
    read_everything,
    read_json,
    read_rows,
    write_json,
    write_rows,
)

from scouter.catalog import SAMPLE

SERVICE = Path(__file__).resolve().parents[1]

# Where a response says something is unknown, by field name. Each is checked against the response schemas below, so a
# renamed field fails here instead of silently weakening the check.
UNKNOWN_LISTS = frozenset(
    {
        "unreadable",  # GameList: games the index lists but that could not be read
        "excluded_rounds",
        "excluded_kills",
        "excluded_uses",
        "excluded_use_rounds",
        "rounds_unknown",
        "rounds_without_inventory",
        "unavailable_games",
        "left_out",
        "unplaced_rounds",  # SpikeCount split by place: rounds whose plant or defuse has no named place
        "unlisted",  # AbilityOrderCount, WeaponCount: rounds where missing records may hide a pair or gun with no row
        "games_without_opponent",
        "does_not_have",
        "unassigned_by_kind",
    }
)
UNKNOWN_COUNTS = frozenset({"unplaced", "uses_untimed", "unassigned", "undated_games", "games_unreadable"})
# Text that is only there when something could not be read. A round clock's `unknown` says why its time left can't be
# told (scouter/round_clock.py).
PROBLEM_TEXT = frozenset({"rounds_problem", "unknown"})
# A flag that is false when the feed did not record the value next to it.
RECORDED_FLAGS = frozenset({"time_recorded"})
# Which of two records a value was read from. A value that changes because its better record is gone says so here.
PROVENANCE = frozenset({"position_source"})
# Fields that say which thing a list item is about, so two answers' lists are compared item by item.
IDENTITY = ("game_id", "round_number", "number", "team_id", "player_id", "id", "kind", "ability_id", "at", "action")


def unknown_marks(value, path: str = "", key: str | None = None) -> Counter:
    """Every place an answer says something is unknown, by where it is (list positions left out) and what it says.

    Taking an input away has to add at least one of these, or leave the answer as it was."""
    marks = Counter()
    if key in PROBLEM_TEXT:
        if value is not None:
            marks[(path, str(value))] += 1
        return marks
    if value is None or value == "":  # A blank text value names nothing ("A blank ID names no player").
        marks[(path, None)] += 1
    elif key in PROVENANCE:
        marks[(path, value)] += 1
    elif key in RECORDED_FLAGS:
        marks[(path, "not recorded")] += value is False
    elif key in UNKNOWN_COUNTS and isinstance(value, int):
        marks[(path, "count")] += value
    elif key == "missing" and isinstance(value, dict):
        marks.update((f"{path}.{name}", reason) for name, reason in value.items())
    elif isinstance(value, dict):
        for name, item in value.items():
            if name != "missing" or not isinstance(item, dict):
                marks += unknown_marks(item, f"{path}.{name}", name)
            else:
                marks += unknown_marks(item, path, name)
    elif isinstance(value, list):
        for item in value:
            if key in UNKNOWN_LISTS:
                marks[(path, json.dumps(item, sort_keys=True))] += 1
            marks += unknown_marks(item, f"{path}[]")
    return marks


def known_changes(before, after, path: str = "") -> Iterator[tuple[str, object, object]]:
    """Each place where a known value became another known value. A value that became null is now unknown: fine."""
    if after is None or after == "" or before == after:
        return
    if isinstance(before, dict) and isinstance(after, dict):
        for key in before.keys() | after.keys():
            if key == "missing":
                continue
            if key not in before:
                yield f"{path}.{key}", "(absent)", after[key]
            elif key in after:
                yield from known_changes(before[key], after[key], f"{path}.{key}")
            else:
                yield f"{path}.{key}", before[key], "(absent)"
        return
    if isinstance(before, list) and isinstance(after, list):
        old_items, new_items = by_identity(before), by_identity(after)
        if old_items is None or new_items is None:
            if len(before) != len(after):
                yield path, f"{len(before)} items", f"{len(after)} items"
                return
            old_items, new_items = dict(enumerate(before)), dict(enumerate(after))
        for key in old_items.keys() - new_items.keys():
            yield f"{path}[{key}]", old_items[key], "(absent)"
        for key in new_items.keys() - old_items.keys():
            yield f"{path}[{key}]", "(absent)", new_items[key]
        for key in old_items.keys() & new_items.keys():
            yield from known_changes(old_items[key], new_items[key], f"{path}[{key}]")
        return
    yield path, before, after


def by_identity(items: list) -> dict | None:
    """A list's items by what each is about, when every item says so and no two say the same."""
    if not items or not all(isinstance(item, dict) for item in items):
        return None
    keys = [tuple(f"{name}={item[name]}" for name in IDENTITY if item.get(name) is not None) for item in items]
    if not all(keys) or len(set(keys)) != len(keys):
        return None
    return {",".join(key): item for key, item in zip(keys, items, strict=True)}


@dataclass(frozen=True)
class Removal:
    """One input taken away from the invented game."""

    file: str
    path: tuple[str | int, ...]
    how: str  # "remove" the field, set it to "null", "blank" its text, or "drop" the record from its list

    @property
    def id(self) -> str:
        where = "".join(f"[{part}]" if isinstance(part, int) else f".{part}" for part in self.path)
        return f"{self.file}{where} {self.how}"


def feed_context(path: tuple, event: dict | None) -> str:
    """Whether a feed field is part of a full report (absent means not recorded) or of a change (absent means no
    change). A change can still say a value is unknown, with null."""
    if "seriesStateDelta" in path:
        return "change"
    if "seriesState" in path and not (event or {}).get("includesFullState", False):
        return "change"
    return "full"


REPORTED = frozenset({"games", "teams", "players", "segments"})
STRUCTURE = REPORTED | {"seriesState", "seriesStateDelta"}


def json_removals(file: str, value, path: tuple = (), event: dict | None = None) -> Iterator[Removal]:
    if isinstance(value, list):
        for index, item in enumerate(value):
            # The feed is a list of envelopes, each with a list of events.
            inner = item if file == FEED and len(path) == 2 and path[1] == "events" else event
            # A team, player, game or round result dropped from a full report is one the report leaves out, and a
            # cast dropped from the ability file is one it has no sample for. Other lists are what a player holds, so
            # a shorter one is a different inventory, not a missing one. A whole event that is not in the feed leaves
            # no trace to notice, so events and envelopes are only ever changed, never dropped.
            reported = path[-1] in REPORTED if path else file == CASTS
            if isinstance(item, dict) and feed_context(path, event) == "full" and reported:
                yield Removal(file, (*path, index), "drop")
            yield from json_removals(file, item, (*path, index), inner)
        return
    if not isinstance(value, dict):
        return
    for key, item in value.items():
        here = (*path, key)
        context = feed_context(here, event) if file == FEED else "full"
        if context == "full":
            yield Removal(file, here, "remove")
        # In a change, null says a value is unknown. A null list of reports is no report at all, as is a missing one.
        if item is not None and (context == "full" or key not in STRUCTURE):
            yield Removal(file, here, "null")
        if isinstance(item, str) and item:
            yield Removal(file, here, "blank")
        yield from json_removals(file, item, here, event)


def csv_removals(file: str) -> Iterator[Removal]:
    for index, row in enumerate(read_rows(SAMPLE, file)):
        for column, text in row.items():
            if text:
                yield Removal(file, (index, column), "blank")


def removals() -> list[Removal]:
    records = invented_records()
    found = [
        *json_removals(FEED, records[FEED]),
        *json_removals(CASTS, records[CASTS]),
        Removal(CASTS, (), "remove"),
        *csv_removals(GAMES_INDEX),
        *csv_removals(SERIES_INDEX),
    ]
    assert len({removal.id for removal in found}) == len(found)
    return found


def take_away(root: Path, removal: Removal) -> None:
    if removal.file.endswith(".csv"):
        rows = read_rows(root, removal.file)
        index, column = removal.path
        rows[index][column] = ""
        write_rows(root, removal.file, rows)
        return
    if not removal.path:
        (root / removal.file).unlink()
        return
    value = read_json(root, removal.file)
    *parents, last = removal.path
    holder = value
    for part in parents:
        holder = holder[part]
    if removal.how in {"remove", "drop"}:
        del holder[last]
    elif removal.how == "null":
        holder[last] = None
    else:
        holder[last] = ""
    write_json(root, removal.file, value)


@pytest.fixture(scope="module")
def full_answers(tmp_path_factory) -> dict[str, Outcome]:
    answers = dict(read_everything(invented_game(tmp_path_factory.mktemp("full") / "game")))
    refused = {read: outcome for read, outcome in answers.items() if outcome.status != 200}
    assert not refused, f"The full invented game must be readable everywhere: {refused}"
    return answers


def state_over_time(timeline: dict, times: list[str]) -> dict:
    """A round's players as what was known of each at every moment either answer has: the last sample by then.

    The timeline sends a sample only when something changes, so one fewer report can move a sample without changing
    what was known. What is compared is what the replay shows at each moment."""
    players = timeline.get("players") or []
    known = {}
    for player_id in sorted({sample["player_id"] for sample in players}):
        own = sorted((s for s in players if s["player_id"] == player_id), key=lambda sample: sample["at"])
        known[player_id] = {}
        for moment in times:
            seen = [sample for sample in own if sample["at"] <= moment]
            # Before a player's first sample nothing is known of them: unknown, like a null.
            state = (
                {k: v for k, v in seen[-1].items() if k not in {"at", "previous_event_at", "missing"}} if seen else None
            )
            known[player_id][moment] = state
    return timeline | {"players": known}


def still_there(timeline: dict, moments: set[tuple[str, str]]) -> dict:
    """What a round says of each player at each moment either answer lists in `still`.

    An event that gives a player's first place is a sample instead of an entry, so one fewer report can turn one into
    the other without changing what was known at that moment."""
    said = {(entry["player_id"], entry["at"]): entry["there"] for entry in timeline.get("still") or []}
    places = {}
    for sample in sorted(timeline.get("players") or [], key=lambda sample: sample["at"]):
        player_id, place = sample["player_id"], sample["position"]
        if place is not None and places.get(player_id) is None:
            said.setdefault((player_id, sample["at"]), True)
        places[player_id] = place
    return timeline | {"still": {" ".join(moment): said.get(moment, "(nothing said)") for moment in moments}}


def alive_over_time(timeline: dict, times: list[str]) -> dict:
    """A round's counts of living players as each team's count at every moment either answer has.

    The counts follow the samples (scouter/alive.py), so a sample that moves moves a count without changing what was
    known. Before a team's first count nothing is known of it: unknown, like a null."""
    counts = timeline.get("alive") or []
    known = {}
    for team_id in sorted({count["team_id"] for count in counts}):
        own = sorted((c for c in counts if c["team_id"] == team_id), key=lambda count: count["at"])
        known[team_id] = {}
        for moment in times:
            seen = [count for count in own if count["at"] <= moment]
            known[team_id][moment] = {k: v for k, v in seen[-1].items() if k not in {"at", "missing"}} if seen else None
    return timeline | {"alive": known}


def ability_spans(timeline: dict) -> list[dict]:
    abilities = timeline.get("abilities") or {}
    return [span for kind in ABILITY_KINDS for timer in abilities.get(kind) or [] for span in timer.get("spans") or []]


ABILITY_KINDS = ("charges", "fuel", "ultimates")


def abilities_over_time(timeline: dict, times: list[str]) -> dict:
    """A round's ability timers with each timer's spans as the span in effect at every moment either answer has.

    A span starts only when what is known changes, so one fewer report can merge two spans without changing what was
    known at any moment (scouter/ability_timers.py). Before a timer's first span nothing is known of it: unknown."""
    abilities = dict(timeline["abilities"])
    for kind in ABILITY_KINDS:
        timers = []
        for timer in abilities.get(kind) or []:
            spans = sorted(timer.get("spans") or [], key=lambda span: span["from_at"])
            known = {}
            for moment in times:
                seen = [span for span in spans if span["from_at"] <= moment]
                known[moment] = {k: v for k, v in seen[-1].items() if k not in {"from_at", "missing"}} if seen else None
            timers.append(timer | {"spans": known})
        abilities[kind] = timers
    return timeline | {"abilities": abilities}


def comparable(before, after):
    if isinstance(before, dict) and isinstance(after, dict) and "round_number" in before and "players" in before:
        samples = (before.get("players") or []) + (after.get("players") or [])
        counts = (before.get("alive") or []) + (after.get("alive") or [])
        spans = ability_spans(before) + ability_spans(after)
        times = sorted(
            {sample["at"] for sample in samples}
            | {count["at"] for count in counts}
            | {span["from_at"] for span in spans}
        )
        moments = {
            (entry["player_id"], entry["at"]) for answer in (before, after) for entry in answer.get("still") or []
        }
        before, after = still_there(before, moments), still_there(after, moments)
        before, after = state_over_time(before, times), state_over_time(after, times)
        if "alive" in before:
            before, after = alive_over_time(before, times), alive_over_time(after, times)
        if "abilities" in before and "abilities" in after:
            before, after = abilities_over_time(before, times), abilities_over_time(after, times)
    return before, after


# Reads that answer together with another, so what that one marks unknown counts for them too. My team's directory,
# overview and game list cover the games the Library can read, and the web shows /games' unreadable games beside them
# (F176).
COMPANIONS = {"GET /teams?": "GET /games", "GET /teams/games?": "GET /games", "GET /teams/overview?": "GET /games"}
# Answers whose job is to count what is recorded, so taking a record away lowers them. Coverage says how many rounds
# record kills, casts, positions, loadout values and plants: fewer is its answer, not a zero posing as known.
COUNTS_RECORDS = (("harness check_coverage", r"^\.result\.\w+\.(count|rounds)\b"),)


def opens_later(read: str, change: tuple[str, object, object]) -> bool:
    """A link to a round opens at a moment the records show the player there. Without an earlier report it is a later
    recorded moment, still a true one, and the app never says it was the first (D-059). An earlier time would be
    wrong."""
    where, old, new = change
    opens_at = read.startswith("harness position_heat") and re.search(r"\.rounds\[[^\]]*\]\.seconds$", where)
    return bool(opens_at) and old is not None and new > old


def judge(full: dict[str, Outcome], variant: dict[str, Outcome]) -> list[tuple[str, str]]:
    """Each read whose answer hides that an input was taken away, and how."""
    problems = []
    for read, outcome in variant.items():
        before = full[read]
        if outcome.status == 500:
            problems.append((read, f"crashed (500): {str(outcome.body)[:300]}"))
            continue
        if outcome.status != 200:
            detail = outcome.body.get("detail") if isinstance(outcome.body, dict) else outcome.body
            if not isinstance(detail, (str, list)) or not detail:
                problems.append((read, f"answered {outcome.status} without saying why"))
            continue
        old, new = comparable(before.body, outcome.body)
        changes = [
            change
            for change in known_changes(old, new)
            if not any(read.startswith(prefix) and re.search(where, change[0]) for prefix, where in COUNTS_RECORDS)
            and not opens_later(read, change)
        ]
        marks = unknown_marks(outcome.body) - unknown_marks(before.body)
        for prefix, companion in COMPANIONS.items():
            if read.startswith(prefix) and variant[companion].status == 200:
                marks += unknown_marks(variant[companion].body) - unknown_marks(full[companion].body)
        if changes and not marks:
            shown = "; ".join(f"{where}: {old!r} -> {new!r}" for where, old, new in changes[:4])
            problems.append((read, f"changed with nothing new marked unknown: {shown}"))
    return problems


@dataclass(frozen=True)
class Open:
    """A gap this check found that is not fixed yet. Each names the inputs and reads it covers and why it is open.
    A variant it names that no longer shows the gap fails, so a fixed gap can't keep its entry."""

    removal: str  # regex over Removal.id
    read: str  # regex over the read's label
    reason: str


OPEN = (
    Open(
        r"^val/practice\.json\[[2389]\]\.events\[0\]\.seriesState\.games\[0\]\.teams\[1\]\.id blank$"
        r"|^meta/games\.csv\[0\]\.team2_id blank$",
        r"^GET /games/[^/]+/stats/utility$",
        "Utility leaves out a player whose team can't be read in one report, with no sign. Their abilities have no "
        "row, which the panel shows as not used (scouter/utility.py, collect_utility_evidence).",
    ),
    Open(
        r"^val/practice\.json\[4\]\.events\[0\]\.seriesState\.games\[0\]\.teams\[0\]\.id blank$",
        r"^GET /games/[^/]+/stats/heatmap|^harness position_heat",
        "Heatmap drops a moment whose player's team is blank in that report instead of counting it as unassigned "
        "(scouter/heatmap.py, collect_heat_evidence).",
    ),
    Open(
        r"^val/practice\.json\[4\]\.events\[0\]\.seriesState\.games\[0\]\.id (null|blank)$",
        r"^GET /games/[^/]+/rounds/1$|^GET /games/[^/]+/stats/heatmap|^harness position_heat",
        "A list of changes whose map entry has no ID is read as no change, so the replay keeps the player's old "
        "position and the Heatmap loses the moment (scouter/feed.py, game_events routing).",
    ),
    Open(
        r"^val/practice\.json\[9\]\.events\[0\]\.seriesState\.games\[0\]\.teams\[0\]\.players\[0\]"
        r"\.position(\.[xy])? (remove|null)$|^val/practice\.json\[10\]\.events\[0\]\.target\.id blank$",
        r"^harness count_kills deaths",
        "Little homie's count_kills gives no row and no left-out round when every death it counts has no place or no "
        "player, so the count reads as none (scouter/harness/count.py, rows_for). Owned by the Little homie issue.",
    ),
)


def shard(found: list[Removal]) -> list[Removal]:
    """CI splits the variants over parallel jobs with MISSING_INPUT_SHARD=k/n (k from 1). Locally all of them run."""
    if not (spec := os.environ.get("MISSING_INPUT_SHARD")):
        return found
    number, total = (int(part) for part in spec.split("/"))
    return found[number - 1 :: total]


ALL_REMOVALS = shard(removals())


@pytest.mark.variants
@pytest.mark.parametrize("removal", ALL_REMOVALS, ids=lambda removal: removal.id)
def test_an_input_taken_away_is_shown_as_unknown(removal, full_answers, tmp_path):
    root = invented_game(tmp_path / "game")
    take_away(root, removal)
    answers = dict(read_everything(root))
    if removal.how == "remove" and removal.path[-2:] == ("weaponKills", "vandal"):
        # Removing the only entry leaves a present, empty object, the feed's explicit record of a kill with no gun.
        for read in ("harness weapon_use gun kills", "harness weapon_use every gun kill"):
            body = full_answers[read].body
            result = body["result"]
            (row,) = result["rows"]
            # Only a gun that was asked for has a row without a kill.
            rows = [row | {"count": 0, "rounds": []}] if result["filters"]["gun"] else []
            full_answers = full_answers | {read: Outcome(200, body | {"result": result | {"rows": rows}})}
            assert answers[read] == full_answers[read]
    problems = judge(full_answers, answers)
    rules = [rule for rule in OPEN if re.search(rule.removal, removal.id)]
    known = [(read, how) for read, how in problems if any(re.search(rule.read, read) for rule in rules)]
    fixed = [rule.reason for rule in rules if not any(re.search(rule.read, read) for read, _ in known)]
    problems = [problem for problem in problems if problem not in known]
    assert not problems, (
        f"Taking away {removal.id} gave an answer that hides the missing input:\n  "
        + "\n  ".join(f"{read} {how}" for read, how in problems)
        + "\nMissing data must be shown as unknown - null plus a reason (models.Observation), an excluded round or an"
        " unreadable game - never as 0, an empty list or 'none'. See docs/TESTING.md, 'Missing data is never zero'."
    )
    assert not fixed, f"This gap is fixed for {removal.id}. Remove its entry from OPEN: {fixed}"
    if known:
        pytest.xfail(f"Open gap: {'; '.join(rule.reason for rule in rules)}")


# Keys the reader looks up that are not feed or index fields: its own state, and text it searches an event type or
# an ID for.
NOT_INPUT_FIELDS = {
    "agent": "a key of the replay's own player state (feed.py player_state)",
    "weapon": "a key of the replay's own player state",
    "team_id": "a key of the replay's own player state",
    "health": "a key of the replay's own player state",
    "ultimate_points": "a key of the replay's own player state",
    "ability_ready": "the replay's own flags from ready on abilities without charges",
    "bomb": "searched for in an event type",
    "-!": "marks an undo in an event type",
    "/": "searched for in a game ID",
    "": "the roster's key for players reported without an ID (feed.py record_roster)",
}
READERS = ("feed.py", "replay.py", "catalog.py", "weapons.py", "totals.py")


def keys_read(source: str) -> set[str]:
    keys = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Subscript) and isinstance(node.slice, ast.Constant):
            keys.add(node.slice.value)
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.args:
            if node.func.attr in {"get", "pop", "setdefault"} and isinstance(node.args[0], ast.Constant):
                keys.add(node.args[0].value)
        elif isinstance(node, ast.Compare) and isinstance(node.left, ast.Constant):
            if any(isinstance(op, (ast.In, ast.NotIn)) for op in node.ops):
                keys.add(node.left.value)
    return {key for key in keys if isinstance(key, str)}


def input_fields() -> set[str]:
    fields = set()

    def walk(value):
        if isinstance(value, dict):
            fields.update(value)
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    for records in invented_records().values():
        walk(records)
    for index in (GAMES_INDEX, SERIES_INDEX):
        with (SAMPLE / index).open(encoding="utf-8", newline="") as stream:
            fields.update(next(csv.reader(stream)))
    return fields


def test_every_field_the_reader_uses_is_varied():
    """The variants take away every field of the invented game. A field the reader starts to use must be in it too,
    or no variant would ever take it away."""
    read = set().union(*(keys_read((SERVICE / "scouter" / name).read_text()) for name in READERS))
    unvaried = sorted(read - input_fields() - NOT_INPUT_FIELDS.keys())
    assert not unvaried, (
        f"The reader uses {unvaried}, which the invented game in tests/invented_variants.py (invented_records) does "
        "not have, so no variant takes them away. Add them there with invented values, or to NOT_INPUT_FIELDS with a "
        "reason if they are not match data."
    )
    stale = sorted(NOT_INPUT_FIELDS.keys() - read)
    assert not stale, f"NOT_INPUT_FIELDS lists keys the reader no longer uses: {stale}"


def schema_fields() -> set[str]:
    """Every field name in the service's response schemas and Little homie's results."""
    from scouter.harness import count, results

    names = set()
    for schema in json.loads((SERVICE / "openapi.json").read_text())["components"]["schemas"].values():
        names.update(schema.get("properties", {}))
    for module in (count, results):
        for model in vars(module).values():
            if isinstance(model, type) and hasattr(model, "model_fields"):
                names.update(model.model_fields)
    return names


def test_the_unknown_markers_are_response_fields():
    """A marker that no response has any more would quietly stop counting. Each must still be a field name."""
    markers = UNKNOWN_LISTS | UNKNOWN_COUNTS | PROBLEM_TEXT | RECORDED_FLAGS | PROVENANCE | {"missing"}
    assert not markers - schema_fields(), f"Not a response field any more: {sorted(markers - schema_fields())}"


# Answers Junie found hiding missing data, replayed against the judge: each must be caught. Shapes are cut down to
# the fields that matter; every value is invented.
PAST_FINDINGS = {
    "F267 Heatmap positions total 0 for a round with no barrier time": (
        {"teams": [{"team_id": "blue", "positions": {"total": 3, "unplaced": 0, "cells": [], "missing": {}}}]},
        {"teams": [{"team_id": "blue", "positions": {"total": 0, "unplaced": 0, "cells": [], "missing": {}}}]},
    ),
    "F180 My team K/D counts a missing kill as zero": (
        {"players": [{"id": "kite", "kd": {"ratio": 1.0, "kills": 1, "deaths": 1, "games": 1, "missing": {}}}]},
        {"players": [{"id": "kite", "kd": {"ratio": 0.0, "kills": 0, "deaths": 1, "games": 1, "missing": {}}}]},
    ),
    "F445 A failed roster read looks like a game with no players": (
        {"players": [{"id": "kite"}], "games_with_players": 1, "games_checked": 1, "games_unreadable": 0},
        {"players": [], "games_with_players": 0, "games_checked": 1, "games_unreadable": 0},
    ),
    "F364 An unreadable replay makes an agent filter match zero games": (
        {"games": [{"label": {"game_id": "practice.1.ascent"}}], "unavailable_games": []},
        {"games": [], "unavailable_games": []},
    ),
    "F448 An unreadable ability inventory is shown as none": (
        {"players": [{"player_id": "kite", "abilities": [{"id": "cloudburst", "charges": 2}], "missing": {}}]},
        {"players": [{"player_id": "kite", "abilities": [], "missing": {}}]},
    ),
    "F472 A blank killer ID makes count_kills report zero": (
        {"rows": [{"label": "Kite", "count": 1, "out_of": 1, "left_out": []}], "excluded_rounds": []},
        {"rows": [{"label": "Kite", "count": 0, "out_of": 1, "left_out": []}], "excluded_rounds": []},
    ),
}


@pytest.mark.parametrize("finding", PAST_FINDINGS)
def test_past_findings_would_have_been_caught(finding):
    before, after = PAST_FINDINGS[finding]
    full, variant = {"read": Outcome(200, before)}, {"read": Outcome(200, after)}
    assert judge(full, variant), f"{finding} would pass the judge"
    # The same answer saying the value is unknown passes.
    assert not judge(full, {"read": Outcome(200, unknown_version(after))})


def unknown_version(answer):
    """The answer as it should have been: the changed values null, with a reason."""
    if isinstance(answer, dict):
        fixed = {key: unknown_version(value) for key, value in answer.items()}
        for key in ("total", "unplaced", "kills", "ratio", "count", "abilities", "players", "games"):
            if key in fixed and fixed[key] in (0, 0.0, []):
                fixed[key] = None
                fixed["missing"] = {**fixed.get("missing", {}), key: "Not recorded."}
        return fixed
    if isinstance(answer, list):
        return [unknown_version(item) for item in answer]
    return answer
