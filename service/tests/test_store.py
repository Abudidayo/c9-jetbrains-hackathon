"""Coach work scenarios with invented games and invented edits only."""

import json
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from threading import Barrier

import pytest
from auth_helpers import signed_in_client
from fastapi import FastAPI
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE
from scouter.store import TOO_MUCH_DRAWING, CoachStore, work_router

GAME_ID = "practice.1.ascent"
WORK = f"/work/games/{GAME_ID}"
STATUS = "/work/evaluation-statuses"
TEAM = "/work/my-team"
EMPTY = {"title": "", "blocks": []}
EDITS = {
    "drawings": {"markers": [{"text": "Practice spot"}], "lines": []},
    "evaluation": {
        "title": "Invented practice review",
        "blocks": [{"id": "invented-heading", "kind": "heading", "text": "Practice review"}],
    },
    "questions": ["What happened in the practice round?"],
}


def client(root):
    return signed_in_client(SAMPLE, root)


def document(content, **fields):
    return {"schema_version": 1, "updated_at": "2026-01-01T12:00:00Z", "content": content, **fields}


def test_hosted_visitors_cannot_read_or_change_existing_coach_work(tmp_path):
    root = tmp_path / "invented-coach-work"
    local = client(root)
    saved_team = {"team_id": "practice-blue"}
    assert local.put(TEAM, json=saved_team).status_code == 204
    saved_documents = {
        f"{WORK}/{name}": document(content, **({"status": "Done"} if name == "evaluation" else {}))
        for name, content in EDITS.items()
    }
    for path, saved in saved_documents.items():
        assert local.put(path, json=saved).status_code == 204

    first = TestClient(create_app(store_dir=root, hosted=True), base_url="http://127.0.0.1")
    second = TestClient(first.app, base_url="http://127.0.0.1")
    assert first.put(TEAM, json={"team_id": "practice-red"}).status_code == 404
    for path, saved in saved_documents.items():
        assert first.put(path, json=saved | {"content": "Another invented edit"}).status_code == 404
    assert first.delete(WORK).status_code == 404
    for path in (TEAM, STATUS, *saved_documents):
        assert second.get(path).status_code == 404
    assert all(not path.startswith("/work/") for path in first.get("/openapi.json").json()["paths"])

    assert local.get(TEAM).json() == saved_team
    assert local.get(STATUS).json() == {GAME_ID: "Done"}
    for path, saved in saved_documents.items():
        assert local.get(path).json() == saved


def test_work_survives_restart_and_overwrite(tmp_path, monkeypatch):
    monkeypatch.setenv("SCOUTER_STORE_DIR", str(tmp_path))
    first = client(None)
    assert first.get(TEAM).status_code == 404
    assert first.get(STATUS).json() == {GAME_ID: "Not started"}
    assert first.put(TEAM, json={"team_id": "practice-blue"}).status_code == 204
    expected = {}
    for name, content in EDITS.items():
        path = f"{WORK}/{name}"
        assert first.get(path).status_code == 404
        expected[path] = document(content, **({"status": "In progress"} if name == "evaluation" else {}))
        assert first.put(path, json=expected[path]).status_code == 204

    restarted = client(None)
    assert restarted.get(TEAM).json() == {"team_id": "practice-blue"}
    assert restarted.get(STATUS).json() == {GAME_ID: "In progress"}
    for path, saved in expected.items():
        assert restarted.get(path).json() == saved
    final = document({"title": "", "blocks": []}, status="Done", schema_version=2)
    assert restarted.put(f"{WORK}/evaluation", json=final).status_code == 204
    assert restarted.put(TEAM, json={"team_id": "practice-red"}).status_code == 204
    assert first.get(TEAM).json() == {"team_id": "practice-red"}
    assert first.get(f"{WORK}/evaluation").json() == final
    assert first.get(STATUS).json() == {GAME_ID: "Done"}
    assert first.get(f"{WORK}/drawings").json() == expected[f"{WORK}/drawings"]


def test_drawings_conditionally_replace_the_version_read(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/drawings"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "drawings.json"
    first = document(["Invented line"])
    second = document(["Invented line", "Invented circle"])
    # The web app tells this answer from other 404s by its detail.
    missing = api.get(path)
    assert (missing.status_code, missing.json()) == (404, {"detail": "No saved work here yet."})
    assert api.put(path, json=first, headers={"If-None-Match": "*"}).status_code == 204

    response = api.get(path)
    assert response.json() == first
    tag = response.headers["ETag"]
    assert tag == f'"{sha256(on_disk.read_bytes()).hexdigest()}"'
    assert api.put(path, json=second, headers={"If-Match": tag}).status_code == 204
    current = on_disk.read_bytes()
    assert api.get(path).headers["ETag"] != tag

    for headers in ({"If-Match": tag}, {"If-None-Match": "*"}):
        stale = api.put(path, json=first, headers=headers)
        assert stale.status_code == 412
        assert stale.json() == {"detail": "The saved drawings changed before this save."}
        assert on_disk.read_bytes() == current
    assert api.get(path).json() == second

    assert api.put(path, json=first).status_code == 204
    assert api.get(path).json() == first


def test_remove_only_this_games_work_and_allow_retry(tmp_path):
    api = client(tmp_path)
    other = "/work/games/another-invented-game"
    assert api.delete(WORK).status_code == 204
    assert api.put(TEAM, json={"team_id": "practice-blue"}).status_code == 204
    for name, content in EDITS.items():
        saved = document(content, **({"status": "Done"} if name == "evaluation" else {}))
        for game in (WORK, other):
            assert api.put(f"{game}/{name}", json=saved).status_code == 204
    assert api.delete(WORK).status_code == 204
    assert api.delete(WORK).status_code == 204
    for name in EDITS:
        assert api.get(f"{WORK}/{name}").status_code == 404
        assert api.get(f"{other}/{name}").status_code == 200
    assert api.get(TEAM).json() == {"team_id": "practice-blue"}
    assert api.get(STATUS).json() == {GAME_ID: "Not started"}
    assert api.get("/games").json()["games"][0]["id"] == GAME_ID


@pytest.mark.parametrize(
    "edit",
    [
        {"schema_version": 0},
        {"schema_version": True},
        {"updated_at": "yesterday"},
        {"updated_at": "2026-01-01T12:00:00"},
        {"status": "Almost there"},
        {"extra_field": "mistake"},
    ],
)
def test_bad_autosave_preserves_previous_evaluation(tmp_path, edit):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    saved = document(EMPTY, status="Not started")
    assert api.put(path, json=saved).status_code == 204
    assert api.put(path, json=saved | edit).status_code == 422
    assert api.get(path).json() == saved


@pytest.mark.parametrize("broken", [b'{"incomplete":', b'{"content":"no envelope"}'])
def test_corrupt_evaluation_is_reported_and_can_be_removed(tmp_path, broken):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    assert api.put(path, json=document(EMPTY, status="Done")).status_code == 204
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.write_bytes(broken)
    response = api.get(path)
    assert response.status_code == 503
    assert response.json() == {"detail": "The saved work could not be read."}
    # Only this game's status is unavailable; the list itself still answers.
    assert api.get(STATUS).json() == {GAME_ID: None}
    assert on_disk.read_bytes() == broken
    assert api.get("/games").status_code == 200
    assert api.delete(WORK).status_code == 204
    assert api.get(STATUS).json() == {GAME_ID: "Not started"}


def test_failed_replacement_preserves_previous_save_and_cleans_temp_file(tmp_path, monkeypatch):
    api = client(tmp_path)
    assert api.put(TEAM, json={"team_id": "practice-blue"}).status_code == 204

    def fail_replace(source, destination):
        raise OSError("invented disk failure")

    monkeypatch.setattr("scouter.store.os.replace", fail_replace)
    assert api.put(TEAM, json={"team_id": "practice-red"}).status_code == 503
    assert api.get(TEAM).json() == {"team_id": "practice-blue"}
    assert {path.name for path in tmp_path.iterdir()} == {"my-team.json", "sessions.json"}


def test_concurrent_independent_writers_and_reader_see_whole_documents(tmp_path):
    path = f"{WORK}/drawings"
    documents = [document([str(index) * 16_384]) for index in range(4)]
    assert client(tmp_path).put(path, json=documents[0]).status_code == 204
    barrier = Barrier(len(documents) + 1)
    # Each writer has its own app, built here: FastAPI hides a pydantic warning while it builds an app with
    # warnings.catch_warnings(), which is not thread-safe, so building apps in the threads made the test flaky.
    writers = [client(tmp_path) for _ in documents]
    reader = client(tmp_path)

    def write(api, saved):
        barrier.wait(timeout=10)
        for _ in range(5):
            assert api.put(path, json=saved).status_code == 204

    with ThreadPoolExecutor(max_workers=len(documents)) as pool:
        writes = [pool.submit(write, api, saved) for api, saved in zip(writers, documents, strict=True)]
        barrier.wait(timeout=10)
        for _ in range(10):
            assert reader.get(path).json() in documents
        for future in writes:
            future.result()
    assert client(tmp_path).get(path).json() in documents


# An invented write-up with one block of each kind, in the order the coach set them.
EVERY_KIND = {
    "title": "Invented practice review - Ascent",
    "blocks": [
        {"id": "b-heading", "kind": "heading", "text": "How the invented red team holds B"},
        {"id": "b-text", "kind": "text", "text": "Invented notes.\nA second line, kept as written."},
        {
            "id": "b-snapshot",
            "kind": "snapshot",
            "title": "Invented snapshot",
            "note": "An invented note on the snapshot.",
            "note_by_little_homie": True,
            "view": {
                "kind": "duel",
                "row_player_id": "invented-blue-1",
                "col_player_id": "invented-red-1",
                "moment": None,
            },
        },
        {"id": "b-homie", "kind": "little_homie", "text": "Invented text little homie wrote."},
    ],
}

INVENTED_PEN = {
    "id": "invented-pen",
    "kind": "Pen",
    "colour": "Red",
    "size": "Medium",
    "points": [{"x": 1200.5, "y": -300}, {"x": 1400, "y": -250.25}],
}
INVENTED_HEAT = {
    "team_id": "blue",
    "player_id": "invented-blue-1",
    "side": "attacker",
    "part": None,
    "kind": "positions",
    "rounds": [1, 2],
    "other_games": [],
}
INVENTED_UTILITY = {
    "side": "defender",
    "part": "after_plant",
    "team_id": "red",
    "player_id": "invented-red-1",
    "agent": "Sage",
    "ability_id": "invented-ability",
    "place": "named:B Site",
}
# One snapshot of every kind the camera takes, each with only where it came from.
EVERY_VIEW = [
    {
        "kind": "replay_map",
        "round_number": 2,
        "seconds": 31.5,
        "region": {"x_min": 1000, "y_min": -500, "x_max": 2500.5, "y_max": 400},
        "drawings": [INVENTED_PEN],
    },
    {"kind": "replay_map", "round_number": 1, "seconds": 0, "region": None, "drawings": []},
    {
        "kind": "utility_map",
        "region": None,
        "drawings": [],
        "utility": INVENTED_UTILITY,
        "moment": {"round_number": 12, "seconds": 30},
    },
    {
        "kind": "heat_map",
        "region": {"x_min": -10, "y_min": -10, "x_max": 10, "y_max": 10},
        "drawings": [INVENTED_PEN],
        "heatmap": INVENTED_HEAT | {"player_id": None, "rounds": None, "other_games": ["invented.2.ascent"]},
        "moment": None,
    },
    {
        "kind": "heat_player",
        "heatmap": INVENTED_HEAT | {"kind": "deaths", "part": "before_plant"},
        "moment": {"round_number": 3, "seconds": 0},
    },
    {
        "kind": "duel",
        "row_player_id": "invented-blue-1",
        "col_player_id": "invented-red-1",
        "moment": {"round_number": 1, "seconds": 12.5},
    },
    {"kind": "economy_team", "team_id": "red", "round_number": 13, "moment": {"round_number": 13, "seconds": 30}},
    {
        "kind": "stats_map",
        "region": {"x_min": -10, "y_min": -10, "x_max": 10, "y_max": 10},
        "drawings": [INVENTED_PEN],
        "stats": "economy",
        "pair": None,
        "moment": {"round_number": 4, "seconds": 20},
    },
    {
        "kind": "stats_map",
        "region": None,
        "drawings": [],
        "stats": "duels",
        "pair": {"row_player_id": "invented-blue-1", "col_player_id": "invented-red-1"},
        "moment": None,
    },
    # The panels beside the map, each taken whole.
    {"kind": "utility_choice", "utility": INVENTED_UTILITY, "moment": {"round_number": 12, "seconds": 30}},
    {"kind": "utility_places", "utility": INVENTED_UTILITY | {"place": None}, "moment": None},
    {"kind": "duels_table", "moment": {"round_number": 2, "seconds": 0}},
    {"kind": "economy_chart", "moment": {"round_number": 13, "seconds": 0}},
    {
        "kind": "economy_player",
        "team_id": "red",
        "player_id": "invented-red-1",
        "round_number": 13,
        "moment": {"round_number": 13, "seconds": 0},
    },
    {"kind": "heat_players", "heatmap": INVENTED_HEAT | {"player_id": None}, "moment": None},
    {"kind": "heat_notes", "heatmap": INVENTED_HEAT, "moment": {"round_number": 3, "seconds": 0}},
    {"kind": "round_team", "team_id": "blue", "round_number": 2, "seconds": 31.5},
]


def test_evaluation_blocks_come_back_in_order_after_a_restart(tmp_path):
    path = f"{WORK}/evaluation"
    saved = document(EVERY_KIND, status="In progress")
    assert client(tmp_path).put(path, json=saved).status_code == 204

    restarted = client(tmp_path)
    assert restarted.get(path).json() == saved
    reordered = EVERY_KIND | {"blocks": EVERY_KIND["blocks"][::-1]}
    assert restarted.put(path, json=saved | {"content": reordered}).status_code == 204
    assert client(tmp_path).get(path).json()["content"]["blocks"] == EVERY_KIND["blocks"][::-1]
    assert client(tmp_path).get(STATUS).json() == {GAME_ID: "In progress"}


@pytest.mark.parametrize(
    "content",
    [
        ["Invented text with no blocks"],
        {"blocks": []},
        {"title": "Invented", "blocks": [{"id": "b1", "kind": "picture", "text": "Not a kind of block"}]},
        {"title": "Invented", "blocks": [{"id": "b1", "kind": "heading"}]},
        {"title": "Invented", "blocks": [{"id": "", "kind": "heading", "text": "No ID"}]},
        {"title": "Invented", "blocks": [{"id": "b1", "kind": "text", "text": "Invented", "colour": "red"}]},
        {
            "title": "Invented",
            "blocks": [{"id": "b1", "kind": "snapshot", "title": "Invented", "note": ""}],
        },
        {
            "title": "Invented",
            "blocks": [
                {"id": "b1", "kind": "snapshot", "title": "Invented", "note": "", "note_by_little_homie": False}
            ],
        },
        {
            "title": "Invented",
            "blocks": [
                {"id": "b1", "kind": "heading", "text": "Invented"},
                {"id": "b1", "kind": "text", "text": "The same ID twice"},
            ],
        },
    ],
)
def test_evaluation_refuses_blocks_it_cannot_show(tmp_path, content):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    saved = document(EVERY_KIND, status="Done")
    assert api.put(path, json=saved).status_code == 204
    assert api.put(path, json=saved | {"content": content}).status_code == 422
    assert api.get(path).json() == saved


def snapshot(view, block_id="b-camera"):
    return {
        "id": block_id,
        "kind": "snapshot",
        "title": "Invented snapshot",
        "note": "",
        "note_by_little_homie": False,
        "view": view,
    }


def test_snapshots_of_every_kind_come_back_after_a_restart(tmp_path):
    path = f"{WORK}/evaluation"
    blocks = [snapshot(view, f"b{index}") for index, view in enumerate(EVERY_VIEW)]
    saved = document({"title": "Invented snapshots", "blocks": blocks}, status="In progress")
    assert client(tmp_path).put(path, json=saved).status_code == 204

    assert client(tmp_path).get(path).json() == saved


@pytest.mark.parametrize(
    "view",
    [
        {"kind": "screenshot", "png": "aW52ZW50ZWQ="},
        {"kind": "replay_map", "round_number": 1, "seconds": 0, "drawings": []},
        {"kind": "replay_map", "round_number": 0, "seconds": 0, "region": None, "drawings": []},
        {"kind": "replay_map", "round_number": 1, "seconds": -1, "region": None, "drawings": []},
        {
            "kind": "replay_map",
            "round_number": 1,
            "seconds": 0,
            "region": {"x_min": 10, "y_min": 0, "x_max": 10, "y_max": 5},
            "drawings": [],
        },
        {
            "kind": "replay_map",
            "round_number": 1,
            "seconds": 0,
            "region": None,
            "drawings": [],
            "players": [{"x": 1, "y": 2}],
        },
        {"kind": "heat_player", "heatmap": INVENTED_HEAT | {"player_id": None}, "moment": None},
        {"kind": "heat_map", "region": None, "drawings": [], "heatmap": INVENTED_HEAT | {"side": None}, "moment": None},
        {
            "kind": "heat_map",
            "region": None,
            "drawings": [],
            "heatmap": INVENTED_HEAT | {"rounds": [0]},
            "moment": None,
        },
        # The round bar's place is kept with the tabs that show it, and only a real round and moment.
        {"kind": "heat_map", "region": None, "drawings": [], "heatmap": INVENTED_HEAT},
        {"kind": "utility_map", "region": None, "drawings": [], "utility": INVENTED_UTILITY},
        {"kind": "heat_player", "heatmap": INVENTED_HEAT},
        {"kind": "duel", "row_player_id": "a", "col_player_id": "b"},
        {"kind": "duel", "row_player_id": "a", "col_player_id": "b", "moment": {"round_number": 0, "seconds": 0}},
        {"kind": "duel", "row_player_id": "a", "col_player_id": "b", "moment": {"round_number": 1, "seconds": -1}},
        {"kind": "duel", "row_player_id": "", "col_player_id": "invented-red-1", "moment": None},
        {"kind": "economy_team", "team_id": "red", "round_number": 1, "moment": None, "loadout_value": 800},
        {"kind": "economy_team", "team_id": "red", "round_number": 1},
        # The Stats map shows a Duels cell's fights, or the kills of the round bar's round on Economy.
        {"kind": "stats_map", "region": None, "drawings": [], "stats": "duels", "pair": None, "moment": None},
        {
            "kind": "stats_map",
            "region": None,
            "drawings": [],
            "stats": "economy",
            "pair": None,
            "moment": None,
        },
        {
            "kind": "stats_map",
            "region": None,
            "drawings": [],
            "stats": "economy",
            "pair": {"row_player_id": "a", "col_player_id": "b"},
            "moment": {"round_number": 1, "seconds": 0},
        },
        {
            "kind": "stats_map",
            "region": None,
            "drawings": [],
            "stats": "heatmap",
            "pair": None,
            "moment": {"round_number": 1, "seconds": 0},
        },
        {
            "kind": "stats_map",
            "region": None,
            "drawings": [],
            "stats": "economy",
            "pair": None,
            "moment": {"round_number": 1, "seconds": 0},
            "kills": [{"x": 1, "y": 2}],
        },
        # A panel taken whole keeps the choices on screen and where the round bar was, never what it counted.
        {"kind": "utility_choice", "utility": INVENTED_UTILITY},
        {"kind": "utility_places", "utility": INVENTED_UTILITY | {"side": "both"}, "moment": None},
        {"kind": "utility_places", "moment": None},
        {"kind": "duels_table", "moment": None, "pair": {"row_player_id": "a", "col_player_id": "b"}},
        {"kind": "duels_table"},
        {"kind": "economy_chart", "moment": None, "rounds": [{"round_number": 1, "loadout_value": 800}]},
        {"kind": "economy_player", "team_id": "red", "round_number": 1, "moment": None},
        {"kind": "economy_player", "team_id": "red", "player_id": "", "round_number": 1, "moment": None},
        {
            "kind": "economy_player",
            "team_id": "red",
            "player_id": "invented-red-1",
            "round_number": 1,
            "moment": None,
            "credits": 900,
        },
        {"kind": "heat_players", "heatmap": INVENTED_HEAT | {"kind": "assists"}, "moment": None},
        {"kind": "heat_players", "heatmap": INVENTED_HEAT, "moment": None, "totals": [9]},
        {"kind": "heat_notes", "moment": None},
        {"kind": "round_team", "team_id": "blue", "round_number": 0, "seconds": 0},
        {"kind": "round_team", "team_id": "blue", "round_number": 1},
        {"kind": "round_team", "team_id": "blue", "round_number": 1, "seconds": 0, "alive": 5},
    ],
)
def test_snapshots_keep_where_they_came_from_and_nothing_counted(tmp_path, view):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    saved = document({"title": "Invented", "blocks": [snapshot(EVERY_VIEW[0])]}, status="In progress")
    assert api.put(path, json=saved).status_code == 204
    assert api.put(path, json=saved | {"content": {"title": "Invented", "blocks": [snapshot(view)]}}).status_code == 422
    assert api.get(path).json() == saved


def test_a_snapshot_saved_before_the_camera_kept_its_view_leaves_the_evaluation_readable(tmp_path):
    """The previous API kept a snapshot without a view. It, and a view this version can't read, open with no picture;
    the rest of the evaluation is never hidden by them."""
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    earlier = {"id": "b-earlier", "kind": "snapshot", "title": "Invented", "note": "Kept"}
    earlier |= {"note_by_little_homie": False}
    unreadable = earlier | {"id": "b-unreadable", "view": {"kind": "screenshot", "png": "aW52ZW50ZWQ="}}
    text = {"id": "b-text", "kind": "text", "text": "Invented notes."}
    # An Economy snapshot from before it kept the moment keeps its picture, and opens at the round's start.
    economy = earlier | {"id": "b-economy", "view": {"kind": "economy_team", "team_id": "red", "round_number": 2}}
    content = {"title": "Invented", "blocks": [earlier, text, unreadable, economy]}
    on_disk.write_text(json.dumps(document(content, status="Done")))

    assert api.get(STATUS).json() == {GAME_ID: "Done"}
    read = api.get(path)
    assert read.status_code == 200
    assert read.json()["content"]["blocks"] == [
        earlier | {"view": None},
        text,
        unreadable | {"view": None},
        economy | {"view": economy["view"] | {"moment": None}},
    ]
    # Saved back as read, it keeps the note and still has no picture.
    assert api.put(path, json=read.json()).status_code == 204
    assert api.get(path).json() == read.json()


# An evaluation as the API took it before D-036: `content` was a list the web app chose, as in the old example.
EARLIER = document(
    [{"heading": "Invented practice review"}, {"text": "Invented notes."}, "Invented line", {"colour": "red"}, None],
    status="Done",
)


def test_an_evaluation_saved_in_the_earlier_shape_is_read_as_blocks(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    on_disk.write_text(json.dumps(EARLIER))

    assert api.get(STATUS).json() == {GAME_ID: "Done"}
    read = api.get(path)
    assert read.status_code == 200
    assert read.json() == EARLIER | {
        "content": {
            # The earlier shape had no title, and the service never makes one up from the match.
            "title": "",
            "blocks": [
                {"id": "earlier-1", "kind": "heading", "text": "Invented practice review"},
                {"id": "earlier-2", "kind": "text", "text": "Invented notes."},
                {"id": "earlier-3", "kind": "text", "text": "Invented line"},
                {"id": "earlier-4", "kind": "text", "text": '{"colour": "red"}'},
            ],
        }
    }
    # The next save writes the new shape, and it reads back as saved.
    assert api.put(path, json=read.json()).status_code == 204
    assert api.get(path).json() == read.json()


def test_one_unreadable_evaluation_leaves_the_other_statuses(tmp_path):
    store = CoachStore(tmp_path)
    games = ["invented-a", "invented-b", "invented-c"]
    app = FastAPI()
    app.include_router(work_router(store, lambda: games))
    api = TestClient(app)
    assert api.put("/work/games/invented-a/evaluation", json=document(EMPTY, status="Done")).status_code == 204
    broken = store.game_dir("invented-b") / "evaluation.json"
    broken.parent.mkdir(parents=True)
    broken.write_bytes(b'{"content": {"title": "Invented", "blocks": "not blocks"}}')

    assert api.get(STATUS).json() == {"invented-a": "Done", "invented-b": None, "invented-c": "Not started"}
    assert api.get("/work/games/invented-b/evaluation").status_code == 503
    assert api.get("/work/games/invented-a/evaluation").status_code == 200


def test_an_earlier_evaluation_over_todays_limits_still_opens(tmp_path):
    """Saves from before the limits open as they are, so the coach can shorten them. A save still has to fit."""
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    long_note = "x" * 20_001
    on_disk.write_text(json.dumps(document([long_note] + ["Invented line"] * 500, status="Done")))

    assert api.get(STATUS).json() == {GAME_ID: "Done"}
    read = api.get(path)
    assert read.status_code == 200
    blocks = read.json()["content"]["blocks"]
    assert len(blocks) == 501
    assert blocks[0]["text"] == long_note
    assert api.put(path, json=read.json()).status_code == 422

    shortened = read.json()
    shortened["content"]["blocks"] = [{"id": "earlier-1", "kind": "text", "text": "Shorter invented note."}]
    assert api.put(path, json=shortened).status_code == 204
    assert api.get(path).json() == shortened


def test_an_evaluation_saved_over_todays_limits_still_opens(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    content = {"title": "t" * 20_001, "blocks": [{"id": "b1", "kind": "text", "text": "x" * 20_001}]}
    on_disk.write_text(json.dumps(document(content, status="In progress")))

    read = api.get(path)
    assert read.status_code == 200
    assert read.json()["content"] == content


def test_an_evaluation_save_only_replaces_the_version_it_was_made_from(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    first = document(EDITS["evaluation"], status="In progress")

    created = api.put(path, json=first, headers={"If-None-Match": "*"})
    assert created.status_code == 204
    tag = created.headers["ETag"]
    assert api.put(path, json=first, headers={"If-None-Match": "*"}).status_code == 412

    read = api.get(path)
    assert read.headers["ETag"] == tag
    done = first | {"status": "Done"}
    saved = api.put(path, json=done, headers={"If-Match": tag})
    assert saved.status_code == 204
    assert saved.headers["ETag"] != tag

    # A second tab still holding the first version can't overwrite the status chosen in the first.
    stale = api.put(path, json=first | {"content": EMPTY}, headers={"If-Match": tag})
    assert stale.status_code == 412
    assert stale.json() == {"detail": "The saved evaluation changed before this save."}
    assert api.get(path).json() == done
    assert api.get(path).headers["ETag"] == saved.headers["ETag"]


def long_pen(points):
    """An invented pen line with this many points."""
    return INVENTED_PEN | {"id": "invented-long-pen", "points": [{"x": index, "y": -index} for index in range(points)]}


def test_a_snapshot_with_more_drawing_than_one_keeps_is_refused_in_plain_words(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    view = {"kind": "replay_map", "round_number": 1, "seconds": 0, "region": None, "drawings": [long_pen(12_000)]}
    answer = api.put(path, json=document({"title": "Invented", "blocks": [snapshot(view)]}, status="In progress"))
    assert answer.status_code == 422
    assert answer.json() == {"detail": TOO_MUCH_DRAWING}
    # Up to the limit, it is kept.
    view["drawings"] = [long_pen(1_000)]
    assert (
        api.put(
            path, json=document({"title": "Invented", "blocks": [snapshot(view)]}, status="In progress")
        ).status_code
        == 204
    )


def test_a_snapshot_saved_over_the_drawing_limit_still_opens_and_saves_as_it_is(tmp_path):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    view = {
        "kind": "heat_map",
        "region": None,
        "drawings": [long_pen(12_000)],
        "heatmap": INVENTED_HEAT,
        "moment": None,
    }
    saved = document({"title": "Invented", "blocks": [snapshot(view)]}, status="In progress")
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    on_disk.write_text(json.dumps(saved))

    read = api.get(path)
    assert read.status_code == 200
    assert read.json() == saved
    # The coach edits the rest of the evaluation: the old snapshot is saved again as it is.
    edited = read.json() | {"content": {"title": "Invented, edited", "blocks": saved["content"]["blocks"]}}
    assert api.put(path, json=edited, headers={"If-Match": read.headers["ETag"]}).status_code == 204
    # A new snapshot over the limit is still refused, and so is the old one with more drawing added.
    again = api.get(path)
    grown = {**view, "drawings": [long_pen(12_001)]}
    blocks = [snapshot(view), snapshot(grown, "b-new")]
    answer = api.put(
        path,
        json=edited | {"content": {"title": "Invented", "blocks": blocks}},
        headers={"If-Match": again.headers["ETag"]},
    )
    assert answer.status_code == 422
    assert answer.json() == {"detail": TOO_MUCH_DRAWING}


# What the first camera (82066ac5) saved: the views it had, none of them with the round bar's moment.
FIRST_CAMERA_VIEWS = [
    {"kind": "replay_map", "round_number": 4, "seconds": 12.5, "region": None, "drawings": [INVENTED_PEN]},
    {
        "kind": "utility_map",
        "region": {"x_min": 0, "y_min": -10, "x_max": 20, "y_max": 0},
        "drawings": [INVENTED_PEN],
        "utility": INVENTED_UTILITY,
    },
    {"kind": "heat_map", "region": None, "drawings": [INVENTED_PEN], "heatmap": INVENTED_HEAT},
    {"kind": "heat_player", "heatmap": INVENTED_HEAT},
    {"kind": "duel", "row_player_id": "invented-blue-1", "col_player_id": "invented-red-1"},
    {"kind": "economy_team", "team_id": "red", "round_number": 2},
]


def test_snapshots_of_the_first_camera_keep_their_picture_and_choices_when_edited(tmp_path):
    """The first camera kept no moment for its views. Each keeps its picture, opens with no moment, and an edit of the
    rest of the evaluation saves it back with its filters, players and drawings."""
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    blocks = [snapshot(view, f"b-first-{index}") for index, view in enumerate(FIRST_CAMERA_VIEWS)]
    on_disk.write_text(json.dumps(document({"title": "Invented", "blocks": blocks}, status="In progress")))

    read = api.get(path)
    assert read.status_code == 200
    expected = [
        block | {"view": block["view"] if block["view"]["kind"] == "replay_map" else block["view"] | {"moment": None}}
        for block in blocks
    ]
    assert read.json()["content"]["blocks"] == expected
    edited = read.json() | {"content": {"title": "Invented, edited", "blocks": read.json()["content"]["blocks"]}}
    assert api.put(path, json=edited, headers={"If-Match": read.headers["ETag"]}).status_code == 204
    assert api.get(path).json()["content"]["blocks"] == expected


def many_pens(strokes, points):
    return [long_pen(points) | {"id": f"invented-pen-{index}"} for index in range(strokes)]


def test_an_old_snapshot_with_a_lot_of_ink_leaves_the_evaluation_editable(tmp_path):
    """300 pen lines of 112 points are over both of a snapshot's limits today. Saved before them, the snapshot is saved
    again as it is; new ink over either limit is still refused."""
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    view = {"kind": "replay_map", "round_number": 1, "seconds": 0, "region": None, "drawings": many_pens(300, 112)}
    blocks = [snapshot(view), {"id": "b-text", "kind": "text", "text": "Invented paragraph."}]
    saved = document({"title": "Invented", "blocks": blocks}, status="In progress")
    on_disk = CoachStore(tmp_path).game_dir(GAME_ID) / "evaluation.json"
    on_disk.parent.mkdir(parents=True)
    on_disk.write_text(json.dumps(saved))

    read = api.get(path)
    assert read.json() == saved
    title = read.json() | {"content": {"title": "Invented, edited", "blocks": blocks}}
    assert api.put(path, json=title, headers={"If-Match": read.headers["ETag"]}).status_code == 204
    again = api.get(path)
    text = blocks[1] | {"text": "Invented paragraph, edited."}
    paragraph = title | {"content": {"title": "Invented, edited", "blocks": [blocks[0], text]}}
    assert api.put(path, json=paragraph, headers={"If-Match": again.headers["ETag"]}).status_code == 204
    assert api.get(path).json() == paragraph

    # The same ink as a new snapshot, or one more line on the old one, is refused.
    latest = api.get(path)
    for changed in (
        [blocks[0], text, snapshot(view, "b-new")],
        [snapshot(view | {"drawings": view["drawings"] + [INVENTED_PEN]}), text],
    ):
        answer = api.put(
            path,
            json=paragraph | {"content": {"title": "Invented", "blocks": changed}},
            headers={"If-Match": latest.headers["ETag"]},
        )
        assert answer.status_code == 422
    assert api.get(path).json() == paragraph
