import csv
import errno
import json
import os
import shutil
import sys
from compression import zstd
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import pytest
from auth_helpers import signed_in_client

from scouter import feed, library
from scouter.catalog import SAMPLE
from scouter.library import Candidate, default_library, folder_name

ORIGINAL = "practice.1.ascent"
ADDED = "another-drill.1.ascent"


def copy_legacy_sample(destination):
    folder = shutil.copytree(SAMPLE, destination)
    index = folder / "meta/games.csv"
    # Older copies of the sample predate the source column.
    with index.open(newline="") as stream:
        reader = csv.DictReader(stream)
        fields = [name for name in reader.fieldnames if name != "source"]
        rows = list(reader)
    with index.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fields, extrasaction="ignore", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return folder


def copy_local_game(destination, series="another-drill"):
    """Use a distinct series ID when a fixture stands in for a local game."""
    folder = copy_legacy_sample(destination)
    for index in (folder / "meta/games.csv", folder / "val/series.csv"):
        index.write_text(index.read_text().replace("practice,", f"{series},"))
    return folder


@pytest.fixture
def pick(tmp_path):
    return copy_local_game(tmp_path / "chosen")


@pytest.fixture
def client(tmp_path):
    return signed_in_client(SAMPLE, library_dir=tmp_path / "added-games")


def start(client, path, **selection):
    response = client.post("/library/imports", json={"path": str(path), **selection})
    assert response.status_code == 202
    job = response.json()
    assert job["status"] == "checking"
    return client.get("/library/imports/" + job["job_id"]).json()


def check(client, path, **selection):
    response = client.post("/library/check", json={"path": str(path), **selection})
    assert response.status_code == 200
    return response.json()


def test_check_returns_the_single_game_card_before_and_after_add(client, pick):
    result = check(client, pick)
    assert result["readable"] and not result["already_in_library"]
    assert result["game"]["id"] == result["game_id"] == ADDED
    assert result["library_copy_problem"] is None
    assert result["choices"] == []

    assert start(client, pick)["status"] == "done"
    duplicate = check(client, pick)
    added = client.get("/games/" + ADDED).json()["game"]
    assert duplicate["already_in_library"]
    assert duplicate["library_copy_problem"] is None
    assert duplicate["game"] == added
    assert result["game"] == {**added, "added": False}


def test_check_returns_saved_game_details_after_source_stage_changes(client, pick):
    assert start(client, pick)["status"] == "done"
    series = pick / "val/series.csv"
    series.write_text(series.read_text().replace("Two-round drill", "Invented playoffs"))

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["game"]["stage"] == "Two-round drill"
    assert result["game"] == client.get("/games/" + ADDED).json()["game"]

    games = pick / "meta/games.csv"
    row = games.read_text().splitlines()[1]
    with games.open("a") as stream:
        stream.write(row.replace(",ascent,", ",other,") + "\n")
    existing, other = check(client, pick)["choices"]
    assert existing["game"] == result["game"]
    assert other["game"]["stage"] == "Invented playoffs"


def test_add_reopen_remove_and_readd(client, pick, tmp_path):
    feed = pick / "val/practice.json"
    assert check(client, feed)["readable"]
    assert start(client, feed)["status"] == "done"
    assert check(client, pick)["already_in_library"]
    duplicate = start(client, pick)
    assert duplicate["status"] == "done" and "already" in duplicate["message"]
    assert len(list((tmp_path / "added-games").iterdir())) == 1

    feed.rename(pick / "moved")
    restarted = signed_in_client(SAMPLE, library_dir=tmp_path / "added-games")
    assert {g["id"]: g["added"] for g in restarted.get("/games").json()["games"]} == {ORIGINAL: False, ADDED: True}
    detail = restarted.get("/games/" + ADDED).json()
    assert detail["game"]["added"] and len(detail["rounds"]) == 2
    cast = restarted.get(f"/games/{ADDED}/rounds/1").json()["events"][0]
    assert cast["position_source"] == "supplement"

    assert client.get("/games/" + ADDED).status_code == 200
    assert client.delete("/library/games/" + ADDED).status_code == 204
    assert not list((tmp_path / "added-games").iterdir())
    assert client.get("/games/" + ADDED).status_code == 404
    assert client.get(f"/games/{ADDED}/rounds/1").status_code == 404
    assert [g["id"] for g in client.get("/games").json()["games"]] == [ORIGINAL]
    assert (pick / "moved").is_file()

    (pick / "moved").rename(feed)
    index = pick / "meta/games.csv"
    index.write_text(index.read_text().replace("Ascent,", "Lotus,"))
    assert start(client, pick)["status"] == "done"
    assert client.get("/games/" + ADDED).json()["game"]["map"] == "Lotus"


@pytest.mark.parametrize("path", ["/teams/overview", "/teams/games"])
def test_my_team_leaves_out_an_added_game_whose_folder_is_gone(client, pick, tmp_path, path):
    assert start(client, pick)["status"] == "done"

    def total_games():
        body = client.get(path, params={"team_id": "blue", "source": "local"}).json()
        return body.get("game_list", body)["total_games"]

    assert total_games() == 1
    # The invented game's folder is removed outside the app.
    (folder,) = (tmp_path / "added-games").glob("game-*")
    shutil.rmtree(folder)
    assert total_games() == 0


def test_original_wins_and_cannot_be_removed(tmp_path):
    original = copy_local_game(tmp_path / "original")
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    assert check(client, original)["already_in_library"]
    assert start(client, original)["status"] == "done"
    assert not (tmp_path / "added-games").exists()
    assert client.delete("/library/games/" + ADDED).status_code == 409
    assert client.delete("/library/games/unknown").status_code == 404
    assert client.get("/library/imports/unknown").status_code == 404
    assert client.get("/games/" + ADDED).status_code == 200


@pytest.mark.parametrize("selection", ["folder", "file", "symlink"])
def test_check_and_import_refuse_the_bundled_sample(pick, tmp_path, selection):
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    path = SAMPLE
    if selection == "file":
        path = SAMPLE / "val/practice.json"
    elif selection == "symlink":
        path = tmp_path / "sample-link"
        path.symlink_to(SAMPLE, target_is_directory=True)

    before = client.get("/games").json()
    message = "These are the invented sample games that come with Team Scouter, so they can't be added to your Library."
    result = check(client, path)
    assert result["message"] == message
    assert not result["readable"] and not result["already_in_library"]
    assert result["game"] is None and result["choices"] == []
    job = start(client, path, game_id=ORIGINAL)
    assert job["status"] == "failed" and job["message"] == message
    assert client.get("/games").json() == before
    assert not (tmp_path / "added-games").exists()


@pytest.mark.parametrize("selection", [".", "val/practice.json"])
@pytest.mark.parametrize("legacy", [False, True], ids=["with-source", "without-source"])
def test_copied_sample_keeps_its_label_and_cannot_be_added(pick, tmp_path, selection, legacy):
    destination = tmp_path / "copied-sample"
    sample_copy = copy_legacy_sample(destination) if legacy else shutil.copytree(SAMPLE, destination)
    sample_collection = signed_in_client(sample_copy, library_dir=tmp_path / "sample-library")
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    before = client.get("/games").json()

    result = check(client, sample_copy / selection)
    imported = start(client, sample_copy / selection, game_id=ORIGINAL)
    (sample_game,) = sample_collection.get("/games").json()["games"]
    message = "These are the invented sample games that come with Team Scouter, so they can't be added to your Library."
    assert (result["message"], imported["message"]) == (message, message)
    assert sample_game["id"] == ORIGINAL and sample_game["source"] == "invented"
    assert not result["readable"]
    assert result["game"] is None and result["choices"] == []
    assert imported["status"] == "failed"
    assert client.get("/games").json() == before
    assert not (tmp_path / "added-games").exists()


def test_legacy_sample_in_library_is_invented_and_cannot_be_added_by_id(pick, tmp_path):
    added = tmp_path / "added-games"
    added.mkdir()
    copy_legacy_sample(added / folder_name(ORIGINAL))
    client = signed_in_client(pick, library_dir=added)

    games = {game["id"]: game for game in client.get("/games").json()["games"]}
    assert games[ORIGINAL]["added"] and games[ORIGINAL]["source"] == "invented"
    result = start(client, tmp_path / "missing", game_id=ORIGINAL)
    assert result["status"] == "failed" and result["message"] == library.INVENTED_SAMPLE


def test_explicit_add_refuses_a_sample_already_listed_as_invented(client, tmp_path):
    sample_copy = shutil.copytree(SAMPLE, tmp_path / "copied-sample")
    result = start(client, sample_copy, game_id=ORIGINAL)
    assert result["status"] == "failed"
    assert result["message"] == (
        "These are the invented sample games that come with Team Scouter, so they can't be added to your Library."
    )


@pytest.mark.parametrize("kind", ["added", "original"])
def test_explicit_add_reuses_a_library_game_after_the_selected_path_disappears(client, pick, tmp_path, kind):
    assert check(client, pick)["game_id"] == ADDED
    if kind == "added":
        assert start(client, pick, game_id=ADDED)["status"] == "done"
    else:
        original = shutil.copytree(pick, tmp_path / "collection")
        client = signed_in_client(original, library_dir=tmp_path / "added-games")
    pick.rename(tmp_path / "disconnected")

    result = start(client, pick, game_id=ADDED)
    assert result["status"] == "done" and result["game_id"] == ADDED
    assert result["message"] == "This game is already in the Library."
    detail = client.get("/games/" + ADDED)
    assert detail.status_code == 200
    assert detail.json()["game"]["added"] == (kind == "added")


@pytest.mark.parametrize(
    ("name", "replacement"),
    [
        ("meta/games.csv", None),
        ("val/casts.json", None),
        ("val/practice.json", "[]"),
        ("val/practice.json", "{"),
        ("val/practice.json", "[null]"),
        ("val/series.csv", "bad index"),
    ],
)
def test_incomplete_or_unreadable(client, pick, name, replacement, tmp_path):
    path = pick / name
    if replacement is None:
        path.unlink()
    else:
        path.write_text(replacement)
    result = check(client, pick)
    assert not result["readable"] and result["message"]
    if name in ("meta/games.csv", "val/series.csv"):
        assert result["game"] is None
    else:
        assert result["game"]["id"] == result["game_id"] == ADDED
    failed = start(client, pick)
    assert failed["status"] == "failed" and failed["message"]
    assert not list((tmp_path / "added-games").glob("*"))
    assert client.get("/games/" + ADDED).status_code == 404


def place_opening_player(path, x):
    envelopes = json.loads(path.read_text())
    started = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "game-started-round")
    started["seriesState"]["games"][0]["teams"][0]["players"][0]["position"]["x"] = x
    path.write_text(json.dumps(envelopes))


@pytest.mark.parametrize("x", ["NaN", "Infinity", "-Infinity"])
def test_check_refuses_a_position_that_is_not_a_finite_number(client, pick, tmp_path, x):
    # The invented game's opening position can't be placed on the map or the heat map grid.
    place_opening_player(pick / "val/practice.json", x)
    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == library.ROUNDS_UNREADABLE
    failed = start(client, pick)
    assert failed["status"] == "failed"
    assert not list((tmp_path / "added-games").glob("*"))


def set_event_time(path, kind, value):
    envelopes = json.loads(path.read_text())
    next(env for env in envelopes if env["events"][0]["type"] == kind)["occurredAt"] = value
    path.write_text(json.dumps(envelopes))


# Round times the review can't use, though each round's timeline builds: the Heatmap and Utility read the start and
# the moment the barriers dropped themselves, and a round's times are compared with one another, such as its end with
# its start for the round's length.
TAB_TIMES = [
    pytest.param("round-ended-freezetime", "unknown", id="barrier-drop-text"),
    pytest.param("round-ended-freezetime", 1767268810, id="barrier-drop-number"),
    pytest.param("game-started-round", "1767268805", id="round-start-number-text"),
    pytest.param("round-ended-freezetime", "2026-01-01T12:00:10", id="barrier-drop-without-time-zone"),
    pytest.param("game-ended-round", "2026-01-01T12:01:01", id="round-end-without-time-zone"),
    pytest.param("round-ended-freezetime", "2026-01-01T12:00:04Z", id="barrier-drop-before-round-start"),
    pytest.param("round-ended-freezetime", "2026-01-01T12:01:02Z", id="barrier-drop-after-round-end"),
    pytest.param("game-ended-round", "2026-01-01T12:00:04Z", id="round-end-before-start"),
]


@pytest.mark.parametrize(("kind", "value"), TAB_TIMES)
def test_check_refuses_round_times_the_tabs_cannot_read(client, pick, tmp_path, kind, value):
    set_event_time(pick / "val/practice.json", kind, value)
    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == library.ROUNDS_UNREADABLE
    failed = start(client, pick)
    assert failed["status"] == "failed"
    assert not list((tmp_path / "added-games").glob("*"))


@pytest.mark.parametrize(("kind", "value"), TAB_TIMES)
def test_find_games_names_round_times_the_tabs_cannot_read_in_an_original(tmp_path, pick, kind, value):
    original = shutil.copytree(pick, tmp_path / "original")
    set_event_time(original / "val/practice.json", kind, value)
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    assert client.get(f"/games/{ADDED}").status_code == 200
    result = check(client, pick)
    assert result["already_in_library"] and result["game_id"] == ADDED
    assert result["library_records_missing"] == library.ROUNDS_UNREADABLE


@pytest.mark.parametrize(("kind", "value"), TAB_TIMES)
def test_review_routes_refuse_original_round_times_the_tabs_cannot_read(tmp_path, pick, kind, value):
    set_event_time(pick / "val/practice.json", kind, value)
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    healthy = copy_local_game(tmp_path / "healthy", series="healthy-drill")
    assert start(client, healthy)["status"] == "done"
    url = f"/games/{ADDED}"
    assert client.get(url).status_code == 200
    assert client.get(f"{url}/stats/economy").status_code == 200
    assert client.get(f"{url}/rounds/2").status_code == 200

    routes = [f"{url}/rounds/1"]
    for stat in ("heatmap", "utility", "duels"):
        routes.extend([f"{url}/stats/{stat}", f"/stats/{stat}?game_id=healthy-drill.1.ascent&game_id={ADDED}"])
    errors = {}
    for route in routes:
        response = client.get(route)
        if (response.status_code, response.json().get("detail")) != (503, "The local match feed could not be read."):
            errors[route] = response.status_code
    assert errors == {}


def test_original_heatmap_checks_each_round_once_per_cached_version(tmp_path, pick, monkeypatch):
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    timeline = library.RoundData.timeline
    checked_rounds = []

    def track_round(round_, game_id):
        checked_rounds.append(round_.number)
        return timeline(round_, game_id)

    monkeypatch.setattr(library.RoundData, "timeline", track_round)
    url = f"/games/{ADDED}"
    assert client.get(f"{url}/rounds/2").status_code == 200
    assert checked_rounds == [2]

    heatmap = f"{url}/stats/heatmap"
    assert client.get(heatmap).status_code == 200
    assert client.get(heatmap, params={"round": 2}).status_code == 200
    assert checked_rounds == [2, 1, 2]


def test_check_names_unreadable_ability_records(client, pick, monkeypatch):
    # Simulate read denial on the invented game's ability file.
    ability = pick / "val/casts.json"
    open_file = Path.open

    def deny_ability(path, *args, **kwargs):
        if path == ability:
            raise PermissionError("simulated read denial")
        return open_file(path, *args, **kwargs)

    monkeypatch.setattr(Path, "open", deny_ability)
    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == "The game's ability records could not be read."


def test_check_names_an_ability_file_that_cannot_be_parsed(client, pick):
    # Invented game whose ability file is cut off mid-record; its rounds still read without it.
    (pick / "val/casts.json").write_text("{")
    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == "The game's ability records could not be read."


def test_check_names_an_ability_file_whose_records_the_rounds_cannot_use(client, pick):
    # The invented ability file reads on its own, but gives a cast's charges used as text.
    ability = pick / "val/casts.json"
    ability.write_text(json.dumps([{**record, "charges_consumed": "1"} for record in json.loads(ability.read_text())]))
    result = check(client, pick)
    assert not result["readable"] and not result["can_retry"]
    assert result["message"] == library.ABILITIES_UNREADABLE


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_check_names_ability_records_in_a_folder_that_cannot_be_searched(client, pick):
    # Move the invented game's ability file into a folder that can be listed but not searched.
    folder = pick / "val/abilities"
    folder.mkdir()
    (pick / "val/casts.json").rename(folder / "casts.json")
    index = pick / "val/series.csv"
    index.write_text(index.read_text().replace("val/casts.json", "val/abilities/casts.json"))
    mode = folder.stat().st_mode
    try:
        folder.chmod(0o600)
        result = check(client, pick)
        assert not result["readable"]
        assert result["message"] == "The game's ability records could not be read."
    finally:
        folder.chmod(mode)


@pytest.mark.parametrize("broken", ["abilities", "both"])
def test_find_games_names_the_file_that_stops_an_original_from_opening(tmp_path, pick, broken):
    # Review reads an original with its listed files, as on main, so a damaged ability file stops it opening.
    original = shutil.copytree(pick, tmp_path / "original")
    (original / "val/casts.json").write_text("{")
    if broken == "both":
        (original / "val/practice.json").write_text("[")
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    result = check(client, pick)
    assert result["already_in_library"] and not result["game"]["added"]
    reason = library.ABILITIES_UNREADABLE if broken == "abilities" else library.ROUNDS_UNREADABLE
    assert result["library_copy_problem"] == reason
    assert result["library_records_missing"] is None


@pytest.mark.parametrize("failing", ["named-abilities", "unnamed-abilities", "rounds"])
def test_find_games_puts_an_originals_disk_error_on_the_file_that_failed(tmp_path, pick, monkeypatch, failing):
    original = shutil.copytree(pick, tmp_path / "original")
    source = original / ("val/practice.json" if failing == "rounds" else "val/casts.json")
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    read_bytes = Path.read_bytes

    def read(path):
        if path == source:
            if failing == "unnamed-abilities":
                raise OSError("simulated read failure")
            raise OSError(errno.EIO, "simulated read failure", str(path))
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    result = check(client, pick)
    assert result["already_in_library"] and not result["game"]["added"]
    reason = library.ROUNDS_UNREADABLE if failing == "rounds" else library.ABILITIES_UNREADABLE
    assert result["library_copy_problem"] == reason


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_an_original_opens_without_an_ability_file_in_a_folder_that_cannot_be_searched(tmp_path, pick):
    # Review reads an original game as on main, which leaves out an ability file it can't look up.
    original = shutil.copytree(pick, tmp_path / "original")
    folder = original / "val/abilities"
    folder.mkdir()
    (original / "val/casts.json").rename(folder / "casts.json")
    index = original / "val/series.csv"
    index.write_text(index.read_text().replace("val/casts.json", "val/abilities/casts.json"))
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    url = f"/games/{ADDED}"
    mode = folder.stat().st_mode
    try:
        folder.chmod(0o600)
        result = check(client, pick)
        assert result["readable"] and result["already_in_library"]
        assert not result["game"]["added"]
        assert result["library_copy_problem"] is None
        assert result["library_records_missing"] is None
        assert client.get(url).status_code == 200
        assert client.get(f"{url}/rounds/1").status_code == 200
    finally:
        folder.chmod(mode)


def test_find_games_names_a_temporary_round_read_failure(client, pick, monkeypatch):
    source = pick / "val/practice.json"
    read_bytes = Path.read_bytes
    failed = False

    def read(path):
        nonlocal failed
        if not failed and path == source:
            failed = True
            raise OSError("simulated round read failure")
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    result = check(client, pick)
    assert not result["readable"] and result["can_retry"]
    assert result["message"] == library.ROUNDS_UNREADABLE
    assert check(client, pick)["readable"]


def test_find_games_names_a_temporary_ability_read_failure(client, pick, monkeypatch):
    source = pick / "val/casts.json"
    read_bytes = Path.read_bytes
    failed = False

    def read(path):
        nonlocal failed
        if not failed and path == source:
            failed = True
            raise OSError(errno.EIO, "simulated ability read failure", str(path))
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    result = check(client, pick)
    assert not result["readable"] and result["can_retry"]
    assert result["message"] == library.ABILITIES_UNREADABLE
    assert check(client, pick)["readable"]


def test_check_does_not_offer_retry_for_round_records_cut_off_mid_record(client, pick):
    # Cut off an invented round record halfway through its first field.
    (pick / "val/practice.json").write_text('{"sequenceNum')
    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == "The game's round records could not be read."
    assert result["can_retry"] is False


def test_missing_files_on_duplicate_still_reports_identity(pick, tmp_path):
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    root = shutil.copytree(pick, tmp_path / "incomplete")
    (root / "val/practice.json").unlink()
    result = check(client, root)
    assert not result["readable"] and result["already_in_library"] and result["game_id"] == ADDED
    assert result["game"]["id"] == ADDED


def test_copy_failure_leaves_nothing_and_can_retry(client, monkeypatch, pick, tmp_path):
    copy = shutil.copyfile

    def fail(source, target):
        copy(source, target)
        raise OSError("simulated disk full")

    with monkeypatch.context() as patch:
        patch.setattr(shutil, "copyfile", fail)
        result = start(client, pick)
        assert result["status"] == "failed" and "copied" in result["message"]
    assert list((tmp_path / "added-games").iterdir()) == []
    assert start(client, pick)["status"] == "done"


def test_a_place_without_games_says_so(client, pick, tmp_path):
    empty = tmp_path / "empty"
    empty.mkdir()
    stray = tmp_path / "stray.json"
    stray.write_text("[]")
    unlisted = pick / "val/unlisted.json"
    unlisted.write_text("[]")
    for path in (empty, stray, unlisted):
        assert check(client, path) == {
            "readable": False,
            "already_in_library": False,
            "library_copy_problem": None,
            "library_records_missing": None,
            "can_retry": True,
            "game_id": None,
            "game": None,
            "choices": [],
            "message": "No games found here. Check the path and try again.",
        }
    (pick / "val/series.csv").unlink()
    assert check(client, pick)["message"] == "A file listed for this game is missing from its folder."


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX user permissions.")
@pytest.mark.parametrize("selection", [".", "val/practice.json", "meta/games.csv"])
def test_inaccessible_game_folder_reports_permission_problem(client, pick, selection):
    meta = pick / "meta"
    meta.chmod(0)
    try:
        result = check(client, pick / selection)
        assert not result["readable"]
        assert result["message"] == (
            "This folder could not be read. Check that Team Scouter is allowed to open it, then try again."
        )
    finally:
        meta.chmod(0o700)


def test_missing_series_id_column_gives_plain_instructions(client, pick):
    series = pick / "val/series.csv"
    series.write_text(series.read_text().replace("series_id,", "unused_id,", 1))

    result = check(client, pick)
    assert not result["readable"]
    assert result["message"] == (
        "The game files could not be read. Pick the folder the game came in, as it came, or the game file inside it."
    )


def test_file_must_stay_in_selected_folder(client, pick, tmp_path):
    feed = pick / "val/practice.json"
    other = feed.rename(tmp_path / "other.json")
    feed.symlink_to(other)
    assert not check(client, pick)["readable"]
    assert start(client, pick)["status"] == "failed"


def test_overlapping_roots_never_write(pick, tmp_path):
    # The original is a disposable copy of the invented game.
    original = copy_local_game(tmp_path / "original", series="original-drill")
    added = original / "added-games"
    client = signed_in_client(original, library_dir=added)
    assert start(client, pick)["status"] == "failed"
    assert not added.exists()


def test_multiple_maps_require_selection_and_only_one_is_indexed(client, pick):
    games = pick / "meta/games.csv"
    row = games.read_text().splitlines()[1]
    with games.open("a") as stream:
        stream.write(row.replace(",ascent,", ",other,") + "\n")
    result = check(client, pick)
    assert not result["readable"] and {choice["game"]["id"] for choice in result["choices"]} == {
        ADDED,
        "another-drill.1.other",
    }
    assert all(not choice["already_in_library"] for choice in result["choices"])
    assert result["game"] is None
    assert check(client, pick, game_id=ADDED)["game"]["id"] == ADDED
    assert start(client, pick, game_id=ADDED)["status"] == "done"
    assert {g["id"] for g in client.get("/games").json()["games"]} == {ORIGINAL, ADDED}


def test_repeated_index_row_is_one_game_ready_to_add(client, pick):
    games = pick / "meta/games.csv"
    row = games.read_text().splitlines()[1]
    with games.open("a") as stream:
        stream.write(row + "\n")

    result = check(client, pick)
    assert result["choices"] == []
    assert result["readable"] and not result["already_in_library"]
    assert result["game"]["id"] == result["game_id"] == ADDED
    assert result["message"] == "This game is ready to add."
    assert start(client, pick)["status"] == "done"
    assert {g["id"] for g in client.get("/games").json()["games"]} == {ORIGINAL, ADDED}


@pytest.mark.parametrize("selection", ["id", "folder", "feed"])
def test_malformed_unrelated_score_does_not_block_a_valid_pick(client, pick, selection):
    games = pick / "meta/games.csv"
    header, valid = games.read_text().splitlines()
    malformed = valid.replace(",ascent,", ",other,").replace("Cloud9,1,", "Cloud9,unknown,")
    games.write_text(f"{header}\n{malformed}\n{valid}\n")

    path = pick / "val/practice.json" if selection == "feed" else pick
    options = {"game_id": ADDED} if selection == "id" else {}
    checked = check(client, path, **options)
    assert checked["readable"] and checked["game_id"] == ADDED
    assert start(client, path, **options)["status"] == "done"
    assert client.get("/games/" + ADDED).status_code == 200

    bad_id = "another-drill.1.other"
    rejected = check(client, pick, game_id=bad_id)
    assert not rejected["readable"] and rejected["message"]
    assert start(client, pick, game_id=bad_id)["status"] == "failed"
    assert {game["id"] for game in client.get("/games").json()["games"]} == {ORIGINAL, ADDED}


def test_concurrent_adds_publish_once_and_show_copying(client, pick, monkeypatch, tmp_path):
    job_id = "invented-job"
    entered, release = Event(), Event()
    stage = Candidate.stage

    def paused(candidate, directory):
        stage(candidate, directory)
        entered.set()
        assert release.wait(5)

    with ThreadPoolExecutor() as pool, monkeypatch.context() as patch:
        patch.setattr("scouter.library.uuid4", lambda: SimpleNamespace(hex=job_id))
        patch.setattr(Candidate, "stage", paused)
        first = pool.submit(start, client, pick)
        try:
            assert entered.wait(5)
            assert client.get("/library/imports/" + job_id).json()["status"] == "copying"
            assert client.get("/games/" + ADDED).status_code == 404
            patch.undo()
            second = start(client, pick)
        finally:
            release.set()
        assert first.result()["status"] == second["status"] == "done"
    assert len(list((tmp_path / "added-games").iterdir())) == 1


def test_repeat_start_reuses_only_the_running_job_for_the_selected_game(client, pick, monkeypatch):
    entered, release = Event(), Event()
    check_pick = library.Library.check
    selection = {"path": str(pick), "game_id": ADDED}

    def paused_check(instance, pick, *, read_replay):
        if not entered.is_set():
            entered.set()
            assert release.wait(5)
        return check_pick(instance, pick, read_replay=read_replay)

    monkeypatch.setattr(library.Library, "check", paused_check)
    with ThreadPoolExecutor() as pool:
        first_request = pool.submit(client.post, "/library/imports", json=selection)
        try:
            assert entered.wait(5)
            repeated = client.post("/library/imports", json=selection)
        finally:
            release.set()
        first = first_request.result()

    assert first.status_code == repeated.status_code == 202
    assert repeated.json() == first.json()
    job_id = first.json()["job_id"]
    assert first.json()["game_id"] == ADDED
    assert client.get(f"/library/imports/{job_id}").json()["status"] == "done"
    fresh = start(client, pick, game_id=ADDED)
    assert fresh["job_id"] != job_id
    assert fresh["status"] == "done"


def test_add_jobs_retain_recent_completions_and_keep_running_jobs(client, pick, monkeypatch):
    monkeypatch.setattr(library, "FINISHED_JOB_LIMIT", 2, raising=False)
    entered, release = Event(), Event()
    check_pick = library.Library.check

    def pause_selected_game(instance, selection, *, read_replay):
        if selection.path == str(pick):
            entered.set()
            assert release.wait(5)
        return check_pick(instance, selection, read_replay=read_replay)

    monkeypatch.setattr(library.Library, "check", pause_selected_game)
    with ThreadPoolExecutor() as pool:
        pending = pool.submit(start, client, pick, game_id=ADDED)
        try:
            assert entered.wait(5)
            finished = [start(client, pick / "missing") for _ in range(3)]
            assert [job["status"] for job in finished] == ["failed"] * 3
            running = client.post("/library/imports", json={"path": str(pick), "game_id": ADDED}).json()
            assert client.get(f"/library/imports/{running['job_id']}").json()["status"] == "checking"
            assert client.get(f"/library/imports/{finished[0]['job_id']}").status_code == 404
            for job in finished[1:]:
                assert client.get(f"/library/imports/{job['job_id']}").json() == job
        finally:
            release.set()
        assert pending.result()["job_id"] == running["job_id"]


def test_unfinished_game_check_and_job_report_that_retrying_cannot_help(client, pick):
    index = pick / "meta/games.csv"
    index.write_text(index.read_text().replace(",true,Ascent,", ",false,Ascent,"))
    result = check(client, pick)
    assert result["game"]["id"] == ADDED
    assert result["message"] == "This game is marked as unfinished."
    assert result.get("can_retry") is False
    job = start(client, pick)
    assert job["status"] == "failed"
    assert job.get("can_retry") is False


FILES_UNREADABLE = (
    "The game files could not be read. Pick the folder the game came in, as it came, or the game file inside it."
)


@pytest.mark.parametrize(
    ("index", "old", "new", "selection", "message"),
    [
        (
            "meta/games.csv",
            "Cloud9,1,",
            "Cloud9,unknown,",
            {"game_id": ADDED},
            "The recorded final score could not be read.",
        ),
        (
            "meta/games.csv",
            "Cloud9,1,",
            "Cloud9,-1,",
            {"game_id": ADDED},
            "The recorded final score could not be read.",
        ),
        (
            "meta/games.csv",
            "another-drill,ascent,1,",
            "another-drill,ascent,0,",
            {},
            "This game is missing a usable ID.",
        ),
        (
            "val/series.csv",
            "another-drill,",
            "other-drill,",
            {"game_id": ADDED},
            "The game details could not be read from its files.",
        ),
        ("val/series.csv", "series_id,event,", "series,event,", {"game_id": ADDED}, FILES_UNREADABLE),
        ("meta/games.csv", "title,series_id,", "kind,series_id,", {"game_id": ADDED}, FILES_UNREADABLE),
    ],
    ids=["final-score", "negative-final-score", "game-id", "series-row", "series-header", "games-header"],
)
def test_index_problems_report_that_retrying_cannot_help(client, pick, index, old, new, selection, message):
    path = pick / index
    assert path.read_text().count(old) == 1
    path.write_text(path.read_text().replace(old, new))
    result = check(client, pick, **selection)
    assert (result["readable"], result["message"], result["can_retry"]) == (False, message, False)
    job = start(client, pick, **selection)
    assert (job["status"], job["message"], job["can_retry"]) == ("failed", message, False)


def test_truncated_game_with_readable_rounds(client, pick):
    feed = pick / "val/practice.json"
    events = json.loads(feed.read_bytes())
    first_end = next(i for i, env in enumerate(events) if env["events"][0]["type"] == "game-ended-round")
    feed.write_text(json.dumps(events[: first_end + 1]))
    assert not check(client, pick)["readable"]
    assert start(client, pick)["status"] == "failed"


def test_add_compressed_feed_without_supplement(client, pick, tmp_path):
    feed = pick / "val/practice.json"
    compressed = pick / "val/replay.jsonl.zst"
    with zstd.open(compressed, "wt") as stream:
        for envelope in json.loads(feed.read_bytes()):
            stream.write(json.dumps(envelope) + "\n")
    index = pick / "val/series.csv"
    index.write_text(index.read_text().replace("val/practice.json,val/casts.json", "val/replay.jsonl.zst,"))
    feed.unlink()
    assert check(client, compressed)["readable"]
    assert start(client, compressed)["status"] == "done"
    assert client.get(f"/games/{ADDED}/rounds/1").json()["events"][0]["position_source"] == "feed"

    # If the original collection later includes the same game, the original card wins.
    restarted = signed_in_client(pick, library_dir=tmp_path / "added-games")
    assert [(game["id"], game["added"]) for game in restarted.get("/games").json()["games"]] == [(ADDED, False)]
    assert restarted.delete("/library/games/" + ADDED).status_code == 409
    assert compressed.exists()


def test_default_library_is_in_user_data_outside_repo(tmp_path, monkeypatch, pick):
    monkeypatch.delenv("SCOUTER_LIBRARY_DIR", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.delenv("XDG_DATA_HOME", raising=False)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "AppData/Local"))
    expected = {"darwin": "Library/Application Support", "win32": "AppData/Local"}.get(sys.platform, ".local/share")
    destination = tmp_path / expected / "Team Scouter/library"
    # Fail before importing if a regression would put the copy in the real checkout.
    assert default_library() == destination
    assert not destination.resolve().is_relative_to(SAMPLE.parents[1])
    client = signed_in_client(SAMPLE)
    assert start(client, pick)["status"] == "done"
    assert len(list(destination.iterdir())) == 1


@pytest.mark.parametrize("via_symlink", [False, True])
def test_refuse_library_in_repo(monkeypatch, pick, tmp_path, via_symlink):
    repo = SAMPLE.parents[1]
    if via_symlink:
        alias = tmp_path / "alias"
        alias.symlink_to(repo, target_is_directory=True)
        repo = alias
    destination = repo / "data" / tmp_path.name
    monkeypatch.setenv("SCOUTER_LIBRARY_DIR", str(destination))
    client = signed_in_client(SAMPLE)
    response = client.get("/games")
    assert response.status_code == 503 and "outside" in response.json()["detail"]
    job = start(client, pick)
    assert job["status"] == "failed" and "outside" in job["message"]
    assert not destination.exists()


def test_reject_final_score_with_wins_assigned_to_wrong_team(client, pick, tmp_path):
    games = pick / "meta/games.csv"
    games.write_text(games.read_text().replace("Cloud9,1,red,Team Liquid,1", "Cloud9,2,red,Team Liquid,0"))
    result = check(client, pick)
    assert not result["readable"] and "score" in result["message"]
    job = start(client, pick)
    assert job["status"] == "failed" and "score" in job["message"]
    assert client.get("/games/" + ADDED).status_code == 404
    assert not list((tmp_path / "added-games").glob("*"))


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_list_and_detail_report_a_library_whose_folder_cannot_be_searched(pick, tmp_path):
    parent = tmp_path / "data"
    client = signed_in_client(SAMPLE, library_dir=parent / "added-games")
    assert start(client, pick)["status"] == "done"
    mode = parent.stat().st_mode
    try:
        # The added game is still there, but the folder above the Library can't be searched.
        parent.chmod(0o600)
        unreadable = {"detail": "The Library folders could not be read."}
        for path in ("/games", f"/games/{ADDED}"):
            response = client.get(path)
            assert (response.status_code, response.json()) == (503, unreadable)
    finally:
        parent.chmod(mode)
    assert ADDED in [game["id"] for game in client.get("/games").json()["games"]]


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_list_reports_an_added_games_folder_that_cannot_be_searched(client, pick, tmp_path):
    # Save a copy of the invented game before restricting the Library folder.
    assert start(client, pick)["status"] == "done"
    folder = tmp_path / "added-games"
    mode = folder.stat().st_mode
    try:
        folder.chmod(0o600)
        response = client.get("/games")
        assert response.status_code == 503
        assert response.json() == {"detail": "The Library folders could not be read."}
    finally:
        folder.chmod(mode)


def test_added_game_keeps_its_saved_evaluation_after_removal(pick, tmp_path):
    client = signed_in_client(SAMPLE, tmp_path / "coach-work", library_dir=tmp_path / "library")
    assert start(client, pick)["status"] == "done"
    statuses = "/work/evaluation-statuses"
    evaluation = f"/work/games/{ADDED}/evaluation"
    assert client.get(statuses).json()[ADDED] == "Not started"
    draft = {"schema_version": 1, "updated_at": "2026-01-01T12:00:00Z", "content": "Practice round", "status": "Done"}
    assert client.put(evaluation, json=draft).status_code == 204
    assert client.get(statuses).json()[ADDED] == "Done"
    assert client.delete(f"/library/games/{ADDED}").status_code == 204
    assert ADDED not in client.get(statuses).json()
    assert client.get(evaluation).json() == draft
    assert start(client, pick)["status"] == "done"
    assert client.get(statuses).json()[ADDED] == "Done"


def test_list_reports_an_unreadable_original_alongside_the_readable_game(pick, tmp_path):
    games = pick / "meta/games.csv"
    header, valid = games.read_text().splitlines()
    malformed = valid.replace(",ascent,", ",other,").replace("Cloud9,1,", "Cloud9,unknown,")
    games.write_text(f"{header}\n{malformed}\n{valid}\n")

    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    response = client.get("/games")
    assert response.status_code == 200
    listing = response.json()
    assert [game["id"] for game in listing["games"]] == [ADDED]
    (unreadable,) = listing["unreadable"]
    assert not unreadable["added"]
    assert unreadable["id"] == "another-drill.1.other"
    assert "score" in unreadable["reason"]
    assert client.get("/games/" + ADDED).status_code == 200


def test_list_reports_games_without_a_usable_id(pick, tmp_path):
    games = pick / "meta/games.csv"
    games.write_text(games.read_text().replace(",ascent,1,", ",,1,"))
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")

    response = client.get("/games")
    assert response.status_code == 200
    listing = response.json()
    assert listing["games"] == []
    (unreadable,) = listing["unreadable"]
    assert unreadable["id"] is None
    assert unreadable["missing"]["id"] and unreadable["reason"]


@pytest.mark.parametrize(
    ("damaged_file", "status", "reason"),
    [
        ("meta/games.csv", 404, "The stored game details could not be read."),
        ("val/feed.json", 503, "A file listed for this game is missing from its folder."),
    ],
)
def test_check_reports_unreadable_library_copy(client, pick, tmp_path, damaged_file, status, reason):
    assert start(client, pick)["status"] == "done"
    assert client.get("/games/" + ADDED).status_code == 200
    library = tmp_path / "added-games"
    (library / folder_name(ADDED) / damaged_file).unlink()

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["library_copy_problem"] == reason
    detail = client.get("/games/" + ADDED)
    assert detail.status_code == status
    if status == 503:
        assert detail.json()["detail"] == reason
    assert start(client, pick)["status"] == "done"
    assert len(list(library.iterdir())) == 1

    games = pick / "meta/games.csv"
    row = games.read_text().splitlines()[1]
    with games.open("a") as stream:
        stream.write(row.replace(",ascent,", ",other,") + "\n")
    existing, other = check(client, pick)["choices"]
    assert existing["already_in_library"] and existing["library_copy_problem"] == reason
    assert not other["already_in_library"] and other["library_copy_problem"] is None


def test_check_recognises_an_empty_saved_game_folder(client, pick, tmp_path):
    # Add the invented practice game, then empty its saved folder.
    assert start(client, pick)["status"] == "done"
    folder = tmp_path / "added-games" / folder_name(ADDED)
    shutil.rmtree(folder)
    folder.mkdir()

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["game_id"] == ADDED
    assert result["library_copy_problem"] == "The stored game details could not be read."


def test_add_by_id_recognises_an_empty_saved_game_folder(client, pick, tmp_path):
    # Add the invented practice game, then empty its saved folder and move the original.
    assert start(client, pick)["status"] == "done"
    folder = tmp_path / "added-games" / folder_name(ADDED)
    shutil.rmtree(folder)
    folder.mkdir()
    pick.rename(tmp_path / "moved")

    duplicate = start(client, pick, game_id=ADDED)
    assert (duplicate["status"], duplicate["message"], duplicate["game_id"]) == (
        "done",
        "This game is already in the Library.",
        ADDED,
    )


def test_check_reports_corrupt_library_round_records(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    saved_feed.write_text("Corrupt round records.")

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["library_copy_problem"] == "The game's round records could not be read."
    assert client.get("/games/" + ADDED).status_code == 503


def test_game_detail_and_round_reuse_unchanged_feed_and_read_a_changed_version(client, pick, tmp_path, monkeypatch):
    assert start(client, pick)["status"] == "done"
    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    read_records = feed.records
    reads = []

    def track_records(path):
        if path == saved_feed:
            reads.append(path)
        yield from read_records(path)

    monkeypatch.setattr(feed, "records", track_records)
    url = f"/games/{ADDED}"
    first = client.get(url)
    assert first.status_code == 200
    assert client.get(url).json() == first.json()
    assert client.get(f"{url}/rounds/1").status_code == 200
    assert reads == [saved_feed]

    events = json.loads(saved_feed.read_bytes())
    first_end = next(i for i, event in enumerate(events) if event["events"][0]["type"] == "game-ended-round")
    saved_feed.write_text(json.dumps(events[: first_end + 1]))
    assert [round_["number"] for round_ in client.get(url).json()["rounds"]] == [1]
    assert client.get(f"{url}/rounds/2").status_code == 404
    assert reads == [saved_feed, saved_feed]


@pytest.mark.parametrize("stat", ["duels", "utility", "heatmap"])
def test_stats_read_a_changed_saved_feed_without_reloading_library(client, pick, tmp_path, stat):
    assert start(client, pick)["status"] == "done"
    url = f"/games/{ADDED}/stats/{stat}"
    initial = client.get(url)
    assert initial.status_code == 200
    assert initial.json()["counted_over"]["games"] == [{"game_id": ADDED, "round_numbers": [1, 2]}]

    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    events = json.loads(saved_feed.read_bytes())
    first_end = next(i for i, event in enumerate(events) if event["events"][0]["type"] == "game-ended-round")
    replacement = saved_feed.with_suffix(".new")
    replacement.write_text(json.dumps(events[: first_end + 1]))
    replacement.replace(saved_feed)

    changed = client.get(url)
    assert changed.status_code == 200
    assert changed.json()["counted_over"]["games"] == [{"game_id": ADDED, "round_numbers": [1]}]


@pytest.mark.parametrize("endpoint", ["stats/heatmap", "stats/duels", "stats/utility", "rounds/1", "stats/economy"])
def test_game_endpoints_read_changed_saved_details_without_reloading_library(
    client, pick, tmp_path, monkeypatch, endpoint
):
    assert start(client, pick)["status"] == "done"
    saved = tmp_path / "added-games" / folder_name(ADDED)
    read_game = library.read_game
    maps_read = []

    def track_read(entry, **options):
        if entry.feed == saved / "val/feed.json":
            maps_read.append(entry.game.map)
        return read_game(entry, **options)

    monkeypatch.setattr(library, "read_game", track_read)
    url = f"/games/{ADDED}/{endpoint}"
    initial = client.get(url)
    assert initial.status_code == 200
    assert client.get(url).json() == initial.json()
    assert maps_read == ["Ascent"]

    index = saved / "meta/games.csv"
    index.write_text(index.read_text().replace("Ascent,", "Lotus,"))

    changed = client.get(url)
    assert changed.status_code == 200
    if endpoint == "stats/heatmap":
        assert initial.json()["map"] == "Ascent"
        assert changed.json()["map"] == "Lotus"
    assert maps_read == ["Ascent", "Lotus"]
    assert client.get(url).json() == changed.json()
    assert maps_read == ["Ascent", "Lotus"]


def test_find_games_reuses_readability_results_for_more_than_256_original_games(pick, monkeypatch, tmp_path):
    size = 257
    source_feed = (pick / "val/practice.json").read_bytes()
    game_index = pick / "meta/games.csv"
    series_index = pick / "val/series.csv"
    game_header, game_row = game_index.read_text().splitlines()
    series_header, series_row = series_index.read_text().splitlines()
    game_rows = [game_header]
    series_rows = [series_header]
    feed_paths = []
    for i in range(size):
        series = f"invented-drill-{i}"
        relative_feed = f"val/{series}.json"
        path = pick / relative_feed
        path.write_bytes(source_feed)
        feed_paths.append(path)
        game_rows.append(game_row.replace("another-drill,", f"{series},"))
        series_rows.append(
            series_row.replace("another-drill,", f"{series},").replace("val/practice.json", relative_feed)
        )
    game_index.write_text("\n".join(game_rows) + "\n")
    series_index.write_text("\n".join(series_rows) + "\n")

    read_records = feed.records
    reads = []
    watched_feeds = set(feed_paths)

    def track_records(path):
        if path in watched_feeds:
            reads.append(path)
        yield from read_records(path)

    monkeypatch.setattr(feed, "records", track_records)
    client = signed_in_client(pick, library_dir=tmp_path / "added-games")
    first = check(client, pick)
    assert len(first["choices"]) == size
    assert all(choice["already_in_library"] and choice["library_copy_problem"] is None for choice in first["choices"])
    assert reads == feed_paths
    assert check(client, pick) == first
    assert reads == feed_paths


def test_check_does_not_read_an_unchanged_library_copy_twice(client, pick, monkeypatch):
    assert start(client, pick)["status"] == "done"
    read_game = library.read_game
    saved_reads = []

    def track_read(entry, **options):
        if entry.game.added:
            saved_reads.append(entry.feed)
        return read_game(entry, **options)

    monkeypatch.setattr(library, "read_game", track_read)
    assert check(client, pick)["library_copy_problem"] is None
    assert check(client, pick)["library_copy_problem"] is None
    assert len(saved_reads) == 1


@pytest.mark.parametrize("record", ["rounds", "abilities"])
def test_check_retries_an_unchanged_saved_copy_after_an_io_error(client, pick, tmp_path, monkeypatch, record):
    assert start(client, pick)["status"] == "done"
    filename = "feed.json" if record == "rounds" else "casts.json"
    saved = tmp_path / "added-games" / folder_name(ADDED) / "val" / filename
    read_bytes = Path.read_bytes
    failing = True

    def read(path):
        if failing and path == saved:
            raise OSError("simulated read failure")
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    result = check(client, pick)
    assert result["already_in_library"]
    if record == "rounds":
        assert result["library_copy_problem"] == library.ROUNDS_UNREADABLE
    else:
        assert result["library_records_missing"] == library.ABILITIES_UNREADABLE
        assert client.get("/games/" + ADDED).json()["missing"]["rounds"] == library.ABILITIES_UNREADABLE

    failing = False
    detail = client.get("/games/" + ADDED)
    assert detail.status_code == 200
    assert "rounds" not in detail.json()["missing"]
    result = check(client, pick)
    assert result["library_copy_problem"] is None
    assert result["library_records_missing"] is None


def test_saved_round_read_failure_does_not_hide_readable_abilities(client, pick, tmp_path, monkeypatch):
    assert start(client, pick)["status"] == "done"
    saved = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    read_bytes = Path.read_bytes
    failed = False

    def read(path):
        nonlocal failed
        if not failed and path == saved:
            failed = True
            raise OSError("simulated round read failure")
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    result = check(client, pick)
    assert result["library_copy_problem"] == library.ROUNDS_UNREADABLE
    assert result["library_records_missing"] is None

    assert check(client, pick)["library_copy_problem"] is None
    round_ = client.get(f"/games/{ADDED}/rounds/1")
    assert round_.status_code == 200
    assert round_.json()["events"][0]["position_source"] == "supplement"


def test_utility_retries_an_unchanged_saved_ability_file_after_an_io_error(client, pick, tmp_path, monkeypatch):
    assert start(client, pick)["status"] == "done"
    saved = tmp_path / "added-games" / folder_name(ADDED) / "val/casts.json"
    read_bytes = Path.read_bytes
    failing = True
    reads = 0

    def read(path):
        nonlocal reads
        if path == saved:
            reads += 1
            if failing:
                raise OSError("simulated ability read failure")
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", read)
    url = f"/games/{ADDED}/stats/utility"
    assert client.get(url).status_code == 200
    assert reads == 2  # The replay read and the ability-only check both fail.
    failing = False
    assert client.get(url).status_code == 200
    assert reads == 3
    assert client.get(url).status_code == 200
    assert reads == 3


def test_replay_reads_the_ability_file_after_its_version_was_checked(client, pick, tmp_path, monkeypatch):
    assert start(client, pick)["status"] == "done"
    saved = tmp_path / "added-games" / folder_name(ADDED) / "val/casts.json"
    stat = os.stat
    probes = 0

    def stat_once(path, *args, **kwargs):
        nonlocal probes
        if path == saved:
            probes += 1
            if probes > 1:
                raise OSError("simulated redundant lookup failure")
        return stat(path, *args, **kwargs)

    monkeypatch.setattr(os, "stat", stat_once)
    response = client.get(f"/games/{ADDED}/rounds/1")
    assert response.status_code == 200
    assert response.json()["events"][0]["position_source"] == "supplement"


def test_library_retries_saved_indexes_after_an_io_error(tmp_path, pick, monkeypatch):
    added = tmp_path / "added-games"
    added.mkdir()
    saved = copy_local_game(added / folder_name(ADDED))
    (saved / "game-id").write_text(ADDED)
    collection = library.Library(SAMPLE, added)
    open_file = Path.open

    def read(path, *args, **kwargs):
        if path == saved / "meta/games.csv":
            raise OSError("simulated index read failure")
        return open_file(path, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "open", read)
        assert collection.catalog().unreadable[0].id == ADDED

    assert collection.catalog().entries[ADDED].game.added


@pytest.mark.parametrize("error", [PermissionError, FileNotFoundError])
def test_library_retries_the_original_folder_after_an_io_error(tmp_path, pick, monkeypatch, error):
    collection = library.Library(pick, tmp_path / "added-games")
    stat = os.stat

    def unavailable(path, *args, **kwargs):
        if path == pick:
            raise error("simulated original folder lookup failure")
        return stat(path, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(os, "stat", unavailable)
        if error is FileNotFoundError:
            assert ORIGINAL in collection.catalog().entries
        else:
            with pytest.raises(library.HTTPException, match="Library folders could not be read"):
                collection.catalog()

    assert ADDED in collection.catalog().entries


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_check_reports_library_round_records_that_lose_read_permission(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None

    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    mode = saved_feed.stat().st_mode
    try:
        saved_feed.chmod(0)
        result = check(client, pick)
        assert result["already_in_library"]
        assert result["library_copy_problem"] == "The game's round records could not be read."
    finally:
        saved_feed.chmod(mode)


def test_check_reports_an_added_copy_that_lost_its_rounds(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None

    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    saved_feed.write_text("[]", encoding="utf-8")

    result = check(client, pick)
    assert result["already_in_library"]
    assert result["library_copy_problem"] == "The file contains no rounds for this game."


def test_added_detail_keeps_readable_rounds_and_reports_a_truncated_copy(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    url = "/games/" + ADDED
    assert len(client.get(url).json()["rounds"]) == 2

    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    events = json.loads(saved_feed.read_bytes())
    first_end = next(i for i, env in enumerate(events) if env["events"][0]["type"] == "game-ended-round")
    saved_feed.write_text(json.dumps(events[: first_end + 1]))

    detail = client.get(url)
    assert detail.status_code == 200
    assert detail.json()["missing"].get("rounds") == "The file is missing rounds from the recorded game score."
    assert [round_["number"] for round_ in detail.json()["rounds"]] == [1]


@pytest.mark.parametrize("damage", ["missing", "unreadable", "corrupt", "unusable"])
def test_check_and_detail_report_a_listed_ability_file_that_is_unavailable(client, pick, tmp_path, monkeypatch, damage):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None
    saved_ability = tmp_path / "added-games" / folder_name(ADDED) / "val/casts.json"
    moved = tmp_path / "moved-casts.json"
    open_file = Path.open

    def skip_ability(path, *args, **kwargs):
        if path == saved_ability:
            raise PermissionError("simulated read denial")
        return open_file(path, *args, **kwargs)

    original = saved_ability.read_bytes()
    with monkeypatch.context() as patch:
        if damage == "missing":
            saved_ability.rename(moved)
            problem = "A file listed for this game is missing from its folder."
        elif damage == "unreadable":
            patch.setattr(Path, "open", skip_ability)
            problem = "The game's ability records could not be read."
        elif damage == "corrupt":
            # The file opens, but its contents can't be read as ability records.
            saved_ability.write_text("Corrupt ability records.")
            problem = "The game's ability records could not be read."
        else:
            # The records read on their own, but give a cast's charges used as text.
            unusable = [{**record, "charges_consumed": "1"} for record in json.loads(original)]
            saved_ability.write_text(json.dumps(unusable))
            problem = "The game's ability records could not be read."
        result = check(client, pick)
        assert result["already_in_library"] and result["readable"]
        assert result["library_copy_problem"] is None
        assert result.get("library_records_missing") == problem
        detail = client.get("/games/" + ADDED)
        assert detail.status_code == 200
        assert detail.json()["missing"]["rounds"] == problem
        assert len(detail.json()["rounds"]) == 2

        assert client.get(f"/games/{ADDED}/rounds/1").status_code == 200
        assert ADDED in {game["id"] for game in client.get("/games").json()["games"]}

    if damage == "missing":
        moved.rename(saved_ability)
    saved_ability.write_bytes(original)
    assert check(client, pick)["library_records_missing"] is None


def reverse_sample_cast(source):
    # Add an undo for the invented cast, which has a known charge count before and after it.
    envelopes = json.loads(source.read_text())
    cast_index = next(
        i for i, envelope in enumerate(envelopes) if envelope["events"][0]["type"] == "player-used-ability"
    )
    (cast,) = envelopes[cast_index]["events"]
    envelopes.insert(
        cast_index + 1,
        {
            "occurredAt": "2026-01-01T12:00:16Z",
            "events": [
                {
                    "type": "player-!used-ability",
                    "actor": {"id": cast["actor"]["id"]},
                    "target": {"id": cast["target"]["id"]},
                }
            ],
        },
    )
    source.write_text(json.dumps(envelopes))


@pytest.fixture
def reversed_cast_copy(client, pick, tmp_path):
    reverse_sample_cast(pick / "val/practice.json")
    assert start(client, pick)["status"] == "done"
    return tmp_path / "added-games" / folder_name(ADDED)


@pytest.mark.parametrize("finished", [True, False], ids=["finished", "unfinished"])
@pytest.mark.parametrize("first", ["find-games", "round-route"])
def test_saved_copy_recovers_from_an_ability_record_that_breaks_the_timeline(
    client, pick, reversed_cast_copy, finished, first
):
    ability = reversed_cast_copy / "val/casts.json"
    records = json.loads(ability.read_text())
    records[0]["charges_consumed"] = 0.5
    ability.write_text(json.dumps(records))
    if not finished:
        index = reversed_cast_copy / "meta/games.csv"
        index.write_text(index.read_text().replace(",true,true,", ",true,false,"))

    reason = library.ABILITIES_UNREADABLE if finished else library.UNFINISHED

    def check_game():
        result = check(client, pick)
        assert result["already_in_library"]
        assert result["library_copy_problem"] is None
        assert result["library_records_missing"] == reason

    def check_round():
        response = client.get(f"/games/{ADDED}/rounds/1")
        assert response.status_code == 200
        replay = response.json()
        assert all(event["kind"] != "cast" for event in replay["events"])
        assert {
            ability["charges"]
            for sample in replay["players"]
            if sample["player_id"] == "kite"
            for ability in sample["abilities"] or []
        } == {2}

    checks = (check_game, check_round) if first == "find-games" else (check_round, check_game)
    for verify in checks:
        verify()
    detail = client.get("/games/" + ADDED).json()
    assert detail["missing"]["rounds"] == reason


def damage_opening_charge(path):
    envelopes = json.loads(path.read_text())
    started = next(env["events"][0] for env in envelopes if env["events"][0]["type"] == "game-started-round")
    started["seriesState"]["games"][0]["teams"][0]["players"][0]["abilities"][0]["charges"] = 1.5
    path.write_text(json.dumps(envelopes))


def test_saved_copy_with_a_broken_round_timeline_cannot_be_opened(client, pick, reversed_cast_copy):
    damage_opening_charge(reversed_cast_copy / "val/feed.json")
    result = check(client, pick)
    assert result["already_in_library"]
    assert result["library_copy_problem"] == library.ROUNDS_UNREADABLE
    assert result["library_records_missing"] is None
    assert client.get(f"/games/{ADDED}/rounds/1").status_code == 503


@pytest.mark.parametrize("broken_file", ["rounds", "round-times", "round-positions", "abilities"])
def test_find_games_keeps_an_originals_link_and_names_the_broken_records(tmp_path, pick, broken_file):
    original = shutil.copytree(pick, tmp_path / "original")
    source = original / "val/practice.json"
    if broken_file == "rounds":
        damage_opening_charge(source)
        reason = library.ROUNDS_UNREADABLE
    elif broken_file == "round-times":
        # One update in round 1 gives its time without a time zone, so it can't be put in order with the others.
        envelopes = json.loads(source.read_text())
        cast = next(env for env in envelopes if env["events"][0]["type"] == "player-used-ability")
        cast["occurredAt"] = cast["occurredAt"].removesuffix("Z")
        source.write_text(json.dumps(envelopes))
        reason = library.ROUNDS_UNREADABLE
    elif broken_file == "round-positions":
        place_opening_player(source, "NaN")
        reason = library.ROUNDS_UNREADABLE
    else:
        reverse_sample_cast(source)
        ability = original / "val/casts.json"
        records = json.loads(ability.read_text())
        records[0]["charges_consumed"] = 0.5
        ability.write_text(json.dumps(records))
        reason = library.ABILITIES_UNREADABLE
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    url = f"/games/{ADDED}"
    detail = client.get(url)
    assert detail.status_code == 200
    assert "rounds" not in detail.json()["missing"]
    before = client.get(f"{url}/rounds/1")
    assert before.status_code == 503

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["game_id"] == ADDED and not result["game"]["added"]
    assert result["library_copy_problem"] is None
    assert result["library_records_missing"] == reason
    assert client.get(url).json() == detail.json()
    assert client.get(f"{url}/rounds/1").json() == before.json()


def test_find_games_retries_a_temporary_original_timeline_failure(tmp_path, pick, monkeypatch):
    original = shutil.copytree(pick, tmp_path / "original")
    client = signed_in_client(original, library_dir=tmp_path / "added-games")
    build = library.RoundData.timeline
    failed = False

    def timeline(round_, game_id):
        nonlocal failed
        if not failed:
            failed = True
            raise OSError("simulated timeline I/O failure")
        return build(round_, game_id)

    monkeypatch.setattr(library.RoundData, "timeline", timeline)
    failed_check = check(client, pick)
    assert failed_check["already_in_library"]
    assert failed_check["library_copy_problem"] == library.ROUNDS_UNREADABLE

    recovered = check(client, pick)
    assert recovered["readable"] and recovered["already_in_library"]
    assert recovered["library_copy_problem"] is None
    assert recovered["library_records_missing"] is None


def test_check_and_detail_report_a_saved_copy_marked_unfinished(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None
    index = tmp_path / "added-games" / folder_name(ADDED) / "meta/games.csv"
    original = index.read_text()
    header, row = original.splitlines()
    values = dict(zip(header.split(","), row.split(","), strict=True))
    assert values["finished"] == "true"
    values["finished"] = "false"
    index.write_text(header + "\n" + ",".join(values.values()) + "\n")

    problem = "This game is marked as unfinished."
    result = check(client, pick)
    assert result["already_in_library"] and result["library_copy_problem"] is None
    assert result["library_records_missing"] == problem
    detail = client.get("/games/" + ADDED)
    assert detail.status_code == 200 and detail.json()["missing"]["rounds"] == problem

    index.write_text(original)
    assert check(client, pick)["library_records_missing"] is None


def test_check_reads_changed_library_round_records_again(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None

    saved_feed = tmp_path / "added-games" / folder_name(ADDED) / "val/feed.json"
    info = saved_feed.stat()
    saved_feed.write_bytes(b"x" * info.st_size)
    os.utime(saved_feed, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000_000))

    assert check(client, pick)["library_copy_problem"] == "The game's round records could not be read."


def test_check_validates_the_added_copy_again_when_its_recorded_score_changes(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    assert check(client, pick)["library_copy_problem"] is None

    index = tmp_path / "added-games" / folder_name(ADDED) / "meta/games.csv"
    index.write_text(index.read_text().replace("Cloud9,1,", "Cloud9,2,"))

    result = check(client, pick)
    assert result["readable"] and result["already_in_library"]
    assert result["game"]["teams"][0]["rounds_won"] == 2
    assert result["library_copy_problem"] is None
    assert result["library_records_missing"] == "The file is missing rounds from the recorded game score."


@pytest.mark.parametrize("damage", ["score", "legacy-score", "missing-index"])
def test_remove_unreadable_added_game_and_reimport(client, pick, tmp_path, damage):
    assert start(client, pick)["status"] == "done"
    assert ADDED in {game["id"] for game in client.get("/games").json()["games"]}
    (folder,) = (tmp_path / "added-games").iterdir()
    index = folder / "meta/games.csv"
    if damage == "legacy-score":
        (folder / "game-id").unlink()
    if damage in {"score", "legacy-score"}:
        index.write_text(index.read_text().replace("Cloud9,1,", "Cloud9,unknown,"))
    else:
        index.unlink()

    listing = client.get("/games").json()
    assert [game["id"] for game in listing["games"]] == [ORIGINAL]
    (problem,) = listing["unreadable"]
    assert problem["id"] == ADDED and problem["added"] and problem["reason"]

    restarted = signed_in_client(SAMPLE, library_dir=folder.parent)
    assert restarted.delete("/library/games/" + ADDED).status_code == 204
    assert not folder.exists()
    assert restarted.get("/games").json()["unreadable"] == []
    assert start(restarted, pick)["status"] == "done"
    assert restarted.get("/games/" + ADDED).status_code == 200


def test_remove_refuses_link_to_external_game(tmp_path, pick):
    library = tmp_path / "added-games"
    library.mkdir()
    link = library / folder_name(ADDED)
    link.symlink_to(pick, target_is_directory=True)
    client = signed_in_client(SAMPLE, library_dir=library)
    assert client.delete("/library/games/" + ADDED).status_code == 404
    assert link.is_symlink() and (pick / "meta/games.csv").is_file()


def test_unreadable_original_keeps_precedence_over_stored_copy(client, pick, tmp_path):
    assert start(client, pick)["status"] == "done"
    games = pick / "meta/games.csv"
    games.write_text(games.read_text().replace("Cloud9,1,", "Cloud9,unknown,"))
    directory = tmp_path / "added-games"
    restarted = signed_in_client(pick, library_dir=directory)
    listing = restarted.get("/games").json()
    assert listing["games"] == []
    (problem,) = listing["unreadable"]
    assert problem["id"] == ADDED and not problem["added"]
    assert restarted.delete("/library/games/" + ADDED).status_code == 409
    assert (directory / folder_name(ADDED)).is_dir() and games.is_file()


def test_refuse_removal_when_storage_redirects_after_startup(tmp_path, pick):
    directory = tmp_path / "library"
    client = signed_in_client(SAMPLE, library_dir=directory)
    assert start(client, pick)["status"] == "done"
    external = directory.rename(tmp_path / "moved")
    directory.symlink_to(external, target_is_directory=True)
    assert client.delete("/library/games/" + ADDED).status_code == 503
    assert (external / folder_name(ADDED)).is_dir()


@pytest.fixture
def unscored_game(pick):
    index = pick / "meta/games.csv"
    index.write_text(index.read_text().replace("Cloud9,1,red,Team Liquid,1", "Cloud9,,red,Team Liquid,"))
    return pick


def test_blank_scores_preserve_complete_rounds_and_missing_scores(client, unscored_game):
    assert check(client, unscored_game)["readable"]
    assert start(client, unscored_game)["status"] == "done"
    detail = client.get("/games/" + ADDED).json()
    assert [r["number"] for r in detail["rounds"]] == [1, 2]
    for team in detail["game"]["teams"]:
        assert team["rounds_won"] is None and team["missing"]["rounds_won"]


@pytest.mark.parametrize(
    "damage",
    [
        "gap",
        "repeated-start",
        "repeated-end",
        "repeated-result",
        "missing-number",
        "wrong-end",
        "unknown-winner",
        "two-winners",
    ],
)
def test_blank_scores_cannot_hide_malformed_rounds(client, unscored_game, damage):
    feed = unscored_game / "val/practice.json"
    frames = json.loads(feed.read_bytes())
    last = frames[-1]["events"][0]
    results = last["seriesState"]["games"][0]["segments"]
    starts = [i for i, frame in enumerate(frames) if frame["events"][0]["type"] == "game-started-round"]
    if damage == "gap":
        for event in (frames[starts[-1]]["events"][0], last):
            event["target"]["state"]["sequenceNumber"] = 3
        results[-1]["sequenceNumber"] = 3
    elif damage == "repeated-start":
        frames.insert(starts[-1], frames[starts[-1]])
    elif damage == "repeated-end":
        frames.append(frames[-1])
    elif damage == "repeated-result":
        results.append(results[-1])
    elif damage == "missing-number":
        frames[starts[-1]]["events"][0]["target"] = {"id": "unknown"}
    elif damage == "wrong-end":
        last["target"]["state"]["sequenceNumber"] = 3
    elif damage == "unknown-winner":
        next(t for t in results[-1]["teams"] if t["won"])["id"] = "invented-stranger"
    elif damage == "two-winners":
        for team in results[-1]["teams"]:
            team["won"] = True
    feed.write_text(json.dumps(frames))

    result = check(client, unscored_game)
    assert not result["readable"] and "round" in result["message"].lower()
    assert start(client, unscored_game)["status"] == "failed"
    assert client.get("/games/" + ADDED).status_code == 404


def test_one_missing_score_still_checks_the_other_team(client, unscored_game):
    index = unscored_game / "meta/games.csv"
    index.write_text(index.read_text().replace("Cloud9,,", "Cloud9,0,"))
    assert not check(client, unscored_game)["readable"]
    assert start(client, unscored_game)["status"] == "failed"


def test_rolled_back_round_attempt_can_repeat_its_number(client, unscored_game):
    feed = unscored_game / "val/practice.json"
    frames = json.loads(feed.read_bytes())
    i = next(i for i, frame in enumerate(frames) if frame["events"][0]["type"] == "game-started-round")
    undo = deepcopy(frames[i])
    undo["events"][0]["type"] = "game-!started-round"
    frames[i:i] = [frames[i], undo]
    feed.write_text(json.dumps(frames))
    assert start(client, unscored_game)["status"] == "done"
