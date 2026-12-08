import csv
import json
import shutil
from compression import zstd
from copy import deepcopy
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE

GAME = "/games/practice.1.ascent"
ROUND = GAME + "/rounds/"
HOST = "http://127.0.0.1"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "no-local-data"), base_url=HOST)


def test_game_list_uses_invented_sample_without_data(client):
    response = client.get("/games")
    assert response.status_code == 200
    (game,) = response.json()
    assert game["source"] == "invented"
    assert game["id"] == "practice.1.ascent"
    assert [game[k] for k in ("map", "event", "stage")] == ["Ascent", "Invented practice game", "Two-round drill"]
    assert game["started_at"] == "2026-01-01T12:00:00Z"
    assert game["score_scope"] == "all rounds in this game"
    assert [(t["name"], t["rounds_won"]) for t in game["teams"]] == [("Cloud9", 1), ("Team Liquid", 1)]


def test_game_rounds_link_results_sides_and_economy(client):
    detail = client.get(GAME).json()
    assert detail["game"] == client.get("/games").json()[0]
    first, second = detail["rounds"]
    assert [(r["number"], r["winner_team_id"], r["end_reason"]) for r in (first, second)] == [
        (1, "blue", "explosion"),
        (2, "red", "elimination"),
    ]
    assert [r["teams"][0]["side"] for r in (first, second)] == ["attacker", "defender"]
    assert first["teams"][0] == {
        "team_id": "blue",
        "side": "attacker",
        "credits": 0,
        "loadout_value": 800,
        "missing": {},
    }


def test_round_replay_reports_cast_charges_spike_and_player_state(client):
    first = client.get(ROUND + "1").json()
    assert (first["game_id"], first["round_number"]) == ("practice.1.ascent", 1)
    cast, plant, explosion = first["events"]
    assert [e["at"] for e in first["events"]] == sorted(e["at"] for e in first["events"])
    assert cast["kind"] == "cast" and cast["ability_id"] == "cloudburst"
    assert cast["player_id"] == "kite" and cast["charges_left"] == 1
    assert (cast["cast_position"], cast["position_source"]) == ({"x": 25, "y": 46}, "supplement")
    assert [e["action"] for e in (plant, explosion)] == ["player-completed-plantBomb", "player-completed-explodeBomb"]
    kite = [p for p in first["players"] if p["player_id"] == "kite"]
    assert [(p["abilities"][0]["charges"], p["position"]["x"], p["alive"]) for p in kite] == [
        (2, 20, True),
        (1, 24, True),
    ]
    second = client.get(ROUND + "2").json()
    (kill,) = second["events"]
    assert (kill["kind"], kill["killer_id"], kill["victim_id"]) == ("kill", "fern", "kite")
    after = second["players"][-1]
    assert after["at"] == kill["at"] and after["alive"] is False and after["name"] == "Kite"


@pytest.fixture
def starter(tmp_path):
    """Repack only the invented sample into the starter's compressed on-disk format."""
    root = shutil.copytree(SAMPLE, tmp_path / "invented-starter")
    path = root / "val/practice.json"
    envelopes = json.loads(path.read_bytes())
    path.unlink()
    index = root / "val/series.csv"
    index.write_text(index.read_text().replace("val/practice.json", "val/replay.jsonl.zst"))
    return root, envelopes


def write_feed(root, envelopes):
    with zstd.open(root / "val/replay.jsonl.zst", "wt") as stream:
        for envelope in envelopes:
            stream.write(json.dumps(envelope) + "\n")


def test_missing_facts_are_explained_and_zero_charges_survive(starter, monkeypatch):
    root, events = starter
    (root / "val/casts.json").unlink()
    for envelope in events:
        (event,) = envelope["events"]
        if event["type"] == "round-ended-freezetime":
            del event["seriesState"]["games"][0]["teams"][0]["money"]
        if event["type"] == "player-used-ability":
            event["target"]["state"]["charges"] = 0
            event["actor"]["state"] = {}
    write_feed(root, events)
    monkeypatch.setenv("STL_DATA_DIR", str(root))
    client = TestClient(create_app(), base_url=HOST)
    first = client.get(GAME).json()["rounds"][0]
    assert first["teams"][0]["credits"] is None and first["teams"][0]["missing"]["credits"]
    cast = client.get(ROUND + "1").json()["events"][0]
    assert cast["charges_left"] == 0
    assert cast["cast_position"] is None and cast["position_source"] is None
    assert set(cast["missing"]) == {"cast_position", "position_source"}


def test_keeps_only_selected_session_round_attempt_and_unreversed_actions(starter):
    root, events = starter

    def of_type(kind):
        return next(i for i, envelope in enumerate(events) if envelope["events"][0]["type"] == kind)

    cast = of_type("player-used-ability")
    rollback = deepcopy(events[of_type("game-started-round")])
    rollback["events"][0]["type"] = "game-!started-round"
    abandoned = events[2 : cast + 1] + [rollback]
    undo_cast = deepcopy(events[cast])
    undo_cast["events"][0]["type"] = "player-!used-ability"
    replay = events[:2] + abandoned + events[2 : cast + 1] + [undo_cast] + events[cast + 1 :]
    write_feed(root, events + replay)
    games_csv = root / "meta/games.csv"
    with games_csv.open() as stream:
        (game,) = csv.DictReader(stream)
    with games_csv.open("a") as stream:
        writer = csv.DictWriter(stream, fieldnames=game.keys())
        writer.writerow(dict(game, session=2))
        writer.writerow(dict(game, session=3, session_valid="false"))
    client = TestClient(create_app(root), base_url=HOST)
    assert len(client.get("/games").json()) == 2
    assert client.get(ROUND + "1").json()["events"][0]["kind"] == "cast"
    replayed = client.get("/games/practice.2.ascent/rounds/1").json()
    assert [e["kind"] for e in replayed["events"]] == ["spike", "spike"]
    assert len(replayed["players"]) == 3


def test_missing_feed_and_bad_routes(starter, client):
    root, _ = starter
    incomplete = TestClient(create_app(root), base_url=HOST)
    assert incomplete.get("/games").status_code == 200
    assert incomplete.get(GAME).status_code == 503
    (root / "val/replay.jsonl.zst").write_bytes(b"Invented broken feed")
    assert incomplete.get(GAME).status_code == 503
    assert client.get("/games/unknown").status_code == 404
    assert client.get(ROUND + "99").status_code == 404
    assert client.get(ROUND + "one").status_code == 422
    assert client.post("/games").status_code == 405
    assert client.get("/games", headers={"Host": "other.example"}).status_code == 400


def test_committed_schema_matches_live_api(client):
    schema = Path(__file__).resolve().parents[1] / "openapi.json"
    assert client.get("/openapi.json").json() == json.loads(schema.read_text())
