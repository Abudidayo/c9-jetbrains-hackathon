"""Coach work scenarios with invented games and invented edits only."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from threading import Barrier

import pytest
from auth_helpers import signed_in_client
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE
from scouter.store import CoachStore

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
    for route in (path, STATUS):
        response = api.get(route)
        assert response.status_code == 503
        assert response.json() == {"detail": "The saved work could not be read."}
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

    def write(saved):
        api = client(tmp_path)
        barrier.wait(timeout=10)
        for _ in range(5):
            assert api.put(path, json=saved).status_code == 204

    with ThreadPoolExecutor(max_workers=len(documents)) as pool:
        writes = [pool.submit(write, saved) for saved in documents]
        reader = client(tmp_path)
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
            "view": {"kind": "duel", "row_player_id": "invented-blue-1", "col_player_id": "invented-red-1"},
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
        "utility": {
            "side": "defender",
            "part": "after_plant",
            "team_id": "red",
            "player_id": "invented-red-1",
            "agent": "Sage",
            "ability_id": "invented-ability",
            "place": "named:B Site",
        },
    },
    {
        "kind": "heat_map",
        "region": {"x_min": -10, "y_min": -10, "x_max": 10, "y_max": 10},
        "drawings": [INVENTED_PEN],
        "heatmap": INVENTED_HEAT | {"player_id": None, "rounds": None, "other_games": ["invented.2.ascent"]},
    },
    {"kind": "heat_player", "heatmap": INVENTED_HEAT | {"kind": "deaths", "part": "before_plant"}},
    {"kind": "duel", "row_player_id": "invented-blue-1", "col_player_id": "invented-red-1"},
    {"kind": "economy_team", "team_id": "red", "round_number": 13},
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
        {"kind": "heat_player", "heatmap": INVENTED_HEAT | {"player_id": None}},
        {"kind": "heat_map", "region": None, "drawings": [], "heatmap": INVENTED_HEAT | {"side": None}},
        {"kind": "heat_map", "region": None, "drawings": [], "heatmap": INVENTED_HEAT | {"rounds": [0]}},
        {"kind": "duel", "row_player_id": "", "col_player_id": "invented-red-1"},
        {"kind": "economy_team", "team_id": "red", "round_number": 1, "loadout_value": 800},
    ],
)
def test_snapshots_keep_where_they_came_from_and_nothing_counted(tmp_path, view):
    api = client(tmp_path)
    path = f"{WORK}/evaluation"
    saved = document({"title": "Invented", "blocks": [snapshot(EVERY_VIEW[0])]}, status="In progress")
    assert api.put(path, json=saved).status_code == 204
    assert api.put(path, json=saved | {"content": {"title": "Invented", "blocks": [snapshot(view)]}}).status_code == 422
    assert api.get(path).json() == saved
