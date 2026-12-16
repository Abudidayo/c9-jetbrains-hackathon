"""Bad input breaks only that item (Junie category `error_handling`).

A Library holds two invented games: the practice game and a second copy of it in the starter's compressed format.
Each case below breaks the second game's files in one way. Every route and counting tool is then asked about both
games, and:

- nothing answers 500 or crashes, for either game;
- the broken game gets a documented answer: an error with a sentence (404, 422 or 503), or an answer that marks what
  it could not read, judged as `test_missing_inputs` judges a missing input;
- the good game answers exactly as it does in a Library where nothing is broken, and still appears in every list.

Several cases replay findings Junie made, named by their finding ID.
"""

import json
import re
from collections.abc import Callable
from compression import zstd
from pathlib import Path

import pytest
from invented_variants import (
    FEED,
    GAME,
    GAMES_INDEX,
    SERIES_INDEX,
    Outcome,
    invented_game,
    invented_records,
    read_everything,
    read_rows,
    write_rows,
)
from test_missing_inputs import judge

SECOND = "drill.1.ascent"
SECOND_FEED = "val/drill.jsonl.zst"
SECOND_CASTS = "val/drill-casts.json"


def two_games(root: Path) -> Path:
    """The practice game, and the same invented game again as series `drill`, stored as the starter stores a feed."""
    invented_game(root)
    games = read_rows(root, GAMES_INDEX)
    games.append(games[0] | {"series_id": "drill"})
    write_rows(root, GAMES_INDEX, games)
    series = read_rows(root, SERIES_INDEX)
    series.append(series[0] | {"series_id": "drill", "file": SECOND_FEED, "ability_supplement": SECOND_CASTS})
    write_rows(root, SERIES_INDEX, series)
    write_feed(root, invented_records()[FEED])
    (root / SECOND_CASTS).write_bytes((root / "val/casts.json").read_bytes())
    return root


def write_feed(root: Path, envelopes: list) -> None:
    with zstd.open(root / SECOND_FEED, "wt") as stream:
        for envelope in envelopes:
            stream.write(json.dumps(envelope) + "\n")


def edit_feed(edit: Callable[[list], None]) -> Callable[[Path], None]:
    def apply(root: Path):
        envelopes = invented_records()[FEED]
        edit(envelopes)
        write_feed(root, envelopes)

    return apply


def event(envelopes: list, kind: str, nth: int = 0) -> dict:
    return [e["events"][0] for e in envelopes if e["events"][0]["type"] == kind][nth]


def first_player(envelopes: list, kind: str = "round-ended-freezetime") -> dict:
    return event(envelopes, kind)["seriesState"]["games"][0]["teams"][0]["players"][0]


def edit_index(name: str, change: Callable[[dict], dict | None]) -> Callable[[Path], None]:
    def apply(root: Path):
        rows = read_rows(root, name)
        rows[1] = change(rows[1]) or rows[1]
        write_rows(root, name, rows)

    return apply


def set_in(item: dict, key: str, value) -> None:
    item[key] = value


def write_bytes(path: str, data: bytes) -> Callable[[Path], None]:
    return lambda root: (root / path).write_bytes(data)


def truncate(path: str, keep: float) -> Callable[[Path], None]:
    def apply(root: Path):
        data = (root / path).read_bytes()
        (root / path).write_bytes(data[: int(len(data) * keep)])

    return apply


def raw_line(text: str, at: int) -> Callable[[Path], None]:
    """Put one line that is not a JSON record into the feed."""

    def apply(root: Path):
        lines = zstd.decompress((root / SECOND_FEED).read_bytes()).decode().splitlines()
        lines.insert(at, text)
        (root / SECOND_FEED).write_bytes(zstd.compress(("\n".join(lines) + "\n").encode()))

    return apply


def gone(path: str) -> Callable[[Path], None]:
    return lambda root: (root / path).unlink()


def directory(path: str) -> Callable[[Path], None]:
    def apply(root: Path):
        (root / path).unlink()
        (root / path).mkdir()

    return apply


def duplicate_player(envelopes):
    report = event(envelopes, "round-ended-freezetime")["seriesState"]["games"][0]["teams"]
    report[1]["players"].append(dict(report[0]["players"][0]))


BREAKAGES: dict[str, Callable[[Path], None]] = {
    # Unreadable files.
    "feed truncated mid-frame": truncate(SECOND_FEED, 0.5),
    "feed is not zstd": write_bytes(SECOND_FEED, b"not a compressed feed"),
    "feed is empty": write_bytes(SECOND_FEED, b""),
    "feed has a line that is not JSON": raw_line('{"occurredAt": "2026-01-01T12:00:00Z", "events": [', 3),
    "feed has a line that is a JSON list": raw_line("[1, 2, 3]", 3),
    "feed has a NaN token": raw_line('{"occurredAt": NaN, "events": []}', 3),
    "feed file missing": gone(SECOND_FEED),
    "feed path is a folder": directory(SECOND_FEED),
    "ability file truncated": truncate(SECOND_CASTS, 0.5),
    "ability file is an object": write_bytes(SECOND_CASTS, b'{"casts": []}'),
    "ability file missing": gone(SECOND_CASTS),
    # Wrong types.
    "F114 a player observation is null": edit_feed(
        lambda feed: event(feed, "round-ended-freezetime")["seriesState"]["games"][0]["teams"][0]["players"].append(
            None
        )
    ),
    "events is an object": edit_feed(lambda feed: set_in(feed[3], "events", {"type": "round-ended-freezetime"})),
    "players is an object": edit_feed(
        lambda feed: set_in(
            event(feed, "round-ended-freezetime")["seriesState"]["games"][0]["teams"][0], "players", {"id": "kite"}
        )
    ),
    "teams is text": edit_feed(
        lambda feed: set_in(event(feed, "round-ended-freezetime")["seriesState"]["games"][0], "teams", "blue")
    ),
    "round number is text": edit_feed(
        lambda feed: set_in(event(feed, "game-started-round")["target"]["state"], "sequenceNumber", "1")
    ),
    "money is text": edit_feed(
        lambda feed: set_in(event(feed, "round-ended-freezetime")["seriesState"]["games"][0]["teams"][0], "money", "50")
    ),
    "charges are text": edit_feed(
        lambda feed: set_in(event(feed, "player-used-ability")["target"]["state"], "charges", "1")
    ),
    "kill victim is an object": edit_feed(
        lambda feed: set_in(event(feed, "player-killed-player")["target"], "id", {"id": "kite"})
    ),
    "includesFullState is text": edit_feed(
        lambda feed: set_in(event(feed, "round-ended-freezetime"), "includesFullState", "yes")
    ),
    # Coordinates.
    "F258 cast position is text": edit_feed(
        lambda feed: set_in(event(feed, "player-used-ability")["actor"]["state"], "game", {"position": "unknown"})
    ),
    "F181 a player coordinate is text": edit_feed(lambda feed: set_in(first_player(feed)["position"], "x", "far")),
    "a coordinate is infinite": edit_feed(lambda feed: set_in(first_player(feed)["position"], "y", 1e400)),
    "a coordinate is out of range": edit_feed(lambda feed: set_in(first_player(feed)["position"], "x", 1e300)),
    "a position is a list": edit_feed(lambda feed: set_in(first_player(feed), "position", [20, 40])),
    # Dates.
    "an event time is not a date": edit_feed(lambda feed: set_in(feed[3], "occurredAt", "yesterday")),
    "an event time is a number": edit_feed(lambda feed: set_in(feed[3], "occurredAt", 1767268810)),
    "an event time is out of range": edit_feed(lambda feed: set_in(feed[3], "occurredAt", "2026-13-45T25:61:00Z")),
    "start date in the index is not a date": edit_index(GAMES_INDEX, lambda row: row | {"started_at": "soon"}),
    # Duplicates.
    "a player is reported on both teams": edit_feed(duplicate_player),
    "a round is started twice": edit_feed(lambda feed: feed.insert(3, feed[2])),
    "two index rows give the same game differently": lambda root: write_rows(
        root, GAMES_INDEX, [*read_rows(root, GAMES_INDEX), read_rows(root, GAMES_INDEX)[1] | {"team1_score": "2"}]
    ),
    # The index.
    "F065 F066 a malformed score": edit_index(GAMES_INDEX, lambda row: row | {"team1_score": "two"}),
    "a negative score": edit_index(GAMES_INDEX, lambda row: row | {"team2_score": "-1"}),
    "F024 a series missing from the series index": edit_index(GAMES_INDEX, lambda row: row | {"series_id": "nowhere"}),
    "a game ID with a slash": edit_index(GAMES_INDEX, lambda row: row | {"game_id": "as/cent"}),
    "a session that is not a number": edit_index(GAMES_INDEX, lambda row: row | {"session": "first"}),
    "a feed path outside the data folder": edit_index(
        SERIES_INDEX, lambda row: row | {"file": "../../elsewhere.jsonl.zst"}
    ),
}

GOOD_ONLY = {"GET /games", "POST /library/games"}


@pytest.fixture(scope="module")
def library_answers(tmp_path_factory) -> dict[str, dict[str, Outcome]]:
    root = two_games(tmp_path_factory.mktemp("good") / "data")
    answers = {game: dict(read_everything(root, game)) for game in (GAME, SECOND)}
    refused = {
        read: outcome.status for game in answers.values() for read, outcome in game.items() if outcome.status != 200
    }
    assert not refused, f"Both invented games must be readable everywhere before one is broken: {refused}"
    return answers


def listed(answer, game_id: str):
    """The good game's entry in a list answer, wherever the list keeps it."""
    text = json.dumps(answer, sort_keys=True)
    return game_id in text


# Gaps this check found that are not fixed yet, by breakage: the reads they show in and why they are open. A
# breakage whose gap is fixed fails until its entry goes.
OPEN = {
    "a player is reported on both teams": (
        r"^GET /games/drill\.1\.ascent/rounds/1 |^GET /teams/overview\?team_id=blue",
        "A report listing one player on both teams is ambiguous. Duels says so, but the Replay shows the last team "
        "listed and My team leaves that game out of the player's totals with no sign (scouter/feed.py observe_event, "
        "scouter/teams.py game_players).",
    ),
}


@pytest.mark.parametrize("breakage", BREAKAGES)
def test_a_broken_game_breaks_only_itself(breakage, library_answers, tmp_path):
    root = two_games(tmp_path / "data")
    BREAKAGES[breakage](root)
    answers = {game: dict(read_everything(root, game)) for game in (GAME, SECOND)}
    problems = [f"{read} {how}" for read, how in judge(library_answers[SECOND], answers[SECOND])]
    for game, reads in answers.items():
        for read, outcome in reads.items():
            if outcome.status == 500:
                problems.append(f"{read} crashed: {str(outcome.body)[:300]}")
            elif outcome.status != 200:
                detail = outcome.body.get("detail") if isinstance(outcome.body, dict) else outcome.body
                if outcome.status not in {404, 422, 424, 503} or not detail:
                    problems.append(f"{read} answered {outcome.status} without a documented reason: {outcome.body}")
                elif game == GAME:
                    problems.append(f"{read} refused the good game because the other one is broken: {detail}")
            elif game == GAME and read in GOOD_ONLY:
                if not listed(outcome.body, GAME):
                    problems.append(f"{read} no longer lists the good game")
            elif game == GAME and not read.startswith(("GET /teams", "harness")):
                if outcome.body != library_answers[GAME][read].body:
                    problems.append(f"{read} changed for the good game")
    pattern, reason = OPEN.get(breakage, (None, None))
    known = [problem for problem in problems if pattern and re.search(pattern, problem)]
    problems = [problem for problem in problems if problem not in known]
    assert not problems, (
        f"With the second game broken ({breakage}):\n  "
        + "\n  ".join(problems)
        + "\nA bad file or value must break only its own game or item: a 404, 422 or 503 with a sentence for that "
        "game, never a 500, and the other games answer as before. "
        "See docs/TESTING.md, 'Bad input breaks only that item'."
    )
    assert not pattern or known, f"The open gap for {breakage!r} is fixed. Remove its entry from OPEN."
    if known:
        pytest.xfail(f"Open gap: {reason}")
