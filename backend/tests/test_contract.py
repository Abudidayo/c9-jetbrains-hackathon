"""The shared contract: schemas in contract/, synthetic fixtures in fixtures/synthetic/.

The schemas are the single source for the frontend types, so these tests are what keeps a fixture, the generator and
the documented rules in step.
"""

from __future__ import annotations

import copy
import importlib.util
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

REPO = Path(__file__).resolve().parents[2]
CONTRACT = REPO / "contract"
FIXTURES = REPO / "fixtures" / "synthetic"


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def validator(name: str) -> Draft202012Validator:
    schema = load(CONTRACT / f"{name}.schema.json")
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


def errors(name: str, doc: dict) -> list[str]:
    return [f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in validator(name).iter_errors(doc)]


@pytest.fixture(scope="module")
def match() -> dict:
    return load(FIXTURES / "match-timeline.sample.json")


@pytest.fixture(scope="module")
def board() -> dict:
    doc = load(FIXTURES / "board-doc.sample.json")
    doc.pop("synthetic")  # the fixture marker required by fixtures/synthetic/README.md; not part of BoardDoc
    return doc


def resolve(doc: dict, pointer: str):
    node = doc
    for part in pointer.strip("/").split("/"):
        node = node[int(part)] if isinstance(node, list) else node[part]
    return node


def test_sample_match_is_valid(match):
    assert errors("match-timeline", match) == []
    assert match["synthetic"] is True
    assert len(match["rounds"]) >= 3


def test_sample_match_is_what_the_generator_writes():
    spec = importlib.util.spec_from_file_location("make_synthetic_match", REPO / "scripts" / "make_synthetic_match.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.OUT.read_text(encoding="utf-8") == module.render(module.build())


def test_sample_match_references_are_consistent(match):
    team_ids = {t["id"] for t in match["teams"]}
    player_ids = {p["id"] for p in match["players"]}
    assert {p["team_id"] for p in match["players"]} == team_ids
    for rnd in match["rounds"]:
        assert rnd["attacking_team_id"] in team_ids
        assert rnd["winner_team_id"] in team_ids
        assert set(rnd["score_after"]) == team_ids
        assert {t["player_id"] for t in rnd["tracks"]} == player_ids
        for track in rnd["tracks"]:
            assert len(track["t_ms"]) == len(track["x"]) == len(track["y"]) > 0
            assert track["t_ms"] == sorted(set(track["t_ms"]))
            assert track["t_ms"][-1] <= rnd["duration_ms"]
        times = [e["t_ms"] for e in rnd["events"]]
        assert times == sorted(times)
        for event in rnd["events"]:
            assert event["player_id"] in player_ids
            assert 0 <= event["t_ms"] <= rnd["duration_ms"]
    assert match["rounds"][-1]["score_after"] == {
        tid: sum(r["winner_team_id"] == tid for r in match["rounds"]) for tid in team_ids
    }


def test_every_unavailable_entry_points_at_a_null(match):
    assert match["unavailable"]
    for entry in match["unavailable"]:
        assert resolve(match, entry["path"]) is None, entry["path"]


def test_sample_match_exercises_missing_data(match):
    """Playback and feedback need a position gap and a cast without a position to test against."""
    interval = 1000 / match["rounds"][0]["sample_rate_hz"]
    gaps = [b - a for r in match["rounds"] for t in r["tracks"] for a, b in zip(t["t_ms"], t["t_ms"][1:])]
    assert max(gaps) > 2 * interval
    casts = [e for r in match["rounds"] for e in r["events"] if e["type"] == "ability_cast"]
    assert any(e["position"] is None for e in casts)


def test_sample_board_is_valid(board, match):
    assert errors("board-doc", board) == []
    assert board["match_ref"]["match_id"] == match["match"]["id"]
    assert {item["kind"] for item in board["items"]} == {"token", "drawing", "note"}
    assert len({item["id"] for item in board["items"]}) == len(board["items"])


@pytest.mark.parametrize(
    "mutate",
    [
        lambda m: m["rounds"][0]["events"][0].update(position_kind="landing"),
        lambda m: m["rounds"][0].pop("winner_team_id"),
        lambda m: m["rounds"][0].update(duration_ms=0.5),
        lambda m: m["source"].update(kind="scraped"),
        lambda m: m.update(grid_series_id="x"),
        lambda m: m["rounds"][0]["events"][0].update(type="teleport"),
    ],
    ids=[
        "landing-position",
        "missing-required",
        "non-integer-ms",
        "unknown-source",
        "source-field-at-top",
        "unknown-event",
    ],
)
def test_match_schema_rejects(match, mutate):
    doc = copy.deepcopy(match)
    assert doc["rounds"][0]["events"][0]["type"] == "ability_cast"
    mutate(doc)
    assert errors("match-timeline", doc)


@pytest.mark.parametrize(
    "mutate",
    [
        lambda b: b["items"][0].update(kind="sticker"),
        lambda b: b["items"][2].update(color="yellow"),
        lambda b: b["items"][2].update(points=[1, 2]),
        lambda b: b.update(rounds=[]),
    ],
    ids=["unknown-item", "bad-color", "one-point-drawing", "match-data-in-board"],
)
def test_board_schema_rejects(board, mutate):
    doc = copy.deepcopy(board)
    mutate(doc)
    assert errors("board-doc", doc)
