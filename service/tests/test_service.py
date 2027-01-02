import csv
import json
import shutil
from compression import zstd
from copy import deepcopy
from datetime import datetime
from itertools import product
from pathlib import Path
from types import SimpleNamespace

import pytest
from auth_helpers import signed_in_client
from fastapi.testclient import TestClient

from scouter import places
from scouter.app import create_app
from scouter.catalog import SAMPLE, catalog
from scouter.feed import CastSample, RoundData, read_game, supplement_casts
from scouter.library import PickError, validate_replay
from scouter.models import Position, ReplayPlayer

GAME = "/games/practice.1.ascent"
ROUND = GAME + "/rounds/"


@pytest.fixture
def client(tmp_path):
    return signed_in_client(tmp_path / "no-local-data")


def test_game_list_uses_invented_sample_without_data(client):
    response = client.get("/games")
    assert response.status_code == 200
    assert response.json()["unreadable"] == []
    games = {game["id"]: game for game in response.json()["games"]}
    # The practice drill and the full match (tests/test_full_match.py).
    assert set(games) == {"practice.1.ascent", "showmatch.1.ascent"}
    assert {game["source"] for game in games.values()} == {"invented"}
    game = games["practice.1.ascent"]
    assert [game[k] for k in ("map", "event", "stage")] == ["Ascent", "Invented practice game", "Two-round drill"]
    assert game["started_at"] == "2026-01-01T12:00:00Z"
    assert game["score_scope"] == "all rounds in this game"
    assert [(t["name"], t["rounds_won"]) for t in game["teams"]] == [("Cloud9", 1), ("Team Liquid", 1)]


def test_game_rounds_link_results_sides_and_economy(client):
    detail = client.get(GAME).json()
    assert detail["game"] == client.get("/games").json()["games"][0]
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
    assert plant["actor_position"] == {"x": 24, "y": 45}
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
    client = signed_in_client()
    first = client.get(GAME).json()["rounds"][0]
    assert first["teams"][0]["credits"] is None and first["teams"][0]["missing"]["credits"]
    cast = client.get(ROUND + "1").json()["events"][0]
    assert cast["charges_left"] == 0
    assert cast["cast_position"] is None and cast["position_source"] is None
    assert set(cast["missing"]) == {"cast_position", "cast_direction", "position_source"}


@pytest.mark.parametrize(
    "state,expected",
    [
        ({"position": "unknown"}, None),
        ({"position": [24, 45]}, None),
        ({"position": {"x": "unknown", "y": 45}}, None),
        ({"position": {"x": 24, "y": "NaN"}}, None),
        ({"game": {"position": "unknown"}}, None),
        ({"position": "unknown", "game": {"position": {"x": 24, "y": 45}}}, {"x": 24, "y": 45}),
        ({"position": {"x": [24], "y": 45}, "game": {"position": {"x": 24, "y": 45}}}, {"x": 24, "y": 45}),
        ({"position": {"x": 24, "y": 45}, "game": {"position": {"x": 1, "y": 2}}}, {"x": 24, "y": 45}),
    ],
    ids=["text", "list", "text-x", "nan-y", "in-game", "readable-in-game", "list-x-readable-in-game", "both-readable"],
)
def test_a_cast_position_that_cannot_be_read_counts_as_missing(starter, monkeypatch, state, expected):
    root, events = starter
    (root / "val/casts.json").unlink()
    for envelope in events:
        (event,) = envelope["events"]
        if event["type"] == "player-used-ability":
            event["actor"]["state"] = state
    write_feed(root, events)
    monkeypatch.setenv("STL_DATA_DIR", str(root))
    response = signed_in_client().get(ROUND + "1")
    assert response.status_code == 200
    cast = response.json()["events"][0]
    assert (cast["cast_position"], cast["position_source"]) == (expected, "feed" if expected else None)


def test_a_cast_whose_own_id_cannot_be_read_has_no_record_in_the_ability_file(starter, monkeypatch):
    root, events = starter
    for envelope in events:
        (event,) = envelope["events"]
        if event["type"] == "player-used-ability":
            event["id"] = [event["id"]]
    write_feed(root, events)
    monkeypatch.setenv("STL_DATA_DIR", str(root))
    response = signed_in_client().get(ROUND + "1")
    assert response.status_code == 200
    cast = response.json()["events"][0]
    assert (cast["cast_position"], cast["position_source"]) == ({"x": 24, "y": 45}, "feed")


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
    del undo_cast["events"][0]["seriesState"]
    replay = events[:2] + abandoned + events[2 : cast + 1] + [undo_cast] + events[cast + 1 :]
    write_feed(root, events + replay)
    games_csv = root / "meta/games.csv"
    with games_csv.open() as stream:
        (game,) = csv.DictReader(stream)
    with games_csv.open("a") as stream:
        writer = csv.DictWriter(stream, fieldnames=game.keys())
        writer.writerow(dict(game, session=2))
        writer.writerow(dict(game, session=3, session_valid="false"))
    client = signed_in_client(root)
    assert len(client.get("/games").json()["games"]) == 2
    assert client.get(ROUND + "1").json()["events"][0]["kind"] == "cast"
    replayed = client.get("/games/practice.2.ascent/rounds/1").json()
    assert [e["kind"] for e in replayed["events"]] == ["spike", "spike"]
    assert [(p["player_id"], p["abilities"][0]["charges"]) for p in replayed["players"]] == [
        ("kite", 2),
        ("fern", 1),
        ("kite", 2),
        ("kite", 1),  # The undo reports this balance on its ability target.
    ]


def test_missing_feed_and_bad_routes(starter, client):
    root, _ = starter
    incomplete = signed_in_client(root)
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


def test_hosted_mode_uses_only_the_bundled_invented_game(starter, tmp_path, monkeypatch):
    root, _ = starter  # This alternate starter is also invented.
    added_games = root / "nested-library"
    monkeypatch.setenv("STL_DATA_DIR", str(root))
    monkeypatch.setenv("SCOUTER_LIBRARY_DIR", str(added_games))
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "scouter-api.example.com")
    client = TestClient(
        create_app(store_dir=tmp_path / "coach-work", hosted=True), base_url="https://scouter-api.example.com"
    )

    listing = client.get("/games")
    assert listing.status_code == 200
    assert listing.json()["unreadable"] == []
    games = listing.json()["games"]
    assert {(game["id"], game["source"]) for game in games} == {
        ("practice.1.ascent", "invented"),
        ("showmatch.1.ascent", "invented"),
    }
    assert client.get(GAME).status_code == 200
    assert client.get(ROUND + "1").status_code == 200
    assert client.get("/games", headers={"Host": "other.example"}).status_code == 400

    pick = {"path": str(root)}
    assert client.post("/library/check", json=pick).status_code == 404
    assert client.post("/library/imports", json=pick).status_code == 404
    assert client.get("/library/imports/invented-job").status_code == 404
    assert client.delete("/library" + GAME).status_code == 404
    library_paths = {path for path in client.get("/openapi.json").json()["paths"] if path.startswith("/library/")}
    assert library_paths == {"/library/games"}


def insert_round_updates(starter, before, updates, number=1):
    root, envelopes = starter
    index = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == before)
    envelopes[index:index] = updates
    write_feed(root, envelopes)
    response = signed_in_client(root).get(ROUND + str(number))
    assert response.status_code == 200
    return response.json()


def observation(at, kind, *, state=None, delta=None, actor=None, target=None):
    event = {"type": kind, "actor": actor or {}, "target": target or {}}
    for key, patch in (("seriesState", state), ("seriesStateDelta", delta)):
        if patch is not None:
            team = {"id": "blue", "players": [{"id": "kite", **patch}]}
            event[key] = {"games": [{"id": "ascent", "teams": [team]}]}
    return {"occurredAt": at, "events": [event]}


def test_replay_keeps_previous_event_time_when_no_player_state_changes():
    # Invented round with a repeated position and no other player updates. Two events share the last time,
    # as events reported together do, and only the second one moves the player.
    start = "2030-01-01T12:00:00Z"
    unchanged = "2030-01-01T12:00:10Z"
    moved = "2030-01-01T12:00:20Z"
    round_data = RoundData(1, started_at=start)
    for at, x in [(start, 10), (unchanged, 10), (moved, 10), (moved, 30)]:
        teams = [{"id": "north", "players": [{"id": "wren", "position": {"x": x, "y": 20}, "alive": True}]}]
        moment = datetime.fromisoformat(at)
        round_data.observe_event({"type": "player-updated-player"}, moment, teams, [], {}, recorded_at=moment)

    first, later = round_data.timeline("invented-test").model_dump(mode="json")["players"]
    assert (first["at"], first["previous_event_at"]) == (start, None)
    assert first["missing"]["previous_event_at"] == "No feed event was recorded earlier in this round."
    assert (later["at"], later["previous_event_at"]) == (moved, unchanged)


def test_replay_says_when_an_event_found_a_player_still_in_place():
    # Invented round. Wren stays at one place until 12:00:40, and the feed gives that place again in many reports.
    place = {"position": {"x": 10, "y": 20}}
    wren, ash = ({"type": "player", "id": player_id} for player_id in ("wren", "ash"))
    round_data = RoundData(1, started_at="2030-01-01T12:00:00Z")

    def observe(second, kind, *, actor=None, target=None, recorded=True, delta=False, reported=True, **state):
        teams = [{"id": "north", "players": [{"id": "wren", **place, **state}]}] if reported else []
        moment = datetime.fromisoformat(f"2030-01-01T12:00:{second:02}Z")
        event = {"type": kind, "actor": actor or {}, "target": target or {}}
        reports = ([], teams) if delta else (teams, [])
        round_data.observe_event(event, moment, *reports, {}, recorded_at=moment if recorded else None)

    observe(0, "game-started-round", alive=True)
    observe(5, "round-ended-freezetime", alive=True)  # The feed reports everyone as the barriers drop.
    observe(
        10, "player-damaged-player", actor=ash, target={"type": "player", "id": "oak"}
    )  # Not about Wren: carried on.
    observe(15, "player-damaged-player", actor=ash, target=wren)
    observe(20, "game-updated-players", delta=True)  # A list of changes that names her place.
    observe(25, "player-damaged-player", actor=wren, recorded=False)  # Replay had to give this one a time.
    observe(30, "player-damaged-player", actor=wren)
    observe(32, "player-damaged-player", actor=ash, target=wren, reported=False)
    observe(33, "player-damaged-player", actor=wren | {"state": {"game": place}}, reported=False)
    observe(35, "player-killed-player", actor=ash, target=wren)
    observe(40, "player-damaged-player", actor=wren, position={"x": 90, "y": 20}, alive=True)

    timeline = round_data.timeline("invented-test").model_dump(mode="json")
    assert {still["player_id"] for still in timeline["still"]} == {"wren"}
    assert [(still["at"][-3:-1], still["there"]) for still in timeline["still"]] == [
        ("05", True),
        ("15", True),
        ("20", True),
        ("30", True),
        ("32", None),  # About her, but without her place: not known, which isn't the same as gone.
        ("33", True),  # Only the event's own record of her gives it.
    ]
    unknown = next(still for still in timeline["still"] if still["there"] is None)
    assert unknown["missing"] == {"there": "This event did not record where the player was."}
    # The samples still hold only what changed.
    assert [sample["at"][-3:-1] for sample in timeline["players"]] == ["00", "35", "40"]


def test_replay_groups_equivalent_event_timestamps():
    # Invented round with an ability update and a move recorded at the same instant.
    start = "2030-01-01T12:00:00Z"
    unchanged = "2030-01-01T12:00:10Z"
    ability = "2030-01-01T12:00:20Z"
    moved = "2030-01-01T12:00:20.000000Z"
    round_data = RoundData(1, started_at=start)
    for at, x, charges in [(start, 10, 2), (unchanged, 10, 2), (ability, 10, 1), (moved, 30, 1)]:
        player = {"id": "wren", "position": {"x": x, "y": 20}, "abilities": [{"id": "dash", "charges": charges}]}
        moment = datetime.fromisoformat(at)
        round_data.observe_event(
            {"type": "player-updated-player"},
            moment,
            [{"id": "north", "players": [player]}],
            [],
            {},
            recorded_at=moment,
        )

    samples = round_data.timeline("invented-test").model_dump(mode="json")["players"]
    assert [(sample["at"], sample["previous_event_at"]) for sample in samples[1:]] == [
        (ability, unchanged),
        (ability, unchanged),
    ]


def test_cancelled_round_attempt_restores_the_clock_before_its_start(starter):
    root, envelopes = starter
    start = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-started-round")
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    # A pre-round observation sets a floor of :05. The cancelled attempt advances to :20.
    floor = "2026-01-01T12:00:05Z"
    before = observation(floor, "player-updated-player", state={"alive": True})
    abandoned = deepcopy(envelopes[start])
    abandoned["occurredAt"] = "2026-01-01T12:00:10Z"
    reversal = deepcopy(abandoned)
    reversal["events"][0]["type"] = "game-!started-round"
    reversal["occurredAt"] = "2026-01-01T12:00:21Z"
    # The replacement starts behind the surviving floor and finishes ahead of it.
    envelopes[start]["occurredAt"] = "2026-01-01T12:00:04Z"
    envelopes[end]["occurredAt"] = "2026-01-01T12:00:15Z"
    update = observation("2026-01-01T12:00:20Z", "player-updated-player", state={"alive": False})
    write_feed(root, envelopes[:start] + [before, abandoned, update, reversal, envelopes[start]] + envelopes[end:])
    response = signed_in_client(root).get(GAME)
    assert response.status_code == 200
    first = response.json()["rounds"][0]
    assert (first["started_at"], first["ended_at"]) == (floor, envelopes[end]["occurredAt"])


def assert_timing_scope(client, *, excluded):
    for module in ("duels", "utility", "heatmap"):
        response = client.get(GAME + "/stats/" + module)
        assert response.status_code == 200
        stats = response.json()
        reasons = [(r["round_number"], r["reason"]) for r in stats["excluded_rounds"]]
        assert reasons == ([(1, "times_unusable")] if excluded else []), module
        assert stats["counted_over"]["games"][0]["round_numbers"] == ([2] if excluded else [1, 2]), module


ORB = "player-completed-captureUltimateOrb"


@pytest.mark.parametrize(
    "late,excluded",
    [
        ([(ORB, "2026-01-01T12:00:13.5Z")], False),
        ([(ORB, "2026-01-01T12:00:09Z")], False),
        ([(ORB, "2026-01-01T12:00:12Z"), (ORB, "2026-01-01T12:00:13Z")], False),
        ([(ORB, "2026-01-01T12:00:08.999Z")], True),
        ([(ORB, "unreadable")], True),
        ([("player-updated-player", "2026-01-01T12:00:13.5Z")], True),
        ([(ORB, "2026-01-01T12:00:13Z"), ("player-updated-player", "2026-01-01T12:00:13.5Z")], True),
    ],
    ids=["late-orb", "five-seconds", "two-orbs", "too-late", "no-time", "another-event", "orb-and-another-event"],
)
def test_an_orb_written_a_moment_late_keeps_its_round(starter, late, excluded):
    root, envelopes = starter
    cast = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-used-ability")
    assert envelopes[cast]["occurredAt"] == "2026-01-01T12:00:14Z"
    actor, state = {"type": "player", "id": "kite"}, {"position": {"x": 61, "y": 62}}
    orbs = [observation(at, kind, actor=actor, state=state) for kind, at in late]
    replay = insert_round_updates(starter, "player-completed-plantBomb", orbs)
    client = signed_in_client(root)
    assert_timing_scope(client, excluded=excluded)
    # With usable times, Replay tells the time left.
    stretches = client.get(GAME).json()["rounds"][0]["clock"]["stretches"]
    told = [] if excluded else ["buy_phase", "round", "spike", "spike_detonated"]
    assert [stretch["shows"] for stretch in stretches if stretch["unknown"] is None] == told
    # Replay places it right after the event it was written behind, and says its time is not exact.
    moved = next(p for p in replay["players"] if p["position"] == {"x": 61, "y": 62})
    assert moved["at"] == moved["previous_event_at"] == "2026-01-01T12:00:14Z"


def test_stats_exclude_cast_moved_to_plant_time(starter):
    root, envelopes = starter
    cast = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-used-ability")
    plant = envelopes[cast + 1]
    assert plant["events"][0]["type"] == "player-completed-plantBomb"
    # The round starts at :05. The plant at 0:20 arrives before the cast stamped 0:12.
    plant["occurredAt"] = "2026-01-01T12:00:25Z"
    envelopes[cast]["occurredAt"] = "2026-01-01T12:00:17Z"
    envelopes[cast : cast + 2] = [plant, envelopes[cast]]
    write_feed(root, envelopes)
    client = signed_in_client(root)
    planted, cast_event, _ = client.get(ROUND + "1").json()["events"]
    assert planted["action"] == "player-completed-plantBomb" and cast_event["kind"] == "cast"
    assert cast_event["at"] == planted["at"] == plant["occurredAt"]
    assert cast_event["time_recorded"] is True
    assert {b["round_number"] for b in client.get(GAME + "/stats/economy").json()["buys"]} == {1, 2}
    assert_timing_scope(client, excluded=True)


@pytest.mark.parametrize("kind", ["game-started-round", "round-ended-freezetime"])
def test_stats_exclude_a_moved_round_boundary(starter, kind):
    root, envelopes = starter
    next(env for env in envelopes if env["events"][0]["type"] == kind)["occurredAt"] = "2026-01-01T12:00:00Z"
    write_feed(root, envelopes)
    assert_timing_scope(signed_in_client(root), excluded=True)


@pytest.mark.parametrize(
    "kill_second,undo_end,placed_second",
    [(31, True, 31), (35, True, 32), (None, True, 30), (31, False, None)],
    ids=["reopened", "moved", "borrowed", "end-stands"],
)
def test_kill_between_round_end_and_next_start(starter, kill_second, undo_end, placed_second):
    root, envelopes = starter

    def at(seconds):
        return f"2026-01-01T12:00:{seconds + 5:02}Z"

    freeze = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "round-ended-freezetime")
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    boundary = {key: envelopes[end]["events"][0][key] for key in ("actor", "target")}
    closed = observation(at(30), "game-ended-round", **boundary, state={"alive": True})
    kill = observation(
        at(kill_second) if kill_second is not None else "",
        "player-killed-player",
        actor={"type": "player", "id": "fern"},
        target={"type": "player", "id": "kite"},
    )
    gap = [closed, kill]
    if undo_end:
        gap.extend(
            [observation(at(32), "game-!ended-round", **boundary), observation(at(40), "game-ended-round", **boundary)]
        )
    envelopes[freeze + 1 : end + 1] = gap
    write_feed(root, envelopes)
    client = signed_in_client(root)
    replay = client.get(ROUND + "1").json()
    kills = [e for e in replay["events"] if e["kind"] == "kill"]
    assert [e["at"] for e in kills] == ([at(placed_second)] if undo_end else [])
    kite = [p for p in replay["players"] if p["player_id"] == "kite"]
    assert kite[-1]["alive"] is (not undo_end)
    if undo_end:
        assert kills[0]["time_recorded"] is (kill_second is not None)
        assert kite[-1]["at"] == at(placed_second)
    assert all(e["at"] != at(31) for e in client.get(ROUND + "2").json()["events"])
    assert_timing_scope(client, excluded=undo_end and kill_second != placed_second)


def test_a_map_start_after_a_round_end_keeps_later_events_out_of_that_round(starter):
    root, envelopes = starter

    def at(seconds):
        return f"2026-01-01T12:00:{seconds + 5:02}Z"

    freeze = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "round-ended-freezetime")
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    boundary = {key: envelopes[end]["events"][0][key] for key in ("actor", "target")}
    envelopes[freeze + 1 : end + 1] = [
        observation(at(30), "game-ended-round", **boundary, state={"alive": True}),
        observation(at(30), "series-started-game", target={"type": "game", "id": "ascent", "state": {}}),
        observation(
            at(31),
            "player-killed-player",
            actor={"type": "player", "id": "fern"},
            target={"type": "player", "id": "kite"},
        ),
        observation(at(32), "game-!ended-round", **boundary),
        observation(at(40), "game-ended-round", **boundary),
    ]
    write_feed(root, envelopes)
    replay = signed_in_client(root).get(ROUND + "1").json()
    assert [e for e in replay["events"] if e["kind"] == "kill"] == []
    assert [p for p in replay["players"] if p["player_id"] == "kite"][-1]["alive"] is True


@pytest.mark.parametrize(
    "undo_seconds, next_end, placed_end, placed_undo, excluded",
    [(15, 25, 15, 15, True), (31, 40, 30, 31, False)],
    ids=["pulled-end", "all-in-order"],
)
def test_undone_end_and_undo_keep_their_own_changes_in_order(
    starter, undo_seconds, next_end, placed_end, placed_undo, excluded
):
    root, envelopes = starter

    def at(seconds):
        return f"2026-01-01T12:00:{seconds + 5:02}Z"

    freeze = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "round-ended-freezetime")
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    envelopes[freeze]["occurredAt"] = at(10)
    boundary = {key: envelopes[end]["events"][0][key] for key in ("actor", "target")}
    original = observation(at(30), "game-ended-round", **boundary, state={"position": {"x": 51, "y": 52}})
    undo = observation(
        at(undo_seconds), "game-!ended-round", **boundary, delta={"abilities": [{"id": "cloudburst", "charges": -1}]}
    )
    envelopes[end]["occurredAt"] = at(next_end)
    # The same instant written differently is still in order.
    same_time = observation(at(10).replace("Z", ".000+00:00"), "player-updated-player")
    envelopes[freeze + 1 : end] = [same_time, original, undo]
    write_feed(root, envelopes)
    client = signed_in_client(root)
    assert client.get(GAME).json()["rounds"][0]["ended_at"] == at(next_end)
    kite = [p for p in client.get(ROUND + "1").json()["players"] if p["player_id"] == "kite"]
    moved = [p for p in kite if p["position"] == {"x": 51, "y": 52}]
    assert [(p["at"], p["abilities"][0]["charges"]) for p in moved] == [(at(placed_end), 2), (at(placed_undo), 1)]
    assert_timing_scope(client, excluded=excluded)


@pytest.mark.parametrize("next_readable", ["2026-01-01T12:01:12Z", None], ids=["later-event", "end-of-feed"])
def test_undo_looks_past_unreadable_updates_without_losing_them(starter, next_readable):
    root, envelopes = starter
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    original = envelopes[end]
    original["occurredAt"] = "2026-01-01T12:01:30Z"
    boundary = {key: original["events"][0][key] for key in ("actor", "target")}
    undo_at = "2026-01-01T12:01:16Z"
    undo = observation(undo_at, "game-!ended-round", **boundary, state={"position": {"x": 30, "y": 40}})
    untimed = observation("", "player-updated-player", state={"position": {"x": 31, "y": 40}})
    tail = [undo, untimed]
    if next_readable:
        tail.append(observation(next_readable, "player-updated-player", state={"position": {"x": 32, "y": 40}}))
    write_feed(root, envelopes[: end + 1] + tail)
    replay = signed_in_client(root).get(ROUND + "1").json()
    moves = [(s["at"], s["position"]["x"]) for s in replay["players"] if s["player_id"] == "kite" and s["position"]]
    expected = [(next_readable or undo_at, 30), (next_readable or undo_at, 31)]
    if next_readable:
        expected.append((next_readable, 32))
    assert moves[-len(expected) :] == expected


@pytest.mark.parametrize("corrected, expected", [("01:20", "01:20"), ("00:55", "01:00")])
def test_undone_end_restores_the_preceding_clock(starter, corrected, expected):
    root, envelopes = starter
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    original = deepcopy(envelopes[end])
    original["occurredAt"] = "2026-01-01T12:01:30Z"

    def place(env, x):
        env["events"][0]["seriesState"]["games"][0]["teams"] = [
            {"id": "blue", "players": [{"id": "kite", "position": {"x": x, "y": 50}}]}
        ]

    place(original, 31)
    undo = deepcopy(original)
    place(undo, 32)
    undo["occurredAt"] = "2026-01-01T12:01:31Z"
    undo["events"][0]["type"] = "game-!ended-round"
    envelopes[end]["occurredAt"] = f"2026-01-01T12:{corrected}Z"
    envelopes[end:end] = [original, undo]
    write_feed(root, envelopes)
    client = signed_in_client(root)
    first = client.get(GAME).json()["rounds"][0]
    assert first["ended_at"] == f"2026-01-01T12:{expected}Z"
    samples = client.get(ROUND + "1").json()["players"]
    assert all(s["at"] <= first["ended_at"] for s in samples)
    moves = [s for s in samples if s["position"] and s["position"]["x"] in (31, 32)]
    assert all(s["previous_event_at"] == s["at"] for s in moves)
    assert all(s["previous_event_at"] is None or s["previous_event_at"] < s["at"] for s in samples if s not in moves)
    assert [(s["position"]["x"], s["at"]) for s in moves] == [
        (31, first["ended_at"]),
        (32, first["ended_at"]),
    ]


@pytest.mark.parametrize(
    "kind, named",
    [
        *product(["game-!ended-round", "game-!started-round"], ["round-1", "no-round", "unreadable-id"]),
        ("game-ended-round", "round-1"),
    ],
)
def test_an_undo_or_end_for_a_round_before_the_latest_changes_nothing(starter, kind, named):
    root, envelopes = starter

    def readings():
        write_feed(root, envelopes)
        entry = catalog(root).entries["practice.1.ascent"]
        detail, rounds = read_game(entry)
        timelines = {number: round_.timeline(entry.game.id) for number, round_ in rounds.items()}
        return entry, detail, timelines, {number: round_.times_unusable for number, round_ in rounds.items()}

    _, *without_it = readings()
    end = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "game-ended-round")
    # Round 1's start or end, that of a round that never started, or that of a round whose number can't be read, is
    # undone after round 2 has started, or round 1's end comes again. It is stamped after round 2's next event, so
    # moving the clock would move that event too.
    target = {
        "round-1": end["target"],
        "no-round": {"type": "round", "id": "drill-9", "state": {"sequenceNumber": 9}},
        "unreadable-id": {"type": "round", "id": 7},
    }[named]
    late = {
        "occurredAt": "2026-01-01T12:01:40Z",
        "events": [{"type": kind, "actor": end["actor"], "target": target}],
    }
    second_start = next(
        index
        for index, env in enumerate(envelopes)
        if env["events"][0]["type"] == "game-started-round" and env["events"][0]["target"]["id"] == "drill-2"
    )
    envelopes.insert(second_start + 1, late)
    entry, *with_it = readings()

    # Both rounds keep their events, times, starts and ends, and round 2 still counts.
    assert with_it == without_it
    # Adding the game still needs a readable number on every round boundary, and one end for each start.
    refused = {"unreadable-id": "valid round number", "round-1": "ends the same round more than once"}
    if named == "unreadable-id" or kind == "game-ended-round":
        with pytest.raises(PickError, match=refused[named]):
            validate_replay(entry)
    else:
        validate_replay(entry)


@pytest.mark.parametrize("kind", ["game-!ended-round", "game-!started-round"])
@pytest.mark.parametrize("results", ["never", "with-the-undo", "with-the-next-end"])
def test_an_undone_round_has_no_result_until_the_feed_reports_one(starter, kind, results):
    root, envelopes = starter
    write_feed(root, envelopes)
    before = signed_in_client(root).get(GAME).json()["rounds"]
    undo = deepcopy(envelopes[-1])
    undo["occurredAt"] = "2026-01-01T12:01:47Z"
    (event,) = undo["events"]
    assert event["type"] == "game-ended-round" and event["includesFullState"]
    event["type"] = kind
    if results != "with-the-undo":
        del event["includesFullState"], event["seriesState"]
    next_end = [{**envelopes[-1], "occurredAt": "2026-01-01T12:01:50Z"}] if results == "with-the-next-end" else []
    write_feed(root, [*envelopes, undo, *next_end])
    first, *rest = signed_in_client(root).get(GAME).json()["rounds"]

    assert first == before[0]
    if results != "never":
        assert rest[0]["winner_team_id"] == before[1]["winner_team_id"] == "red"
    elif kind == "game-!started-round":
        assert rest == []
    else:
        (second,) = rest
        assert second["winner_team_id"] is second["end_reason"] is second["ended_at"] is second["score_after"] is None
        assert [team["side"] for team in second["teams"]] == [team["side"] for team in before[1]["teams"]]


@pytest.mark.parametrize(
    "target", [{"type": "round", "id": "drill-9"}, {"type": "round", "id": 7}], ids=["no-round", "unreadable-id"]
)
def test_an_end_that_names_no_started_round_ends_the_round_in_progress(starter, target):
    root, envelopes = starter

    def ends():
        write_feed(root, envelopes)
        _, rounds = read_game(catalog(root).entries["practice.1.ascent"])
        return {number: round_.ended_at for number, round_ in rounds.items()}

    named = ends()
    first_end = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "game-ended-round")
    first_end["target"] = target
    assert ends() == named and named[1] is not None


@pytest.mark.parametrize(
    "state",
    [{"sequenceNumber": "2"}, {"sequenceNumber": 2.0}, {"sequenceNumber": True}, {"sequenceNumber": 0}, {}, "2"],
    ids=["text", "decimal", "true", "zero", "missing", "unreadable-state"],
)
def test_a_round_whose_sequence_number_cannot_be_read_takes_the_one_in_its_id(starter, state):
    root, envelopes = starter

    def readings():
        write_feed(root, envelopes)
        entry = catalog(root).entries["practice.1.ascent"]
        validate_replay(entry)
        detail, rounds = read_game(entry)
        return detail, {number: round_.timeline(entry.game.id) for number, round_ in rounds.items()}

    numbered = readings()
    for event in (event for envelope in envelopes for event in envelope["events"]):
        target = event.get("target") or {}
        if target.get("id") == "drill-2":
            target["state"] = state
        for game in event.get("seriesState", {}).get("games", []):
            for result in game.get("segments", [])[1:]:
                assert result.pop("sequenceNumber") == 2
                # A result gives its number itself, not in a state.
                result |= {"id": "drill-2", **(state if isinstance(state, dict) else {})}
    assert readings() == numbered


@pytest.mark.parametrize(
    "named", [{}, {"id": "drill"}, {"id": "drill-0"}, {"id": 2}], ids=["no-id", "no-digits", "zero", "not-text"]
)
def test_a_result_whose_round_number_cannot_be_read_counts_for_no_round(starter, named):
    root, envelopes = starter
    _, second = envelopes[-1]["events"][0]["seriesState"]["games"][0]["segments"]
    second |= {"sequenceNumber": "2", **named}
    write_feed(root, envelopes)
    entry = catalog(root).entries["practice.1.ascent"]
    detail, _ = read_game(entry)
    assert [(round_.number, round_.winner_team_id) for round_ in detail.rounds] == [(1, "blue"), (2, None)]
    with pytest.raises(PickError, match="valid round number"):
        validate_replay(entry)


def test_an_undo_naming_another_map_changes_nothing_here(starter):
    root, envelopes = starter

    def readings(records):
        write_feed(root, records)
        entry = catalog(root).entries["practice.1.ascent"]
        detail, rounds = read_game(entry)
        timelines = {number: round_.timeline(entry.game.id) for number, round_ in rounds.items()}
        return detail, timelines, {number: round_.times_unusable for number, round_ in rounds.items()}

    first_end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    end = envelopes[first_end]["events"][0]
    # Right after round 1 ends here, the feed undoes the end of round 1 on another map, with no report of either map.
    undo = {
        "occurredAt": "2026-01-01T12:01:02Z",
        "events": [{"type": "game-!ended-round", "actor": {"type": "game", "id": "bind"}, "target": end["target"]}],
    }
    with_undo = readings([*envelopes[: first_end + 1], undo, *envelopes[first_end + 1 :]])
    assert with_undo == readings(envelopes)


@pytest.mark.parametrize(
    "kind, named",
    [
        *product(["game-!ended-round", "game-!started-round"], ["round-1", "no-round"]),
        ("game-ended-round", "round-1"),
    ],
)
def test_an_ignored_undo_or_end_does_not_bound_the_undo_before_it(starter, kind, named):
    root, envelopes = starter

    def readings(*extra):
        write_feed(root, [*envelopes, *extra])
        entry = catalog(root).entries["practice.1.ascent"]
        detail, rounds = read_game(entry)
        timelines = {number: round_.timeline(entry.game.id) for number, round_ in rounds.items()}
        return detail, timelines, {number: round_.times_unusable for number, round_ in rounds.items()}

    first, second = (env["events"][0] for env in envelopes if env["events"][0]["type"] == "game-ended-round")
    reopen = {
        "occurredAt": "2026-01-01T12:01:50Z",
        "events": [{"type": "game-!ended-round", "actor": second["actor"], "target": second["target"]}],
    }
    # Then an undo for round 1, or for a round that never started, or round 1's end again, stamped before round 2's
    # undo. It changes nothing, so it can't limit where round 2's undo goes either.
    target = (
        first["target"] if named == "round-1" else {"type": "round", "id": "drill-9", "state": {"sequenceNumber": 9}}
    )
    ignored = {
        "occurredAt": "2026-01-01T12:01:47Z",
        "events": [{"type": kind, "actor": first["actor"], "target": target}],
    }

    assert readings(reopen, ignored) == readings(reopen)

    # A start the look-ahead passes makes its round the latest, so a later undo for round 2 changes nothing too.
    start = {
        "occurredAt": "unreadable",
        "events": [
            {
                "type": "game-started-round",
                "actor": second["actor"],
                "target": {"type": "round", "id": "drill-3", "state": {"sequenceNumber": 3}},
            }
        ],
    }
    late = {**reopen, "occurredAt": "2026-01-01T12:01:47Z"}
    assert readings(reopen, start, late) == readings(reopen, start)


@pytest.mark.parametrize("kind", ["player-killed-player", "player-updated-player"])
def test_stats_exclude_round_with_borrowed_time_while_replay_and_economy_keep_it(starter, kind):
    root, _ = starter
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "",
                kind,
                actor={"id": "fern", "type": "player"},
                target={"id": "kite", "type": "player"},
                state={"position": {"x": 36, "y": 18}},
            )
        ],
    )
    if kind == "player-killed-player":
        assert any(e["kind"] == "kill" and not e["time_recorded"] for e in replay["events"])
    assert any(p["position"] == {"x": 36, "y": 18} for p in replay["players"])
    client = signed_in_client(root)
    assert {b["round_number"] for b in client.get(GAME + "/stats/economy").json()["buys"]} == {1, 2}
    assert_timing_scope(client, excluded=True)


def test_stats_exclude_a_round_whose_events_came_before_any_readable_time(starter):
    # Invented feed whose first events, up to round 1's start, have no readable time.
    root, envelopes = starter
    start = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-started-round")
    for envelope in envelopes[: start + 1]:
        envelope["occurredAt"] = ""
    write_feed(root, envelopes)
    client = signed_in_client(root)
    assert_timing_scope(client, excluded=True)


def test_unreadable_player_reports_outside_a_round_do_not_stop_the_replay(starter):
    # Invented update after the last round end, whose actor and team entries can't be read.
    root, envelopes = starter
    late = deepcopy(envelopes[-1])
    late["occurredAt"] = "2026-01-01T12:01:50Z"
    event = late["events"][0]
    event.update(type="player-updated-player", actor=[], target={"type": "player", "state": "unreadable"})
    event["seriesState"]["games"][0]["teams"] = [
        "unreadable",
        {"id": "blue", "players": "unreadable"},
        {"players": [7]},
    ]
    envelopes.append(late)
    write_feed(root, envelopes)
    client = signed_in_client(root)
    assert client.get(GAME).status_code == 200
    replay = client.get(ROUND + "1")
    assert replay.status_code == 200
    assert {player["player_id"] for player in replay.json()["roster"]} >= {"kite", "fern"}


def late_move_samples(starter):
    # Invented round. Kite stays at spawn at 0:10 and 0:20, then a move stamped 0:18 arrives.
    root, envelopes = starter
    start = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-started-round")
    end = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "game-ended-round")
    standing = {"position": {"x": 20, "y": 40}}
    envelopes[start + 1 : end] = [
        observation("2026-01-01T12:00:15Z", "player-updated-player", state=standing),
        observation("2026-01-01T12:00:25Z", "player-updated-player", state=standing),
        observation("2026-01-01T12:00:23Z", "player-updated-player", state={"position": {"x": 50, "y": 40}}),
        observation("2026-01-01T12:00:25Z", "player-updated-player", state={"abilities": []}),
    ]
    write_feed(root, envelopes)
    samples = signed_in_client(root).get(ROUND + "1").json()["players"]
    return [
        {key: p[key] for key in ("at", "previous_event_at", "position")} for p in samples if p["player_id"] == "kite"
    ]


def test_late_move_and_following_sample_jump_at_the_reported_position(starter):
    samples = late_move_samples(starter)
    start, moved, ability_update = samples
    assert start["position"] == {"x": 20, "y": 40}
    for sample in (moved, ability_update):
        assert sample["at"] == sample["previous_event_at"] == "2026-01-01T12:00:25Z"
        assert sample["position"] == {"x": 50, "y": 40}
    # The frame regression reads the same service output without needing Python to run Web CI.
    fixture = Path(__file__).resolve().parents[2] / "web/src/map/fixtures/invented-late-move.json"
    assert samples == json.loads(fixture.read_text())


def test_replay_keeps_out_of_order_times_in_feed_order(starter):
    # Invented round with a late stationary observation before the player moves.
    root, envelopes = starter
    start = next(i for i, item in enumerate(envelopes) if item["events"][0]["type"] == "game-started-round")
    end = next(i for i, item in enumerate(envelopes) if item["events"][0]["type"] == "game-ended-round")
    unchanged = "2026-01-01T12:00:15Z"
    moved = "2026-01-01T12:00:25Z"
    updates = []
    for at, x, charges in [(unchanged, 20, 1), ("2026-01-01T13:00:13+01:00", 20, 0), (moved, 30, 0)]:
        state = {"position": {"x": x, "y": 40}, "abilities": [{"id": "cloudburst", "charges": charges}]}
        updates.append(observation(at, "player-updated-player", state=state))
    envelopes[start + 1 : end] = updates
    write_feed(root, envelopes)

    response = signed_in_client(root).get(ROUND + "1")
    assert response.status_code == 200
    samples = [sample for sample in response.json()["players"] if sample["player_id"] == "kite"]
    assert samples[3]["previous_event_at"] == unchanged
    assert [sample["at"] for sample in samples[:4]] == [envelopes[start]["occurredAt"], unchanged, unchanged, moved]


def test_replay_ignores_unreadable_previous_event_time(starter):
    # Invented round with an unreadable timestamp on an event that changes nothing.
    readable = "2026-01-01T12:00:15Z"
    moved = "2026-01-01T12:00:17Z"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(readable, "player-updated-player"),
            observation("", "player-updated-player"),
            observation(moved, "player-updated-player", state={"position": {"x": 30, "y": 40}}),
        ],
    )
    sample = next(sample for sample in replay["players"] if sample["player_id"] == "kite" and sample["at"] == moved)
    assert sample["previous_event_at"] == readable


@pytest.mark.parametrize("at", ["unreadable", "2026-01-01"], ids=["unreadable", "date-only"])
def test_unreadable_boundaries_do_not_borrow_the_previous_time(starter, at):
    root, envelopes = starter
    for kind in ("game-started-round", "round-ended-freezetime", "game-ended-round"):
        next(env for env in envelopes if env["events"][0]["type"] == kind)["occurredAt"] = at
    write_feed(root, envelopes)
    _, rounds = read_game(catalog(root).entries["practice.1.ascent"])
    first = rounds[1]
    assert (first.started_at, first.barriers_dropped_at, first.ended_at) == (None, None, None)


def test_undoing_a_cast_from_before_the_first_readable_time_gives_its_charge_back(starter):
    _, envelopes = starter
    for env in envelopes:
        env["occurredAt"] = ""
        event = env["events"][0]
        if event["type"] == "player-used-ability":
            break
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "2026-01-01T12:00:15Z",
                "player-updated-player",
                state={"abilities": [{"id": "cloudburst", "charges": 2}]},
            ),
            observation(
                "2026-01-01T12:00:16Z",
                "player-!used-ability",
                actor=event["actor"],
                target=event["target"],
                delta={"abilities": [{"id": "cloudburst", "charges": 1}]},
            ),
        ],
    )
    kite = [p for p in replay["players"] if p["player_id"] == "kite"]
    assert [(p["at"], p["abilities"][0]["charges"]) for p in kite] == [
        ("2026-01-01T12:00:15Z", 2),
        ("2026-01-01T12:00:16Z", 3),
    ]


def kite_charges(*charges):
    return [{"id": "blue", "players": [{"id": "kite", "abilities": [{"id": "C", "charges": n} for n in charges]}]}]


@pytest.mark.parametrize(
    "ability_report,player_report,player_change,full,expected",
    [
        ({"state": {"charges": 2}}, [], [], False, 2),
        ({"state": {"charges": 2}}, [], [], True, 2),
        ({"state": {"charges": 3}}, [], kite_charges(1), False, 2),
        ({"stateDelta": {"charges": 1}}, [], [], False, 2),
        ({"state": {"charges": None}, "stateDelta": {"charges": 1}}, [], [], False, 2),
        ({"state": {"charges": 2}, "stateDelta": {"charges": 1}}, kite_charges(3), [], False, 3),
    ],
    ids=[
        "count-on-ability",
        "full-report",
        "player-change-wins",
        "refund-only",
        "refund-without-count",
        "player-count-wins",
    ],
)
def test_timed_cast_undo_reads_the_target_without_counting_a_refund_twice(
    ability_report, player_report, player_change, full, expected
):
    record = RoundData(1)
    actor = {"type": "player", "id": "kite", "state": {"teamId": "blue"}}
    target = {"type": "ability", "id": "C"}
    cast = {
        "id": "invented-cast",
        "type": "player-used-ability",
        "actor": actor,
        "target": {**target, "state": {"charges": 1}},
    }
    undo = {
        "type": "player-!used-ability",
        "actor": actor,
        "target": {**target, **ability_report},
        "includesFullState": full,
    }
    caster = [{"id": "blue", "players": [{"id": "kite", "name": "Kite"}]}]
    for second, (event, teams, delta) in enumerate([(cast, caster, []), (undo, player_report, player_change)]):
        at = datetime.fromisoformat(f"2030-01-01T12:00:0{second}Z")
        record.observe_event(event, at, teams, delta, {}, recorded_at=at)
    last = record.timeline("invented-test").players[-1]
    assert last.abilities[0].charges == expected
    assert last.name == "Kite"


@pytest.mark.parametrize("spend", [None, -1], ids=["no-change", "change"])
@pytest.mark.parametrize(
    "report,charges_left,expected",
    [
        ([{}], 1, {"C": 1}),
        ([], 1, {"C": 1, "Q": 1}),
        ([{"abilities": [{"id": "C"}, {"id": "Q", "charges": 1}]}], 1, {"C": 1, "Q": 1}),
        ([{"abilities": [{"id": "C", "charges": 0}, {"id": "Q", "charges": 1}]}], 1, {"C": 0, "Q": 1}),
        ([{"abilities": [{"id": "Q", "charges": 1}]}], None, {"Q": 1}),
    ],
    ids=["no-inventory", "caster-not-reported", "no-count-in-inventory", "player-count-wins", "no-count-at-all"],
)
def test_a_full_report_takes_the_casts_count_where_the_player_gives_none(report, charges_left, expected, spend):
    # Invented: Kite has two charges of C and one of Q, then casts C in an event marked as a full report. A full report
    # is read without its changes, so one listed there doesn't stand in for the cast's count.
    record = RoundData(1)
    known = [{"id": "C", "charges": 2}, {"id": "Q", "charges": 1}]
    cast = {
        "id": "invented-cast",
        "type": "player-used-ability",
        "actor": {"type": "player", "id": "kite", "state": {"teamId": "blue"}},
        "target": {"type": "ability", "id": "C", "state": {"charges": charges_left}},
        "includesFullState": True,
    }
    changes = [{"abilities": [{"id": "C", "charges": spend}]}] if spend else []
    for second, (event, *reports) in enumerate(
        [({"type": "player-updated-player"}, [{"abilities": known}], []), (cast, report, changes)]
    ):
        at = datetime.fromisoformat(f"2030-01-01T12:00:0{second}Z")
        teams, delta_teams = (
            [{"id": "blue", "players": [{"id": "kite", **player} for player in players]}] for players in reports
        )
        record.observe_event(event, at, teams, delta_teams, {}, recorded_at=at)
    last = record.timeline("invented-test").players[-1]
    assert {ability.id: ability.charges for ability in last.abilities} == expected


@pytest.mark.parametrize(
    "actor_id,ability",
    [
        ("kite", {"id": "C", "state": [2]}),
        (None, {"id": "C", "state": {"charges": 2}}),
        ("kite", {"id": 7, "state": {"charges": 2}}),
    ],
    ids=["list-state", "no-caster", "number-ability"],
)
def test_a_cast_undo_whose_reading_cannot_be_read_gives_no_reading(actor_id, ability):
    def replay(undo_target):
        record = RoundData(1)
        actor = {"type": "player", "id": "kite", "state": {"teamId": "blue"}}
        cast = {
            "id": "invented-cast",
            "type": "player-used-ability",
            "actor": actor,
            "target": {"type": "ability", "id": "C", "state": {"charges": 1}},
        }
        undo = {"type": "player-!used-ability", "actor": {**actor, "id": actor_id}, "target": undo_target}
        caster = [{"id": "blue", "players": [{"id": "kite", "name": "Kite"}]}]
        for second, (event, teams) in enumerate([(cast, caster), (undo, [])]):
            at = datetime.fromisoformat(f"2030-01-01T12:00:0{second}Z")
            record.observe_event(event, at, teams, [], {}, recorded_at=at)
        return record.timeline("invented-test").players

    # The same undo without its reading.
    assert replay({"type": "ability", **ability}) == replay({"type": "ability", "id": ability["id"]})


@pytest.mark.parametrize("team_id", [7, "   ", ["blue"]], ids=["number", "blank", "list"])
@pytest.mark.parametrize("kind", ["player-used-ability", "player-!used-ability"], ids=["cast", "undo"])
def test_a_casters_unreadable_state_team_keeps_their_known_team(kind, team_id):
    # Invented: Kite casts on Blue, then a second cast or an undo gives a team ID that isn't nonblank text.
    record = RoundData(1)
    known = {"type": "player", "id": "kite", "state": {"teamId": "blue"}}
    cast = {
        "id": "invented-cast",
        "type": "player-used-ability",
        "actor": known,
        "target": {"type": "ability", "id": "C", "state": {"charges": 1}},
    }
    odd = {
        "id": "invented-odd-team",
        "type": kind,
        "actor": {**known, "state": {"teamId": team_id}},
        "target": {"type": "ability", "id": "C", "state": {"charges": 2}},
    }
    caster = [{"id": "blue", "players": [{"id": "kite", "name": "Kite"}]}]
    for second, (event, teams) in enumerate([(cast, caster), (odd, [])]):
        at = datetime.fromisoformat(f"2030-01-01T12:00:0{second}Z")
        record.observe_event(event, at, teams, [], {}, recorded_at=at)
    players = record.timeline("invented-test").players
    assert [player.team_id for player in players] == ["blue"] * len(players)
    assert players[-1].abilities[0].charges == 2


READING = "charge reading under test"
KITE = {"type": "player", "id": "kite", "state": {"teamId": "blue"}}
UPDATE = {"type": "player-updated-player"}


def ability_event(kind, **readings):
    target = {"type": "ability", "id": "C", **{part: {"charges": charges} for part, charges in readings.items()}}
    return {"id": f"invented-{kind}", "type": kind, "actor": KITE, "target": target}


CAST = ability_event("player-used-ability", state=1)
MEASURED_CAST = ability_event("player-used-ability", stateDelta=-1)
UNDO = ability_event("player-!used-ability")
# Invented: a player's charges, a cast and its undo, with READING as one of their charge readings.
# Each step is an event, whether its time is recorded, the post-event teams and the team changes.
CHARGE_READINGS = {
    "player-count": [(UPDATE, True, kite_charges(READING), [])],
    "player-change": [(UPDATE, True, kite_charges(2), []), (UPDATE, True, [], kite_charges(READING))],
    "cast-count": [
        (UPDATE, True, kite_charges(2), []),
        (ability_event("player-used-ability", state=READING), True, [], []),
    ],
    "cast-change": [
        (UPDATE, True, kite_charges(2), []),
        (ability_event("player-used-ability", state=1, stateDelta=READING), True, [], []),
        (UNDO, True, [], []),
    ],
    "undo-count": [
        (UPDATE, True, kite_charges(2), []),
        (CAST, True, [], []),
        (ability_event("player-!used-ability", state=READING), True, [], []),
    ],
    "undo-change": [
        # A two-charge cast, so a refund read as one charge would show.
        (UPDATE, True, kite_charges(3), []),
        (CAST, True, [], []),
        (ability_event("player-!used-ability", stateDelta=READING), True, [], []),
    ],
    "left-out-undo-count": [
        (CAST, False, [], []),
        (UPDATE, True, kite_charges(1), []),
        (ability_event("player-!used-ability", state=READING), True, [], []),
    ],
    "left-out-undo-change": [
        (MEASURED_CAST, False, [], []),
        (UPDATE, True, kite_charges(1), []),
        (ability_event("player-!used-ability", stateDelta=READING), True, [], []),
    ],
    "left-out-undo-player-change": [
        (MEASURED_CAST, False, [], []),
        (UPDATE, True, kite_charges(1), []),
        (UNDO, True, [], kite_charges(READING)),
    ],
}
# A count is a whole number of 0 or more, and a change is a whole number.
UNREADABLE_COUNTS = ["unknown", -1, True, 1.5]
UNREADABLE_CHANGES = ["unknown", True, 1.5]


ABSENT = object()


def with_reading(data, value):
    """Copy invented feed data with value in place of READING. ABSENT leaves that field out."""
    if isinstance(data, dict):
        return {key: with_reading(item, value) for key, item in data.items() if value is not ABSENT or item != READING}
    if isinstance(data, list | tuple):
        return type(data)(with_reading(item, value) for item in data)
    return value if data == READING else data


def replay_charge_steps(steps):
    # A started round lists its casts, so the cast's own count is compared too.
    record = RoundData(1, started_at=datetime.fromisoformat("2030-01-01T12:00:00Z"))
    for second, (event, timed, teams, delta_teams) in enumerate(steps):
        at = datetime.fromisoformat(f"2030-01-01T12:00:0{second}Z") if timed else None
        record.observe_event(event, at, teams, delta_teams, {}, recorded_at=at)
    return record.timeline("invented-test")


def replayed_charges(steps):
    return [p.abilities[0].charges for p in replay_charge_steps(steps).players if p.player_id == "kite"]


@pytest.mark.parametrize("left_out", [[MEASURED_CAST], [MEASURED_CAST, CAST, UNDO]], ids=["cast", "two-casts-and-undo"])
@pytest.mark.parametrize(
    "ability_report,player_report,player_change,expected",
    [
        ({}, [], kite_charges(1), 2),
        ({}, [], kite_charges(1, -1), 1),
        ({"stateDelta": 1}, [], [], 2),
        ({"state": 2}, [], [], 2),
        ({"state": 2}, kite_charges(3), [], 3),
        ({}, [], [], None),
    ],
    ids=["player-change", "refund-and-spend", "change-on-ability", "count-on-ability", "player-count-wins", "nothing"],
)
def test_undoing_a_cast_from_before_the_first_readable_time_applies_like_any_report(
    left_out, ability_report, player_report, player_change, expected
):
    # Invented: Replay has no place for the cast, but Kite's count after it already includes it.
    steps = [
        *((event, False, [], []) for event in left_out),
        (UPDATE, True, kite_charges(1), []),
        (ability_event("player-!used-ability", **ability_report), True, player_report, player_change),
    ]
    assert replay_charge_steps(steps).players[-1].abilities[0].charges == expected


def test_undoing_a_kill_from_before_the_first_readable_time_applies_like_any_report():
    def fern(alive):
        return [{"id": "red", "players": [{"id": "fern", "alive": alive}]}]

    # Invented: Replay has no place for the kill, but the report after it already shows Fern dead.
    kill = {"type": "player-killed-player", "actor": KITE, "target": {"type": "player", "id": "fern"}}
    undo = {**kill, "type": "player-!killed-player"}
    timeline = replay_charge_steps(
        [(kill, False, [], []), (UPDATE, True, fern(False), []), (undo, True, [], fern(True))]
    )
    assert [player.alive for player in timeline.players] == [False, True]
    assert timeline.events == []


UNKNOWN_CAST = ability_event("player-used-ability")
NO_COUNT = [{"id": "blue", "players": [{"id": "kite", "abilities": [{"id": "C"}]}]}]
FERN_ONLY = [{"id": "red", "players": [{"id": "fern", "alive": True}]}]
# Invented reports that give no count for Kite's ability, only the changes sent with them.
NO_COUNT_REPORTS = pytest.mark.parametrize(
    "full,report", [(False, []), (True, NO_COUNT), (True, FERN_ONLY)], ids=["partial", "full", "full-without-kite"]
)


@NO_COUNT_REPORTS
@pytest.mark.parametrize(
    "cast,undo_readings",
    [(UNKNOWN_CAST, {"state": 2, "stateDelta": 1}), (MEASURED_CAST, {"state": 2}), (UNKNOWN_CAST, {"state": 2})],
    ids=["refund-on-the-undo", "cost-on-the-cast", "refund-only-on-the-player"],
)
def test_an_undos_count_stands_where_the_player_lists_only_the_refund(cast, undo_readings, full, report):
    # Invented: Kite's charges weren't recorded before, so only the undo's own count can give them.
    undo = {**ability_event("player-!used-ability", **undo_readings), "includesFullState": full}
    steps = [(UPDATE, True, kite_charges(None), []), (cast, True, [], []), (undo, True, report, kite_charges(1))]
    assert replayed_charges(steps) == [None, 2]
    # A change that can't be read may hold more than the refund.
    for unreadable in (kite_charges(True), kite_charges(1, True)):
        steps[-1] = (undo, True, report, unreadable)
        assert replayed_charges(steps) == [None]


def test_an_undos_count_leaves_out_another_gain_the_player_lists():
    # Invented: the cast took one charge, so one of the two charges Kite gains with its undo is another.
    undo = ability_event("player-!used-ability", state=2)
    steps = [(UPDATE, True, kite_charges(None), []), (MEASURED_CAST, True, [], []), (undo, True, [], kite_charges(2))]
    assert replayed_charges(steps) == [None, 3]


@NO_COUNT_REPORTS
def test_a_casts_count_stands_where_the_player_lists_only_its_cost(full, report):
    cast = {**CAST, "includesFullState": full}
    steps = [(UPDATE, True, kite_charges(None), []), (cast, True, report, kite_charges(-1))]
    assert replayed_charges(steps) == [None, 1]
    assert replayed_charges([*steps, (UNDO, True, [], [])]) == [None, 2]
    # A gain isn't what a cast does, so its own cost isn't known.
    steps[-1] = (cast, True, report, kite_charges(1))
    assert replayed_charges(steps) == [None]


@pytest.mark.parametrize(
    "event,changes,expected",
    [
        (MEASURED_CAST, [], [2, 1]),
        (UNKNOWN_CAST, [], [2, None]),
        (UNKNOWN_CAST, kite_charges(-1), [2, 1]),
        (UPDATE, kite_charges(-1), [2, 1]),
        (UPDATE, [], [2]),
    ],
    ids=["cost-on-the-cast", "cost-never-given", "cost-on-the-player", "another-event", "no-change"],
)
def test_a_player_a_full_report_leaves_out_is_read_by_their_changes(event, changes, expected):
    full = {**event, "includesFullState": True}
    assert replayed_charges([(UPDATE, True, kite_charges(2), []), (full, True, FERN_ONLY, changes)]) == expected


@pytest.mark.parametrize("event", [UPDATE, CAST, UNDO], ids=["update", "cast", "undo"])
def test_a_full_report_does_not_need_a_readable_list_of_changes(event):
    # Invented: the full report gives Kite's count, and the changes sent with it hold an entry that isn't an ability.
    changes = [{"id": "blue", "players": [{"id": "kite", "abilities": [None]}]}]
    steps = [(UPDATE, True, kite_charges(2), []), (CAST, True, [], [])]
    steps.append(({**event, "includesFullState": True}, True, kite_charges(3), changes))
    assert replayed_charges(steps)[-1] == 3


@pytest.mark.parametrize("inventory", [[], None], ids=["empty", "null"])
def test_changes_that_clear_the_inventory_outrank_the_casts_count_only_in_a_partial_report(inventory):
    # Invented: Kite casts C with one charge left, and Kite's changes clear the inventory. A full report is read without
    # its changes, and this one says nothing about Kite's abilities itself.
    changes = kite_report(abilities=inventory)
    assert replay_charge_steps([(CAST, True, kite_report(), changes)]).players[-1].abilities == inventory
    assert replayed_charges([({**CAST, "includesFullState": True}, True, kite_report(), changes)]) == [1]
    # Neither a count of another ability in the report nor the cast's undo brings C back.
    steps = [(UPDATE, True, kite_charges(2), [])]
    steps.append((CAST, True, kite_report(abilities=[{"id": "Q", "charges": 2}]), changes))
    for undo in ([], [(UNDO, True, [], [])]):
        last = replay_charge_steps([*steps, *undo]).players[-1]
        assert {ability.id: ability.charges for ability in last.abilities} == {"Q": 2}


def test_undoing_a_cast_brings_back_an_ability_the_full_report_after_it_no_longer_lists():
    # Invented: Kite's last charge of C is used, and the full report sent with that cast lists only Q.
    cast = {**UNKNOWN_CAST, "includesFullState": True}
    steps = [(UPDATE, True, kite_report(abilities=C_AND_Q), [])]
    steps.append((cast, True, kite_report(abilities=[{"id": "Q", "charges": 1}]), []))
    for undo, expected in ([], {"Q": 1}), ([(UNDO, True, [], [])], {"C": 1, "Q": 1}):
        last = replay_charge_steps([*steps, *undo]).players[-1]
        assert {ability.id: ability.charges for ability in last.abilities} == expected


@pytest.mark.parametrize("inventory", [[], None], ids=["empty", "null"])
def test_changes_that_clear_the_inventory_leave_only_the_count_sent_with_them(inventory):
    # Invented: Kite has a charge of C and one of Q. The changes then clear both, and the report gives a count of C.
    steps = [(UPDATE, True, kite_report(abilities=C_AND_Q), [])]
    steps.append((UPDATE, True, kite_charges(2), kite_report(abilities=inventory)))
    last = replay_charge_steps(steps).players[-1]
    assert {ability.id: ability.charges for ability in last.abilities} == {"C": 2}


@pytest.mark.parametrize("report,expected", [(FERN_ONLY, {"blue", "red"}), (NO_COUNT, {"blue"})], ids=["no", "yes"])
def test_a_full_report_gives_a_players_team_unless_it_leaves_them_out(report, expected):
    # Invented: the changes list Kite on both teams.
    at = datetime.fromisoformat("2030-01-01T12:00:00Z")
    changes = [{"id": team, "players": [{"id": "kite"}]} for team in ("blue", "red")]
    record = RoundData(1)
    record.observe_event({**UPDATE, "includesFullState": True}, at, report, changes, {}, recorded_at=at)
    assert record.reported_teams["kite"] == expected


def test_the_rounds_own_reports_decide_a_players_team_before_the_games_roster():
    # Invented: the game's roster has Kite on red, but this round reports Kite on blue.
    at = datetime.fromisoformat("2030-01-01T12:00:00Z")
    record = RoundData(1, roster=[ReplayPlayer(player_id="kite", name="Kite", team_id="red")])
    record.observe_event(UPDATE, at, kite_charges(1), [], {}, recorded_at=at)
    assert [player.team_id for player in record.timeline("invented-test", every_player=True).players] == ["blue"]


def test_a_full_report_with_another_change_of_the_ability_leaves_its_count_unknown():
    # Invented: the cast leaves one charge, but the same full report says Kite lost two and gives no count after both.
    cast = {**ability_event("player-used-ability", state=1, stateDelta=-1), "includesFullState": True}
    steps = [(UPDATE, True, kite_charges(3), []), (cast, True, NO_COUNT, kite_charges(-2))]
    assert replayed_charges(steps) == [3, None]
    # Undoing the cast doesn't give back the other charge Kite lost.
    assert replayed_charges([*steps, (UNDO, True, [], [])]) == [3, None]
    # Other changes that cancel out leave the count as the cast left it.
    steps[-1] = (cast, True, NO_COUNT, kite_charges(-1, 1, -1))
    assert replayed_charges(steps) == [3, 1]


@pytest.mark.parametrize(
    "kind,alive",
    [("player-killed-player", False), ("player-respawned-player", True), ("game-respawned-player", True)],
)
def test_a_kill_or_respawn_says_whether_its_target_is_alive(kind, alive):
    def fern(**report):
        return [{"id": "red", "players": [{"id": "fern", **report}]}]

    def statuses(*steps):
        timeline = replay_charge_steps([(UPDATE, True, fern(alive=not alive), []), *steps])
        return [player.alive for player in timeline.players]

    event = {"type": kind, "actor": KITE, "target": {"type": "player", "id": "fern"}}
    undo = {**event, "type": kind.replace("-", "-!", 1)}
    assert statuses((event, True, [], [])) == [not alive, alive]
    assert statuses((event, True, [], []), (undo, True, [], [])) == [not alive]
    # A report that doesn't give the status, or leaves it empty, leaves it to the event. One that gives another decides.
    assert statuses(({**event, "includesFullState": True}, True, fern(name="Fern"), [])) == [not alive, alive]
    assert statuses(({**event, "includesFullState": True}, True, fern(alive=None), [])) == [not alive, alive]
    assert statuses((event, True, fern(alive=None), [])) == [not alive, alive]
    assert statuses((event, True, fern(alive=not alive), [])) == [not alive]


def test_a_player_whom_only_events_name_is_shown_with_the_team_from_the_games_roster(starter):
    # Invented: Moth casts, is killed, respawns and is killed again, with no report of Moth. Only the kills say who
    # Moth plays for, and nothing says who Newt plays for.
    root, _ = starter
    moth, newt, kite = ({"type": "player", "id": player_id} for player_id in ("moth", "newt", "kite"))
    in_red = {**moth, "state": {"name": "Moth", "teamId": "red"}}
    cast = {**ability_event("player-used-ability", state=1), "actor": moth}
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            {"occurredAt": "2026-01-01T12:00:14Z", "events": [cast]},
            observation("2026-01-01T12:00:15Z", "player-killed-player", actor=kite, target=in_red),
            observation("2026-01-01T12:00:16Z", "player-respawned-player", actor=kite, target=moth),
            observation("2026-01-01T12:00:17Z", "player-killed-player", actor=kite, target=in_red),
            observation("2026-01-01T12:00:17Z", "player-killed-player", actor=kite, target=newt),
        ],
    )
    assert "newt" not in {player["player_id"] for player in replay["players"]}
    shown = [player for player in replay["players"] if player["player_id"] == "moth"]
    assert [player["alive"] for player in shown] == [None, False, True, False]
    for player in shown:
        assert player["team_id"] == "red"
        assert [(ability["id"], ability["charges"]) for ability in player["abilities"]] == [("C", 1)]
    # Duels counts only players whose team the round's own records give, so Moth stays out of it.
    rosters = signed_in_client(root).get(GAME + "/stats/duels").json()["rosters"]
    assert "moth" not in {player["player_id"] for roster in rosters for player in roster["players"]}


GAIN = {"type": "player-gained-charge", "actor": {**KITE, "stateDelta": {"abilities": [{"id": "C"}]}}}
UNDO_GAIN = {"type": "player-!gained-charge", "actor": KITE}
REFUND = ability_event("player-!used-ability", stateDelta=1)


@pytest.mark.parametrize(
    "start,action,change,count,undo,expected",
    [
        (2, MEASURED_CAST, [], 1, UNDO, [2]),
        (2, UNKNOWN_CAST, [], 1, REFUND, [2]),
        (2, UNKNOWN_CAST, [], 1, UNDO, [2, None]),
        (0, GAIN, kite_charges(1), 2, UNDO_GAIN, [0, 1]),
        (0, GAIN, kite_charges(1), 0, UNDO_GAIN, [0, None]),
        (None, GAIN, kite_charges(1), 0, UNDO_GAIN, [None]),
    ],
    ids=["cast", "cost-from-the-undo", "cost-never-given", "gain", "below-zero", "below-zero-from-unknown"],
)
def test_an_undone_action_comes_out_of_the_count_reported_after_it(start, action, change, count, undo, expected):
    # Invented: an action, a count that includes it, then its undo. Each expected count is without the action.
    steps = [(UPDATE, True, kite_charges(start), []), (action, True, [], change)]
    steps += [(UPDATE, True, kite_charges(count), []), (undo, True, [], [])]
    assert replayed_charges(steps) == expected


@pytest.mark.parametrize("full", [False, True], ids=["partial", "full"])
@pytest.mark.parametrize(
    "start,count,changes,without_the_gain",
    [(None, 2, (1,), 1), (None, 3, (1, 1), 1), (None, 2, (1, True), None), (1, 2, (True,), 1)],
    ids=["one-charge", "two-charges", "part-of-it-unreadable", "read-from-the-counts"],
)
def test_undoing_a_gain_takes_its_own_change_out_of_the_count_given_with_it(
    full, start, count, changes, without_the_gain
):
    # Invented: Kite's charges before the gain, the count its report gives and the changes it lists.
    steps = [
        (UPDATE, True, kite_charges(start), []),
        ({**GAIN, "includesFullState": full}, True, kite_charges(count), kite_charges(*changes)),
    ]
    # Later reports can give the same count again, also after one that can't be read.
    for later in ([], [count], [None, count]):
        counted = [*steps, *((UPDATE, True, kite_charges(charges), []) for charges in later)]
        assert replayed_charges(counted)[-1] == count
        assert replayed_charges([*counted, (UNDO_GAIN, True, [], [])])[-1] == without_the_gain


@pytest.mark.parametrize("full", [False, True], ids=["partial", "full"])
@pytest.mark.parametrize(
    "count,changes,without_the_cast",
    [(2, (), [3]), (1, (), [3]), (2, (True,), [3]), (1, (-1, -1), [3, None]), (3, (), [3, None])],
    ids=["one-charge", "two-charges", "its-change-unreadable", "two-changes", "count-not-lower"],
)
def test_undoing_a_cast_gives_back_what_the_players_own_counts_say_it_cost(full, count, changes, without_the_cast):
    # Invented: neither the cast nor its undo says what it cost. Kite's report gives the count after it.
    cast = {**UNKNOWN_CAST, "includesFullState": full}
    steps = [(UPDATE, True, kite_charges(3), []), (cast, True, kite_charges(count), kite_charges(*changes))]
    for later in ([], [count], [None, count]):
        counted = [*steps, *((UPDATE, True, kite_charges(charges), []) for charges in later)]
        assert replayed_charges(counted)[-1] == count
        corrected = replayed_charges([*counted, (UNDO, True, [], [])])
        assert corrected[: len(without_the_cast)] == without_the_cast
        assert corrected[-1] == without_the_cast[-1]


def kite_report(**fields):
    return [{"id": "blue", "players": [{"id": "kite", **fields}]}]


C_AND_Q = [{"id": "C", "charges": 1}, {"id": "Q", "charges": 1}]


@pytest.mark.parametrize(
    "own_record,alive,charges",
    [
        ({"game": {"abilities": [{"id": "C", "charges": 1}]}}, False, {"C": 1, "Q": 2}),
        ({"game": {"alive": False}}, True, {"C": 2, "Q": 2}),
        ({"game": {"money": -200, "name": "Kite", "abilities": []}}, True, {"C": 1, "Q": 1}),
        ({"game": {"abilities": 5}}, True, {"C": 1, "Q": 1}),
        (None, True, {"C": 1, "Q": 1}),
    ],
    ids=["one-charge", "status", "no-status-or-charge", "unreadable", "no-record"],
)
def test_undoing_an_action_takes_back_what_its_own_record_names(own_record, alive, charges):
    # Invented: with the action, Kite's report lists a death and a charge of each ability. Without a status or charge in
    # the action's own record, all of these count as its doing. The name, agent and position next to them never do.
    start = kite_report(name="K", character={"name": "old"}, position={"x": 0, "y": 0}, alive=True, abilities=C_AND_Q)
    changes = kite_report(
        name="Kite", character={"name": "new"}, position={"x": 10, "y": 0}, alive=False, abilities=C_AND_Q
    )
    action = {"type": "player-did-something", "actor": {**KITE, "stateDelta": own_record}}
    steps = [(UPDATE, True, start, []), (action, True, [], changes)]
    undo = {"type": "player-!did-something", "actor": KITE}
    for last, status, counts in ([], False, {"C": 2, "Q": 2}), ([(undo, True, [], [])], alive, charges):
        shown = replay_charge_steps([*steps, *last]).players[-1]
        assert (shown.name, shown.agent, shown.position.x) == ("Kite", "new", 10)
        assert (shown.alive, {ability.id: ability.charges for ability in shown.abilities}) == (status, counts)


@pytest.mark.parametrize("full", [False, True], ids=["partial", "full"])
@pytest.mark.parametrize(
    "own,count,changes,with_the_action,without_it",
    [
        (1, None, (1,), 3, 2),
        (1, None, (1, 1), 4, 3),
        (1, None, (2,), 4, 3),
        (1, None, (1, -1), 2, 1),
        (1, None, (True,), None, None),
        (1, 4, (True,), 4, 3),
        (None, None, (True,), None, 2),
    ],
    ids=["just-its-own", "another-gain", "in-one", "a-spend-too", "unreadable", "unreadable-with-a-count", "no-record"],
)
def test_undoing_an_action_leaves_the_rest_of_a_change_it_shares(
    full, own, count, changes, with_the_action, without_it
):
    # Invented: Kite starts with 2 charges, and the action's own record gives one more. Kite's report lists all that
    # happened to the ability. Without a record, all of it is the action's.
    actor = {**KITE, "stateDelta": {"game": {"abilities": [{"id": "C", "charges": own}] if own else None}}}
    # A full report that leaves Kite out is read by its changes, like a partial one.
    action = {"type": "player-did-something", "actor": actor, "includesFullState": full}
    steps = [(UPDATE, True, kite_charges(2), [])]
    steps.append((action, True, [] if count is None else kite_charges(count), kite_charges(*changes)))
    assert replayed_charges(steps)[-1] == with_the_action
    undo = {"type": "player-!did-something", "actor": KITE}
    assert replayed_charges([*steps, (undo, True, [], [])])[-1] == without_it


def test_undoing_an_action_brings_back_the_abilities_it_cleared():
    # Invented: Kite's report with the action says Kite has no abilities left.
    action, undo = ({"type": kind, "actor": KITE} for kind in ("player-did-something", "player-!did-something"))
    steps = [(UPDATE, True, kite_charges(2), []), (action, True, [], kite_report(abilities=[]))]
    assert replay_charge_steps(steps).players[-1].abilities == []
    assert replayed_charges([*steps, (undo, True, [], [])])[-1] == 2


def test_an_undone_gain_without_a_count_leaves_nothing_behind():
    # Invented: no report gives Kite's abilities, and the gain says only that Kite got one charge.
    steps = [(UPDATE, True, [{"id": "blue", "players": [{"id": "kite", "alive": True}]}], [])]
    steps += [(GAIN, True, [], kite_charges(1)), (UNDO_GAIN, True, [], [])]
    assert [player.abilities for player in replay_charge_steps(steps).players] == [None]


@pytest.mark.parametrize(
    "steps,expected",
    [
        ([(UPDATE, True, [], kite_charges(1)), (REFUND, True, [], [])], [2, 3]),
        ([(UPDATE, True, [], kite_charges(1)), (UNDO, True, [], kite_charges(1))], [2, 3]),
        ([(REFUND, True, [], kite_charges(2))], [2, 3]),
    ],
    ids=["refund-on-the-ability", "refund-on-the-player", "gain-with-the-refund"],
)
def test_undoing_a_cast_that_left_no_count_brings_back_the_count_before_it(steps, expected):
    start = [(UPDATE, True, kite_charges(2), []), (UNKNOWN_CAST, True, [], [])]
    assert replayed_charges(start + steps) == expected


@pytest.mark.parametrize("full", [False, True])
def test_a_report_without_a_count_still_stands_when_the_cast_before_it_is_undone(full):
    # Invented: Kite's count is already unknown when the next report says it isn't known.
    ability = {"id": "C"} if full else {"id": "C", "charges": None}
    report = [{"id": "blue", "players": [{"id": "kite", "abilities": [ability]}]}]
    steps = [(UPDATE, True, kite_charges(3), []), (UNKNOWN_CAST, True, [], [])]
    steps += [({**UPDATE, "includesFullState": full}, True, report, []), (REFUND, True, [], [])]
    assert replayed_charges(steps) == [3, None]


def test_a_cast_that_left_no_count_still_counts_when_the_gain_before_it_is_undone():
    # Invented: neither the gain nor the cast says how many charges it changed.
    steps = [(UPDATE, True, kite_charges(2), []), (GAIN, True, [], kite_charges(None))]
    steps += [(UNKNOWN_CAST, True, [], []), (UNDO_GAIN, True, [], [])]
    assert replayed_charges(steps) == [2, None]


def test_a_change_that_cannot_be_read_still_counts_when_the_gain_before_it_is_undone():
    # Invented: the cast's undo comes with a change nobody can read, at a time when Kite's count isn't known anyway.
    steps = [(UPDATE, True, kite_charges(1), []), (UNKNOWN_CAST, True, [], [])]
    steps += [(GAIN, True, kite_charges(1), kite_charges(1)), (UNDO, True, [], kite_charges(True))]
    assert replayed_charges([*steps, (UNDO_GAIN, True, [], [])]) == [1, None]


@pytest.mark.parametrize(
    "start,cast,count,cast_undo,expected",
    [(1, UNKNOWN_CAST, [], REFUND, [1]), (None, MEASURED_CAST, kite_charges(0), UNDO, [None, 0])],
    ids=["no-count-from-the-cast", "gained-charge-already-spent"],
)
def test_undoing_a_gain_and_then_the_cast_after_it_gives_the_count_before_both(start, cast, count, cast_undo, expected):
    steps = [(UPDATE, True, kite_charges(start), []), (GAIN, True, [], kite_charges(1)), (cast, True, count, [])]
    steps += [(UNDO_GAIN, True, [], kite_charges(-1)), (cast_undo, True, [], [])]
    assert replayed_charges(steps) == expected


@pytest.mark.parametrize(
    "source,value",
    [
        (source, value)
        for source in CHARGE_READINGS
        for value in (UNREADABLE_CHANGES if source.endswith("change") else UNREADABLE_COUNTS)
    ],
)
def test_a_charge_reading_that_cannot_be_read_is_unknown(source, value):
    steps = CHARGE_READINGS[source]
    assert replay_charge_steps(with_reading(steps, value)) == replay_charge_steps(with_reading(steps, None))


SPIKE_PLANT = {"type": "player-completed-plantBomb", "actor": {"type": "player", "id": READING}}
# Invented: READING as an actor or target, its state or change, or its ID.
EVENT_READINGS = {
    "cast-caster-state": [
        (UPDATE, True, kite_charges(2), []),
        ({**CAST, "actor": {**KITE, "state": READING}}, True, [], []),
    ],
    "undo-caster": [
        (UPDATE, True, kite_charges(2), []),
        (CAST, True, [], []),
        ({**UNDO, "actor": READING}, True, [], []),
    ],
    "undo-ability": [
        (UPDATE, True, kite_charges(2), []),
        (CAST, True, [], []),
        ({**UNDO, "target": READING}, True, [], []),
    ],
    "update-player-change": [
        (UPDATE, True, kite_charges(2), []),
        ({**UPDATE, "actor": {**KITE, "stateDelta": READING}}, True, [], kite_charges(-1)),
    ],
    "left-out-update-player-change": [
        ({**UPDATE, "actor": {**KITE, "stateDelta": READING}}, False, [], []),
        (UPDATE, True, kite_charges(1), []),
    ],
}
ID_READINGS = {
    "undo-caster-id": [
        (UPDATE, True, kite_charges(2), []),
        (CAST, True, [], []),
        ({**UNDO, "actor": {**KITE, "id": READING}}, True, [], []),
    ],
    "undo-ability-id": [
        (UPDATE, True, kite_charges(2), []),
        (CAST, True, [], []),
        ({**UNDO, "target": {"type": "ability", "id": READING}}, True, [], []),
    ],
    "left-out-cast-and-undo-caster-id": [
        ({**MEASURED_CAST, "actor": {**KITE, "id": READING}}, False, [], []),
        (UPDATE, True, kite_charges(1), []),
        ({**UNDO, "actor": {**KITE, "id": READING}}, True, [], []),
    ],
    "left-out-cast-and-undo-ability-id": [
        ({**MEASURED_CAST, "target": {"type": "ability", "id": READING}}, False, [], []),
        (UPDATE, True, kite_charges(1), []),
        ({**UNDO, "target": {"type": "ability", "id": READING}}, True, [], []),
    ],
    "spike-player-id": [(SPIKE_PLANT, True, [], [])],
}


@pytest.mark.parametrize(
    "source,value",
    [
        pytest.param(source, value, id=f"{source}-{name}")
        for readings, values in (
            (EVENT_READINGS, {"text": "text", "number": 7, "list": ["kite"]}),
            (ID_READINGS, {"list": ["C"], "object": {"id": "C"}, "number": 7}),
        )
        for source in readings
        for name, value in values.items()
    ],
)
def test_an_actor_or_target_that_cannot_be_read_counts_as_missing(source, value):
    # An actor, target, state or change that isn't an object, or an ID that isn't text, is the same as none.
    steps = EVENT_READINGS.get(source) or ID_READINGS[source]
    assert replay_charge_steps(with_reading(steps, value)) == replay_charge_steps(with_reading(steps, ABSENT))


@pytest.mark.parametrize(
    "steps,expected",
    [
        (
            # A later gain leaves it unknown until a new count.
            [
                (UPDATE, True, kite_charges(0), []),
                (UPDATE, True, [], kite_charges(-1)),
                (UPDATE, True, [], kite_charges(1)),
            ],
            [0, None],
        ),
        # The cast's own count, with the rest of the player's change in the same report.
        ([(ability_event("player-used-ability", state=0, stateDelta=-1), True, [], kite_charges(-2))], [None]),
        # Undoing a gain the action owns replays a later spend from the balance before the gain.
        (
            [
                (UPDATE, True, kite_charges(0), []),
                (GAIN, True, [], kite_charges(1)),
                (UPDATE, True, [], kite_charges(-1)),
                (UNDO_GAIN, True, [], []),
            ],
            # Replay shows the corrected history, without the undone gain.
            [0, None],
        ),
        # Undoing a cast replays its round without it, so its own count of 0 would be -1 without it.
        (
            [
                (ability_event("player-used-ability", state=0), True, [], []),
                (ability_event("player-!used-ability", stateDelta=-1), True, [], []),
            ],
            [None],
        ),
        # A count the feed reports after that sets the balance again, less the undone gain it includes.
        (
            [
                (UPDATE, True, kite_charges(0), []),
                (GAIN, True, [], kite_charges(1)),
                (UPDATE, True, [], kite_charges(-1)),
                (UPDATE, True, kite_charges(2), []),
                (UNDO_GAIN, True, [], []),
            ],
            [0, None, 1],
        ),
        # So does a count that matched the balance when it was reported.
        (
            [
                (UPDATE, True, kite_charges(0), []),
                (GAIN, True, [], kite_charges(1)),
                (UPDATE, True, [], kite_charges(-1)),
                (UPDATE, True, [], kite_charges(1)),
                (UPDATE, True, kite_charges(1), []),
                (UNDO_GAIN, True, [], []),
            ],
            [0, None, 0],
        ),
    ],
    ids=[
        "player-change",
        "cast-and-player-change",
        "replayed-after-an-undo",
        "undone-cast",
        "count-after-an-undo",
        "unchanged-count-after-an-undo",
    ],
)
def test_a_balance_worked_out_below_zero_is_unknown_until_a_new_count(steps, expected):
    assert replayed_charges(steps) == expected


@pytest.mark.parametrize("consumed", UNREADABLE_COUNTS)
def test_a_supplement_spend_that_cannot_be_read_is_unknown(tmp_path, consumed):
    casts = tmp_path / "casts.json"
    cast = {"game_id": "invented", "grid_event_id": "invented-cast", "in_grid": True, "charges_consumed": consumed}
    casts.write_text(json.dumps([cast]))
    assert supplement_casts(SimpleNamespace(supplement=casts, grid_id="invented")) == {"invented-cast": CastSample()}


def test_untimed_kill_reversal_removes_the_timed_kill_and_death(starter):
    participants = {"actor": {"type": "player", "id": "fern"}, "target": {"type": "player", "id": "kite"}}
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation("2026-01-01T12:00:16Z", "player-killed-player", **participants),
            observation("", "player-!killed-player", **participants),
        ],
    )
    assert all(event["kind"] != "kill" for event in replay["events"])
    assert all(p["alive"] for p in replay["players"] if p["player_id"] == "kite")


def test_untimed_cast_and_later_delta_each_spend_one_charge(starter):
    spend = {"abilities": [{"id": "cloudburst", "charges": -1}]}
    cast = observation(
        "",
        "player-used-ability",
        actor={"type": "player", "id": "kite"},
        target={"type": "ability", "id": "cloudburst", "stateDelta": {"charges": -1}},
        delta=spend,
    )
    cast["events"][0]["id"] = "invented-extra-cast"
    later = "2026-01-01T12:00:13Z"
    replay = insert_round_updates(
        starter,
        "player-used-ability",
        [
            cast,
            observation(later, "player-updated-player", delta=spend),
        ],
    )
    (updated,) = [p for p in replay["players"] if p["player_id"] == "kite" and p["at"] == later]
    assert updated["abilities"][0]["charges"] == 0
    assert any(event["kind"] == "cast" and event["time_recorded"] is False for event in replay["events"])


def test_replay_carries_forward_player_updates_without_a_readable_time(starter):
    # Invented round where an untimed move is followed by a timed health update.
    later = "2026-01-01T12:00:17Z"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation("", "player-updated-player", state={"position": {"x": 30, "y": 40}}),
            observation(later, "player-updated-player", state={"alive": False}),
        ],
    )
    kite = [sample for sample in replay["players"] if sample["player_id"] == "kite"]
    assert kite[-2]["at"] == kite[-2]["previous_event_at"] == replay["events"][0]["at"]
    assert kite[-2]["position"] == {"x": 30, "y": 40}
    (sample,) = [sample for sample in kite if sample["at"] == later]
    assert sample["alive"] is False
    assert sample["position"] == {"x": 30, "y": 40}


def test_replay_shows_the_death_at_the_untimed_kill(starter):
    # Invented round where a kill has no time and a later timed report says the player is dead.
    later = "2026-01-01T12:00:17Z"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "",
                "player-killed-player",
                actor={"type": "player", "id": "fern"},
                target={"type": "player", "id": "kite"},
            ),
            observation(later, "player-updated-player", state={"alive": False}),
        ],
    )
    cast, kill, *_ = replay["events"]
    assert kill["kind"] == "kill" and kill["time_recorded"] is False
    assert kill["at"] == cast["at"]
    kite = [s for s in replay["players"] if s["player_id"] == "kite"]
    assert kite[-1]["at"] == kill["at"] and kite[-1]["alive"] is False


def test_replay_and_game_detail_accept_an_event_without_a_time(starter):
    # Invented round with a kill whose record has no time at all.
    kill = observation(
        "", "player-killed-player", actor={"type": "player", "id": "fern"}, target={"type": "player", "id": "kite"}
    )
    del kill["occurredAt"]
    replay = insert_round_updates(starter, "player-completed-plantBomb", [kill])
    cast, kill, *_ = replay["events"]
    assert kill["kind"] == "kill" and kill["time_recorded"] is False
    assert kill["at"] == cast["at"]
    root, _ = starter
    assert signed_in_client(root).get(GAME).status_code == 200


@pytest.mark.parametrize("at", ["unreadable", "2026-01-01"], ids=["unreadable", "date-only"])
@pytest.mark.parametrize("kind", ["player-killed-player", "player-completed-defuseBomb"])
def test_replay_places_events_without_a_readable_time_in_feed_order(starter, kind, at):
    # Invented round with a kill or spike event whose time cannot be parsed or gives a date without a clock time.
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [observation(at, kind, actor={"type": "player", "id": "fern"}, target={"type": "player", "id": "kite"})],
    )
    cast, added, plant, explosion = replay["events"]
    assert [event["time_recorded"] for event in replay["events"]] == [True, False, True, True]
    assert added["at"] == cast["at"] < plant["at"] < explosion["at"]
    if kind == "player-killed-player":
        assert added["kind"] == "kill" and added["victim_id"] == "kite"
    else:
        assert added["kind"] == "spike" and added["action"] == kind
    assert [plant["action"], explosion["action"]] == [
        "player-completed-plantBomb",
        "player-completed-explodeBomb",
    ]


def test_replay_uses_readable_iso_week_dates(starter):
    # Invented kill with an ISO week date and no offset, mixed with UTC observations.
    kill_at = "2026-01-01T12:00:16Z"
    later = "2026-01-01T12:00:17Z"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "2026-W01-4T12:00:16",
                "player-killed-player",
                actor={"type": "player", "id": "fern"},
                target={"type": "player", "id": "kite"},
            ),
            observation(later, "player-updated-player", state={"position": {"x": 30, "y": 40}}),
        ],
    )
    (kill,) = [event for event in replay["events"] if event["kind"] == "kill"]
    assert kill["at"] == kill_at
    sample = next(sample for sample in replay["players"] if sample["at"] == later)
    assert sample["previous_event_at"] == kill_at


def test_replay_reads_times_without_an_offset_the_same_way_for_rounds_and_players(starter):
    # Invented feed with the offset taken off every time, so round times and player samples must still line up.
    root, envelopes = starter
    for envelope in envelopes:
        envelope["occurredAt"] = envelope["occurredAt"].removesuffix("Z")
    write_feed(root, envelopes)
    client = signed_in_client(root)
    first = client.get(GAME).json()["rounds"][0]
    replay = client.get(ROUND + "1").json()
    assert (first["started_at"], first["ended_at"]) == ("2026-01-01T12:00:05Z", "2026-01-01T12:01:01Z")
    assert replay["players"]
    assert all(sample["at"].endswith("Z") for sample in replay["players"])


def test_delta_only_and_partial_post_state_share_one_player_sample(starter):
    first = "2026-01-01T12:00:16Z"
    second = "2026-01-01T12:00:17Z"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                first,
                "player-updated-player",
                delta={"alive": False, "abilities": [{"id": "cloudburst", "charges": -1}]},
            ),
            observation(
                second,
                "player-updated-player",
                state={"abilities": [{"id": "cloudburst", "charges": 2}]},
                delta={
                    "alive": True,
                    "abilities": [{"id": "cloudburst", "charges": 2}, {"id": "drift", "charges": 1}, {"id": "dash"}],
                },
            ),
        ],
    )
    dead, alive = [p for p in replay["players"] if p["at"] in {first, second}]
    assert dead["alive"] is False and dead["abilities"][0]["charges"] == 0
    assert alive["alive"] is True
    charges = {a["id"]: a for a in alive["abilities"]}
    assert charges["cloudburst"]["charges"] == 2
    for ability in ("drift", "dash"):
        assert charges[ability]["charges"] is None and charges[ability]["missing"]["charges"]


@pytest.mark.parametrize(
    ("reported", "inventory_changes", "cost_source", "expected"),
    [
        pytest.param(0, [-1], "target", 0, id="known-zero"),
        pytest.param(1, [-1], "target", 1, id="cast-only"),
        pytest.param(1, [0], "target", 2, id="same-frame-gain"),
        pytest.param(1, [-1, 1], "supplement", 2, id="separate-changes-with-supplement"),
        pytest.param(1, [0], None, None, id="missing-cast-cost"),
        pytest.param(1, [None], "target", None, id="missing-inventory-change"),
        pytest.param(None, [-1], "target", None, id="missing-target-count"),
    ],
)
def test_cast_charge_delta_without_earlier_count(starter, reported, inventory_changes, cost_source, expected):
    # This invented ability has no earlier inventory reading in the sample round.
    ability = "invented-ability"
    cast_at = "2026-01-01T12:00:16Z"
    refund_at = "2026-01-01T12:00:17Z"
    cast_id = "invented-charge-cast"
    target = {"type": "ability", "id": ability, "state": {"charges": reported}}
    if cost_source == "target":
        target["stateDelta"] = {"charges": -1}
    if cost_source == "supplement":
        root, _ = starter
        path = root / "val/casts.json"
        casts = json.loads(path.read_text())
        casts.append({"game_id": "ascent", "grid_event_id": cast_id, "in_grid": True, "charges_consumed": 1})
        path.write_text(json.dumps(casts))
    cast = observation(
        cast_at,
        "player-used-ability",
        actor={"type": "player", "id": "kite"},
        target=target,
        delta={"abilities": [{"id": ability, "charges": change} for change in inventory_changes]},
    )
    cast["events"][0]["id"] = cast_id
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            cast,
            observation(
                refund_at,
                "player-updated-player",
                state={"position": {"y": 41}},
                delta={"abilities": [{"id": ability, "charges": 1}]},
            ),
        ],
    )
    counts = {
        sample["at"]: next(a for a in sample["abilities"] if a["id"] == ability)
        for sample in replay["players"]
        if sample["player_id"] == "kite" and sample["at"] in {cast_at, refund_at}
    }
    assert counts[cast_at]["charges"] == expected
    assert counts[refund_at]["charges"] == (None if expected is None else expected + 1)
    assert all(("charges" in count["missing"]) == (expected is None) for count in counts.values())


def test_reversed_kill_removes_death_from_intervening_player_samples(starter):
    root, envelopes = starter
    kill_index = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-killed-player")
    kill = envelopes[kill_index]["events"][0]
    kill["seriesState"]["games"][0]["teams"][0]["players"][0]["position"] = {"x": 90, "y": 40}
    between = "2026-01-01T12:01:45.100000Z"
    reverse = "2026-01-01T12:01:45.200000Z"
    envelopes[kill_index + 1 : kill_index + 1] = [
        observation(between, "player-updated-player", state={"alive": False, "position": {"y": 41}}),
        observation(reverse, "player-!killed-player", actor=kill["actor"], target=kill["target"]),
    ]
    write_feed(root, envelopes)
    replay = signed_in_client(root).get(ROUND + "2").json()
    assert replay["events"] == []
    kite = [p for p in replay["players"] if p["player_id"] == "kite"]
    assert all(p["alive"] for p in kite)
    assert [p["position"] for p in kite] == [{"x": 20, "y": 40}, {"x": 90, "y": 40}, {"x": 90, "y": 41}]


@pytest.mark.parametrize("second_kill", [False, True], ids=["delayed-observation", "independent-death"])
def test_reversed_kill_without_player_patch(starter, second_kill):
    root, envelopes = starter
    index = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-killed-player")
    kill = envelopes[index]["events"][0]
    del kill["seriesState"]
    victim = kill["target"]
    moved_at = "2026-01-01T12:01:45.100000Z"
    killed_at = "2026-01-01T12:01:45.200000Z"
    updates = [observation(moved_at, "player-updated-player", state={"alive": False, "position": {"y": 41}})]
    if second_kill:
        updates.append(
            observation(killed_at, "player-killed-player", actor={"type": "player", "id": "wren"}, target=victim)
        )
    updates.append(
        observation("2026-01-01T12:01:45.300000Z", "player-!killed-player", actor=kill["actor"], target=victim)
    )
    envelopes[index + 1 : index + 1] = updates
    write_feed(root, envelopes)

    response = signed_in_client(root).get(ROUND + "2")
    assert response.status_code == 200
    timeline = response.json()
    assert [event["killer_id"] for event in timeline["events"]] == (["wren"] if second_kill else [])
    victim_samples = [(p["at"], p["alive"]) for p in timeline["players"] if p["player_id"] == victim["id"]]
    assert victim_samples == [
        ("2026-01-01T12:01:30Z", True),
        (moved_at, True),
        *([(killed_at, False)] if second_kill else []),
    ]


@pytest.mark.parametrize("source", ["state", "delta"])
def test_explicit_empty_inventory_clears_prior_charges(starter, source):
    at = "2026-01-01T12:00:16Z"
    replay = insert_round_updates(
        starter, "player-completed-plantBomb", [observation(at, "player-updated-player", **{source: {"abilities": []}})]
    )
    (sample,) = [p for p in replay["players"] if p["at"] == at]
    assert sample["abilities"] == [] and "abilities" not in sample["missing"]


@pytest.mark.parametrize("include_delta", [True, False], ids=["with-delta", "absolute-only"])
def test_undo_cast_rebases_other_charge_changes_without_applying_inverse_twice(starter, include_delta):
    actor = {"type": "player", "id": "kite"}
    target = {"type": "ability", "id": "cloudburst"}
    spent = {"abilities": [{"id": "cloudburst", "charges": -1}]}
    refund = {"abilities": [{"id": "cloudburst", "charges": 1}]}
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "2026-01-01T12:00:15Z",
                "player-updated-player",
                state={"abilities": [{"id": "cloudburst", "charges": 0}]},
                delta=spent if include_delta else None,
            ),
            observation("2026-01-01T12:00:16Z", "player-!used-ability", delta=refund, actor=actor, target=target),
            observation("2026-01-01T12:00:17Z", "player-updated-player", delta=refund),
        ],
    )
    assert all(event["kind"] != "cast" for event in replay["events"])
    charges = [p["abilities"][0]["charges"] for p in replay["players"] if p["player_id"] == "kite"]
    assert charges == [2, 2, 1, 2]


def test_reversed_cast_keeps_other_observations_in_the_same_frame(starter):
    root, envelopes = starter
    i = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-used-ability")
    at = envelopes[i]["occurredAt"]
    cast = envelopes[i]["events"][0]
    players = cast["seriesState"]["games"][0]["teams"][0]["players"]
    players[0]["abilities"].append({"id": "dash", "charges": 3})
    players.append({"id": "wren", "position": {"x": 51, "y": 64}, "abilities": [{"id": "drift", "charges": 2}]})
    undo = observation(
        "2026-01-01T12:00:16Z",
        "player-!used-ability",
        actor=cast["actor"],
        target=cast["target"],
        delta={"abilities": [{"id": "cloudburst", "charges": 1}, {"id": "dash", "charges": -1}]},
    )
    undo["events"][0]["seriesStateDelta"]["games"][0]["teams"][0]["players"].append(
        {"id": "wren", "abilities": [{"id": "drift", "charges": -1}]}
    )
    envelopes.insert(i + 1, undo)
    write_feed(root, envelopes)
    replay = signed_in_client(root).get(ROUND + "1").json()
    assert all(event["kind"] != "cast" for event in replay["events"])
    frame = {p["player_id"]: p for p in replay["players"] if p["at"] == at}
    assert frame["wren"]["position"] == {"x": 51, "y": 64}
    assert frame["kite"]["position"] == {"x": 24, "y": 45}
    assert {a["id"]: a["charges"] for a in frame["kite"]["abilities"]} == {"cloudburst": 2, "dash": 3}
    newer = {p["player_id"]: p for p in replay["players"] if p["at"] == undo["occurredAt"]}
    assert {a["id"]: a["charges"] for a in newer["kite"]["abilities"]} == {"cloudburst": 2, "dash": 2}
    assert newer["wren"]["abilities"][0]["charges"] == 1


def test_reversal_of_untimed_cast_keeps_the_previous_cast(starter):
    _, envelopes = starter
    first = next(env for env in envelopes if env["events"][0]["type"] == "player-used-ability")
    actor, target = (first["events"][0][key] for key in ("actor", "target"))
    second = observation(
        "unreadable",
        "player-used-ability",
        actor=actor,
        target={**target, "state": {"charges": 0}},
        state={"abilities": [{"id": "cloudburst", "charges": 0}]},
    )
    second["events"][0]["id"] = "invented-untimed-cast"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            second,
            observation(
                "2026-01-01T12:00:16Z",
                "player-!used-ability",
                actor=actor,
                target=target,
                state={"abilities": [{"id": "cloudburst", "charges": 1}]},
                delta={"abilities": [{"id": "cloudburst", "charges": 1}]},
            ),
        ],
    )
    (survivor,) = [event for event in replay["events"] if event["kind"] == "cast"]
    assert survivor["at"] == first["occurredAt"] and survivor["time_recorded"] is True
    charges = [p["abilities"][0]["charges"] for p in replay["players"] if p["player_id"] == "kite"]
    assert charges == [2, 1]


@pytest.mark.parametrize("reports_state", [False, True], ids=["refund-only", "with-reported-state"])
def test_reversal_of_untimed_cast_balances_refund_and_keeps_other_changes(starter, reports_state):
    actor = {"type": "player", "id": "kite"}
    target = {"type": "ability", "id": "cloudburst"}
    spent = {"abilities": [{"id": "cloudburst", "charges": -1}]}
    refund = {"abilities": [{"id": "cloudburst", "charges": 1}]}
    untimed = observation("unreadable", "player-used-ability", actor=actor, target=target, delta=spent)
    untimed["events"][0]["id"] = "invented-untimed-cast"
    state = None
    if reports_state:
        state = {"abilities": [{"id": "cloudburst", "charges": 1}], "position": {"x": 28}}
        refund["position"] = {"y": 76}
        actor = {**actor, "stateDelta": {"game": refund}}
        target = {**target, "stateDelta": {"charges": 1}}
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            untimed,
            observation(
                "2026-01-01T12:00:16Z", "player-!used-ability", actor=actor, target=target, state=state, delta=refund
            ),
        ],
    )
    assert sum(event["kind"] == "cast" for event in replay["events"]) == 1
    last = [player for player in replay["players"] if player["player_id"] == "kite"][-1]
    assert {ability["id"]: ability["charges"] for ability in last["abilities"]} == {"cloudburst": 1}
    if reports_state:
        assert last["position"] == {"x": 28, "y": 76}


def test_reversal_of_untimed_kill_keeps_another_players_spend(starter):
    # The invented undo reports Lark's position and a separate charge spent by Kite.
    actor = {"type": "player", "id": "wren"}
    target = {"type": "player", "id": "lark"}
    at = "2026-01-01T12:00:16Z"
    undo = observation(
        at,
        "player-!killed-player",
        actor=actor,
        target=target,
        state={"id": "lark", "position": {"x": 35, "y": 40}},
        delta={"abilities": [{"id": "cloudburst", "charges": -1}]},
    )
    undo["events"][0]["seriesStateDelta"]["games"][0]["teams"][0]["players"].extend(
        [{"id": "wren", "alive": True}, {"id": "lark", "alive": True}]
    )
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [observation("unreadable", "player-killed-player", actor=actor, target=target), undo],
    )
    samples = {p["player_id"]: p for p in replay["players"] if p["at"] == at}
    assert set(samples) == {"kite", "lark", "wren"}
    assert samples["kite"]["abilities"][0]["charges"] == 0
    assert samples["lark"]["position"] == {"x": 35, "y": 40}
    assert samples["lark"]["alive"] is True and samples["wren"]["alive"] is True
    assert all(event["kind"] != "kill" for event in replay["events"])


@pytest.mark.parametrize(
    "x,map_callouts,site,status",
    [
        pytest.param(0, "all", "A Site", "named", id="at-site"),
        pytest.param(-3000, "all", "A Site", "named", id="near-other-sites-link-at-radius"),
        pytest.param(1800, "all", "A Site", "named", id="at-margin"),
        pytest.param(None, "all", None, "no_position", id="no-position"),
        pytest.param(-3001, "all", None, "far_from_a_site", id="beyond-radius"),
        pytest.param(2250, "all", None, "between_sites", id="between-sites"),
        pytest.param(0, "link", None, "no_named_places", id="map-with-no-sites"),
        pytest.param(0, "unknown", None, "no_named_places", id="unknown-map"),
    ],
)
def test_replay_names_the_plant_site_from_the_planters_position(starter, monkeypatch, x, map_callouts, site, status):
    # Invented callouts and planter positions. The nearby Link belongs to B, whose Site is much farther away.
    link = places.MapPlace(name="B Link", region="Link", super_region="B", x=-2900, y=0)
    sites = (
        places.MapPlace(name="A Site", region="Site", super_region="A", x=0, y=0),
        places.MapPlace(name="B Site", region="Site", super_region="B", x=4500, y=0),
    )
    maps = {"all": {"ascent": (link, *sites)}, "link": {"ascent": (link,)}, "unknown": {}}
    monkeypatch.setattr(places, "_maps", lambda: maps[map_callouts])
    point = None if x is None else {"x": x, "y": 0}
    plant = observation(
        "2026-01-01T12:00:19Z",
        "Player-completed-PlantBomb",
        actor={"type": "player", "id": "kite"},
        state={"position": point},
    )
    replay = insert_round_updates(starter, "player-completed-plantBomb", [plant])
    recorded = next(event for event in replay["events"] if event.get("action") == "Player-completed-PlantBomb")
    assert recorded["actor_position"] == point
    assert (recorded["site"], recorded["site_status"]) == (site, status)
    assert bool(recorded["missing"].get("site")) == (site is None)


def test_undoing_a_plant_that_changed_no_player_takes_it_back(starter):
    _, envelopes = starter
    plant = next(env for env in envelopes if env["events"][0]["type"] == "player-completed-plantBomb")
    undo = deepcopy(plant) | {"occurredAt": "2026-01-01T12:00:30Z"}
    undo["events"][0]["type"] = "player-!completed-plantBomb"
    replay = insert_round_updates(starter, "player-completed-explodeBomb", [undo])
    spikes = [event["action"] for event in replay["events"] if event["kind"] == "spike"]
    assert spikes == ["player-completed-explodeBomb"]
    (explosion,) = [event for event in replay["events"] if event["kind"] == "spike"]
    assert (explosion["site"], explosion["site_status"]) == (None, "not_a_plant")


def test_a_planter_on_a_site_callout_of_the_public_map_data_gets_that_site():
    # The real loader and the public map data, with no invented places: each map's Site callouts name their own site.
    checked = 0
    for map_name in places.known_maps():
        map_places = places.places_for_map(map_name)
        for place in map_places:
            if place.region == "Site":
                assert places.plant_site(map_places, Position(x=place.x, y=place.y)) == (place.name, "named")
                checked += 1
    assert checked > 0
    ascent = places.places_for_map("Ascent")
    a_site = next(place for place in ascent if place.name == "A Site")
    assert places.plant_site(ascent, Position(x=a_site.x, y=a_site.y)) == ("A Site", "named")


def item_moved(second, kind, player="kite", item="spike"):
    """An invented record of a player picking up or dropping an item, in the real feed's shape."""
    actor = {"type": "player", "id": player, "state": {"game": {"position": {"x": second, "y": 45}}}}
    return observation(f"2026-01-01T12:00:{second}Z", kind, actor=actor, target={"type": "item", "id": item})


def test_picking_up_and_dropping_the_spike_are_spike_actions(starter):
    picked, dropped = "player-pickedUp-item", "player-dropped-item"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            item_moved(13, picked),
            item_moved(14, dropped),
            item_moved(15, picked, "wren"),
            # Any other item is not the spike.
            item_moved(16, picked, "kite", "operator"),
            item_moved(17, dropped, "kite", "operator"),
        ],
    )
    spikes = [event for event in replay["events"] if event["kind"] == "spike"][:-2]  # The plant and the explosion.
    assert [(event["action"], event["player_id"], event["actor_position"]) for event in spikes] == [
        (picked, "kite", {"x": 13, "y": 45}),
        (dropped, "kite", {"x": 14, "y": 45}),
        (picked, "wren", {"x": 15, "y": 45}),
    ]


@pytest.mark.parametrize(
    "state,delta,place",
    [
        ({"position": {"x": 7, "y": 8}}, None, {"x": 7, "y": 8}),
        (None, {"position": {"x": 7, "y": 8}}, {"x": 7, "y": 8}),
        ({"position": {"x": 7}}, {"position": {"y": 8}}, {"x": 7, "y": 8}),
        ({"alive": True}, {"position": {"x": 7, "y": 8}}, {"x": 7, "y": 8}),
        ({"alive": True}, None, None),
        ({"position": None}, {"position": {"x": 7, "y": 8}}, None),
    ],
    ids=["report", "changes", "both", "changes-beside-a-report", "neither", "report-says-unknown"],
)
def test_a_spike_action_without_its_own_place_uses_the_one_reported_with_it(starter, state, delta, place):
    actor, target = {"type": "player", "id": "kite"}, {"type": "item", "id": "spike"}
    at = "2026-01-01T12:00:14Z"
    drop = observation(at, "player-dropped-item", actor=actor, target=target, state=state, delta=delta)
    replay = insert_round_updates(starter, "player-completed-plantBomb", [drop])
    dropped = next(event for event in replay["events"] if event["kind"] == "spike")
    assert dropped["actor_position"] == place


def test_undoing_a_spike_pickup_or_drop_takes_it_back(starter):
    picked = "player-pickedUp-item"
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            item_moved(12, picked),
            item_moved(13, "player-dropped-item"),
            item_moved(13, "player-!dropped-item"),
            item_moved(14, picked, "wren"),
            item_moved(15, "player-!pickedUp-item", "wren"),
        ],
    )
    spikes = [(event["action"], event["player_id"]) for event in replay["events"] if event["kind"] == "spike"][:-2]
    assert spikes == [(picked, "kite")]


def test_undoing_a_spike_pickup_keeps_a_spend_reported_with_it(starter):
    # As for a plant, a charge reported with the pickup was not spent by it.
    pickup = item_moved(14, "player-pickedUp-item")
    patch = {"id": "kite", "abilities": [{"id": "cloudburst", "charges": -1}]}
    pickup["events"][0]["seriesStateDelta"] = {
        "games": [{"id": "ascent", "teams": [{"id": "blue", "players": [patch]}]}]
    }
    undo = item_moved(15, "player-!pickedUp-item")
    replay = insert_round_updates(starter, "player-completed-plantBomb", [pickup, undo])
    charges = [p["abilities"][0]["charges"] for p in replay["players"] if p["player_id"] == "kite"]
    assert charges == [2, 1, 0]


def test_reversed_cast_without_player_patch_does_not_create_a_charge(starter):
    _, envelopes = starter
    cast = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "player-used-ability")
    del cast["seriesState"]
    replay = insert_round_updates(
        starter,
        "player-completed-plantBomb",
        [
            observation(
                "2026-01-01T12:00:16Z",
                "player-!used-ability",
                actor=cast["actor"],
                target=cast["target"],
                delta={"abilities": [{"id": "cloudburst", "charges": 1}]},
            )
        ],
    )
    assert [p["abilities"][0]["charges"] for p in replay["players"] if p["player_id"] == "kite"] == [2]


@pytest.mark.parametrize("changes", [[0], [1, -1]], ids=["net-change", "separate-changes"])
@pytest.mark.parametrize("player_patch", [True, False], ids=["inventory-report", "target-report"])
def test_refund_and_spend_of_same_ability_in_reversal_frame(starter, changes, player_patch):
    if not player_patch:
        _, envelopes = starter
        cast = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "player-used-ability")
        del cast["seriesState"]
    undo = observation(
        "2026-01-01T12:00:16Z",
        "player-!used-ability",
        actor={"type": "player", "id": "kite"},
        target={"type": "ability", "id": "cloudburst"},
        delta={"abilities": [{"id": "cloudburst", "charges": n} for n in changes]},
    )
    replay = insert_round_updates(starter, "player-completed-plantBomb", [undo])
    assert all(event["kind"] != "cast" for event in replay["events"])
    charges = [p["abilities"][0]["charges"] for p in replay["players"] if p["player_id"] == "kite"]
    assert charges == ([2, 2, 1] if player_patch else [2, 1])


def test_second_undo_replays_independent_spend_from_first_undo(starter):
    _, envelopes = starter
    first = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "player-used-ability")
    second = deepcopy(first)
    second["id"] = "another-invented-cast"
    second["target"]["state"]["charges"] = 0
    second["seriesState"]["games"][0]["teams"][0]["players"][0]["abilities"][0]["charges"] = 0
    updates = [{"occurredAt": "2026-01-01T12:00:15Z", "events": [second]}]
    for at, change in [("2026-01-01T12:00:16Z", 0), ("2026-01-01T12:00:17Z", 1)]:
        updates.append(
            observation(
                at,
                "player-!used-ability",
                actor=first["actor"],
                target=first["target"],
                delta={"abilities": [{"id": "cloudburst", "charges": change}]},
            )
        )
    replay = insert_round_updates(starter, "player-completed-plantBomb", updates)
    assert all(event["kind"] != "cast" for event in replay["events"])
    charges = [(p["at"], p["abilities"][0]["charges"]) for p in replay["players"] if p["player_id"] == "kite"]
    assert charges[-1] == ("2026-01-01T12:00:16Z", 1)


@pytest.mark.parametrize("reading", ["absolute", "delta", "supplement"])
@pytest.mark.parametrize("cast_count", [1, 2], ids=["one-undo", "repeated-undos"])
@pytest.mark.parametrize("independent", [-1, 1], ids=["spend", "gain"])
def test_cast_reversal_preserves_independent_charge_at_original_time(starter, reading, cast_count, independent):
    root, envelopes = starter
    start = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-used-ability")
    template = envelopes[start]["events"][0]
    actor, target = template["actor"], template["target"]
    cost = 2 if reading == "supplement" else 1
    initial = (cost + 1) * cast_count
    for env in envelopes[:start]:
        for game in env["events"][0].get("seriesState", {}).get("games", []):
            for team in game.get("teams", []):
                for player in team.get("players", []):
                    if player["id"] == actor["id"]:
                        player["abilities"][0]["charges"] = initial

    frames = []
    supplements = []
    reported = initial
    for index in range(cast_count):
        cast_target = deepcopy(target)
        cast_target["state"]["charges"] = reported - cost
        reported += independent - cost
        inventory = {"abilities": [{"id": target["id"], "charges": reported}]}
        delta = None
        if reading == "delta":
            inventory = {}
            cast_target["stateDelta"] = {"charges": -cost}
            delta = {"abilities": [{"id": target["id"], "charges": independent - cost}]}
        elif reading == "supplement":
            # Only the supplement identifies the cast-specific part of this aggregate reading.
            cast_target["state"]["charges"] = reported
        at = f"2026-01-01T12:00:{14 + index:02}Z"
        frame = observation(at, "player-used-ability", state=inventory, delta=delta, actor=actor, target=cast_target)
        event_id = f"invented-cast-{index}"
        frame["events"][0]["id"] = event_id
        frames.append(frame)
        supplements.append({"game_id": "ascent", "grid_event_id": event_id, "in_grid": True, "charges_consumed": cost})
    if reading == "supplement":
        (root / "val/casts.json").write_text(json.dumps(supplements))

    for index in range(cast_count):
        frames.append(
            observation(
                f"2026-01-01T12:00:{18 + index:02}Z",
                "player-!used-ability",
                actor=actor,
                target=target,
                delta={"abilities": [{"id": target["id"], "charges": cost}]},
            )
        )
    envelopes[start : start + 1] = frames
    write_feed(root, envelopes)
    replay = signed_in_client(root).get(ROUND + "1").json()
    assert all(event["kind"] != "cast" for event in replay["events"])
    samples = [(p["at"], p["abilities"][0]["charges"]) for p in replay["players"] if p["player_id"] == actor["id"]]
    assert samples[1:] == [(frames[i]["occurredAt"], initial + (i + 1) * independent) for i in range(cast_count)]


def test_cast_and_undo_net_readings_keep_unmatched_spend_in_cast_frame(starter):
    root, envelopes = starter
    index = next(i for i, env in enumerate(envelopes) if env["events"][0]["type"] == "player-used-ability")
    at = envelopes[index]["occurredAt"]
    cast = envelopes[index]["events"][0]
    cast["target"]["state"]["charges"] = 0
    cast["seriesState"]["games"][0]["teams"][0]["players"][0]["abilities"][0]["charges"] = 0
    cast["seriesStateDelta"] = observation(at, "test", delta={"abilities": [{"id": "cloudburst", "charges": -2}]})[
        "events"
    ][0]["seriesStateDelta"]
    envelopes.insert(
        index + 1,
        observation(
            "2026-01-01T12:00:18Z",
            "player-!used-ability",
            actor=cast["actor"],
            target=cast["target"],
            delta={"abilities": [{"id": "cloudburst", "charges": 1}]},
        ),
    )
    write_feed(root, envelopes)
    replay = signed_in_client(root).get(ROUND + "1").json()
    samples = [(p["at"], p["abilities"][0]["charges"]) for p in replay["players"] if p["player_id"] == "kite"]
    assert samples[1:] == [(at, 1)]


@pytest.mark.parametrize("bad", [False, -1, 0.25, "5"])
def test_unreadable_buy_amounts_are_missing(starter, bad):
    root, feed = starter
    blue = feed[9]["events"][0]["seriesState"]["games"][0]["teams"][0]
    blue.update(money=bad, loadoutValue=bad)
    blue["players"][0].update(money=bad, loadoutValue=bad, currentArmor=bad, ultimatePoints=bad, currentHealth=bad)
    write_feed(root, feed)
    client = signed_in_client(root)
    buy = client.get(GAME + "/stats/economy").json()["buys"][2]
    for key in ("kind", "credits", "loadout_value"):
        assert buy[key] is None and buy["missing"][key]
    player = buy["players"][0]
    for key in ("credits", "loadout_value", "armor", "ultimate_points"):
        assert player[key] is None and player["missing"][key]
    samples = client.get(ROUND + "2").json()["players"]
    assert all(s["health"] is None for s in samples if s["player_id"] == "kite" and "12:01:35" in s["at"])


@pytest.mark.parametrize("bad", [1, "true", "false"])
def test_only_boolean_true_wins_a_round(starter, bad):
    root, feed = starter
    teams = feed[11]["events"][0]["seriesState"]["games"][0]["segments"][1]["teams"]
    for team in teams:
        team.update(won=False, winType=None)
    teams[1]["won"] = bad
    write_feed(root, feed)
    result = signed_in_client(root).get(GAME).json()["rounds"][1]
    assert result["winner_team_id"] is None and result["score_after"] is None


def test_killer_and_victim_with_same_id_count_as_a_self_kill(starter):
    root, feed = starter
    feed[10]["events"][0]["actor"]["id"] = "kite"
    write_feed(root, feed)
    client = signed_in_client(root)
    assert client.get(ROUND + "2").json()["events"][0]["label"] == "selfkill"
    heat = client.get(GAME + "/stats/heatmap?team_id=blue").json()["teams"][0]
    assert (heat["kills"]["total"], heat["deaths"]["total"]) == (0, 1)
    assert not client.get(GAME + "/stats/duels").json()["pairs"][0]["fights"]


@pytest.mark.parametrize(("charge", "ready", "expected"), [(None, True, True), (None, False, False), (0, True, False)])
def test_replay_uses_recorded_ultimate_readiness_without_a_charge(starter, charge, ready, expected):
    root, feed = starter
    player = feed[9]["events"][0]["seriesState"]["games"][0]["teams"][0]["players"][0]
    player["ultimatePoints"] = 7
    ultimate = {"id": "blade-storm", "ready": ready}
    player["abilities"].append(ultimate)
    if charge is not None:
        ultimate["charges"] = charge
    write_feed(root, feed)
    timers = signed_in_client(root).get(ROUND + "2").json()["abilities"]["ultimates"]
    timer = next(t for t in timers if t["player_id"] == "kite")
    span = next(s for s in timer["spans"] if s["points"] == 7)
    assert span["ready"] is expected
