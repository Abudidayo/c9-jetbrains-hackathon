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
    return load(FIXTURES / "board-doc.sample.json")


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


# --- Scouting API shapes (contract/utility-dataset.schema.json, contract/scout-teams.schema.json) ---


def _generator(name: str):
    spec = importlib.util.spec_from_file_location(name, REPO / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _validator(schema_file: str) -> Draft202012Validator:
    schema = load(CONTRACT / schema_file)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


def test_sample_utility_dataset_is_valid_and_synthetic():
    dataset = load(FIXTURES / "utility-dataset.sample.json")
    assert list(_validator("utility-dataset.schema.json").iter_errors(dataset)) == []
    assert list(_validator("scout-teams.schema.json").iter_errors(load(FIXTURES / "scout-teams.sample.json"))) == []
    assert dataset["synthetic"] is True
    assert dataset["position_kind"] == "caster"
    assert "landing_position" in dataset["unavailable"]


def test_sample_utility_dataset_is_what_the_generator_writes():
    module = _generator("make_synthetic_utility")
    dataset, teams = module.build()
    assert module.UTILITY_OUT.read_text(encoding="utf-8") == module.render(dataset)
    assert load(module.TEAMS_OUT) == teams


def test_sample_utility_dataset_references_are_consistent():
    dataset = load(FIXTURES / "utility-dataset.sample.json")
    rounds = {(r["game_id"], r["round"]) for r in dataset["rounds"]}
    assert {r["game_id"] for r in dataset["rounds"]} == {g["id"] for g in dataset["games"]}
    assert len(rounds) == len(dataset["rounds"])
    players = {p["id"] for p in dataset["players"]}
    abilities = {a["id"] for a in dataset["abilities"]}
    for cast in dataset["casts"]:
        assert (cast["game_id"], cast["round"]) in rounds
        assert cast["player_id"] in players and cast["ability"] in abilities
        assert (cast["t_ms"] is None) == (cast["phase"] == "buy")
        if cast["view_x"] is not None:
            assert abs(cast["view_x"] ** 2 + cast["view_y"] ** 2 - 1) < 1e-3


def test_sample_abilities_agree_with_the_api_catalogue():
    from motif_api.abilities import ability_category, ability_name

    for ability in load(FIXTURES / "utility-dataset.sample.json")["abilities"]:
        assert ability["name"] == ability_name(ability["id"])
        assert ability["category"] == ability_category(ability["id"])


def test_api_responses_match_the_schemas(tmp_path):
    """The real API code, over made-up extracts, produces what the schemas describe."""
    import pyarrow as pa
    import pyarrow.parquet as pq
    from fastapi.testclient import TestClient

    from motif_api.app import create_app
    from motif_api.store import DataPaths, ScoutStore

    def write(table: str, rows: list[dict], root: str = "extract/val") -> None:
        folder = tmp_path / root / table
        folder.mkdir(parents=True)
        pq.write_table(pa.Table.from_pylist(rows), folder / "s1.parquet")

    key = {"series_id": "s1", "game_id": "g1"}
    write("games", [key | {"map": "Bind", "patch": "11.08", "started_at": "2026-01-10T18:00:00.000Z",
                           "series_valid": True, "team1_id": "a", "team1_name": "Team Alpha", "team1_score": 13,
                           "team1_won": True, "team2_id": "b", "team2_name": "Team Beta", "team2_score": 5,
                           "team2_won": False}])  # fmt: skip
    write("rounds", [key | {"round_seq": 1, "final_attempt": 1, "team1_id": "a", "team1_side": "defender",
                            "team1_won": True, "team2_id": "b", "team2_side": "attacker", "team2_won": False}])  # fmt: skip
    write("abilities", [key | {"event_id": "e1", "t": 1.0, "round_seq": 1, "round_attempt": 1,
                               "d_t_since_freeze_end": 3.25, "reversed_event": False, "player_id": "p1",
                               "team_id": "a", "side": "defender", "ability_id": "trapwire", "x": 10.0, "y": 20.0,
                               "phase": "action"}])  # fmt: skip
    write("player_games", [key | {"team_id": "a", "player_id": "p1", "player_name": "alpha_one",
                                  "character_name": "cypher"}])  # fmt: skip
    write("loadouts", [key | {"round_seq": 1, "round_attempt": 1, "team_id": "a", "player_id": "p1",
                              "loadout_value": 800}])  # fmt: skip

    client = TestClient(create_app(ScoutStore(DataPaths(derived=tmp_path))))
    teams = client.get("/api/v1/scout/teams").json()
    assert list(_validator("scout-teams.schema.json").iter_errors(teams)) == []
    dataset = client.get("/api/v1/scout/utility", params={"team_id": "a", "map": "bind"}).json()
    assert list(_validator("utility-dataset.schema.json").iter_errors(dataset)) == []
    assert len(dataset["casts"]) == 1
