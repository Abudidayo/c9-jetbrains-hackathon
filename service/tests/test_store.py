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
from scouter.store import CoachStore, work_router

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
        },
        {"id": "b-homie", "kind": "little_homie", "text": "Invented text little homie wrote."},
    ],
}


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
