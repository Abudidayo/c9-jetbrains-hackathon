"""Library search and filters with the invented practice game and invented card metadata."""

from dataclasses import replace
from datetime import UTC, datetime

import pytest
from auth_helpers import signed_in_client
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE, Catalog, catalog
from scouter.library import Library
from scouter.library_games import LibraryQuery, query_library
from scouter.models import UnreadableGame
from scouter.store import CoachStore

PRACTICE_ID = "practice.1.ascent"
PATH = "/library/games"


@pytest.fixture
def library(monkeypatch, tmp_path):
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    green = blue.model_copy(update={"id": "green", "name": "Practice Green"})
    games = [
        sample.game.model_copy(
            update={"started_at": datetime(2030, 1, 2, tzinfo=UTC), "event": "Practice Cup", "stage": "Final"}
        ),
        sample.game.model_copy(
            update={
                "id": "older",
                "started_at": datetime(2030, 1, 1, tzinfo=UTC),
                "map": "Haven",
                "teams": [green, blue],
                "event": "Practice Cup",
                "stage": "Groups",
            }
        ),
        sample.game.model_copy(
            update={
                "id": "undated",
                "started_at": None,
                "map": None,
                "teams": [red],
                "event": None,
                "stage": None,
                "added": True,
            }
        ),
        sample.game.model_copy(update={"id": "local-invented-fixture", "source": "local"}),
    ]
    listing = Catalog(
        {game.id: replace(sample, game=game) for game in games},
        [UnreadableGame(id="unreadable", reason="Invented unreadable game.")],
    )
    monkeypatch.setattr(Library, "catalog", lambda self, *, refresh=False: listing)
    api = signed_in_client(SAMPLE, tmp_path / "work")
    for game_id, status in ((PRACTICE_ID, "Done"), ("older", "In progress")):
        saved = api.put(
            f"/work/games/{game_id}/evaluation",
            json={
                "schema_version": 1,
                "status": status,
                "updated_at": "2030-01-03T12:00:00Z",
                "content": {"title": "", "blocks": []},
            },
        )
        assert saved.status_code == 204
    return api


def request(api, **query):
    response = api.post(PATH, json={"source": "invented"} | query)
    assert response.status_code == 200
    return response.json()


def ids(result):
    return [card["game"]["id"] for card in result["games"]]


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ({}, [PRACTICE_ID, "older", "undated"]),
        ({"search": "  FINAL\ncup ASCENT  cloud9  liquid "}, [PRACTICE_ID]),
        ({"search": "practice cup nonexistent"}, []),
        ({"team_id": "blue"}, [PRACTICE_ID, "older"]),
        ({"team_id": "red"}, [PRACTICE_ID, "undated"]),
        ({"map_name": "Haven"}, ["older"]),
        ({"evaluation": "Done", "statuses": {PRACTICE_ID: "Not started"}}, [PRACTICE_ID]),
        ({"evaluation": "In progress"}, ["older"]),
        ({"evaluation": "Not started"}, ["undated"]),
        ({"order": "oldest"}, ["older", PRACTICE_ID, "undated"]),
        (
            {
                "team_id": "blue",
                "map_name": "Haven",
                "evaluation": "In progress",
                "order": "oldest",
                "search": "groups",
            },
            ["older"],
        ),
    ],
)
def test_library_search_filters_order_and_choices(library, query, expected):
    result = request(library, **query)
    assert ids(result) == expected
    assert (result["matching_games"], result["total_games"]) == (len(expected), 3)
    assert [(team["name"], team["games"]) for team in result["teams"]] == [
        ("Cloud9", 2),
        ("Practice Green", 1),
        ("Team Liquid", 2),
    ]
    assert result["maps"] == ["Ascent", "Haven"]
    assert result["unreadable_games"] == 1
    assert result["unreadable"][0]["id"] == "unreadable"


def test_library_keeps_sources_and_missing_fields_separate(library):
    assert ids(request(library, source="local")) == ["local-invented-fixture"]
    undated = request(library, evaluation="Not started")["games"][0]
    assert undated["status"] == "Not started"
    assert undated["game"]["added"] is True
    assert undated["game"]["map"] is None
    assert undated["game"]["started_at"] is None
    assert {"map", "started_at"} <= undated["game"]["missing"].keys()


def test_library_can_show_a_game_with_unreadable_evaluation(library, tmp_path):
    evaluation = CoachStore(tmp_path / "work").game_dir(PRACTICE_ID) / "evaluation.json"
    evaluation.write_text("unreadable")
    first = request(library)["games"][0]
    assert first["game"]["id"] == PRACTICE_ID
    assert first["status"] is None
    assert first["missing"]["status"]
    assert ids(request(library, evaluation="Not started")) == ["undated"]


def test_hosted_library_reads_tab_status_for_this_request_only():
    api = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")
    assert ids(request(api, source="local")) == []
    result = request(api, statuses={PRACTICE_ID: "Done", "invented-other-id": "Done"}, evaluation="Done")
    assert ids(result) == [PRACTICE_ID]
    assert result["games"][0]["status"] == "Done"
    assert ids(request(api, evaluation="Done")) == []
    assert request(api, evaluation="Not started")["games"][0]["status"] == "Not started"
    assert api.get("/work/evaluation-statuses").status_code == 404


def test_a_team_recorded_without_an_id_is_its_own_choice_found_by_its_name():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    nameless = sample.game.model_copy(update={"id": "no-id", "teams": [blue, red.model_copy(update={"id": ""})]})
    listing = Catalog({game.id: replace(sample, game=game) for game in (sample.game, nameless)}, [])
    query = LibraryQuery(source="invented", statuses={})

    result = query_library(listing, query, None)
    assert [(team.id, team.name, team.games) for team in result.teams] == [
        (blue.id, blue.name, 2),
        ("", red.name, 1),
        (red.id, red.name, 1),
    ]
    by_name = query_library(listing, query.model_copy(update={"team_name": red.name}), None)
    assert [card.game.id for card in by_name.games] == ["no-id"]
    by_id = query_library(listing, query.model_copy(update={"team_id": red.id}), None)
    assert [card.game.id for card in by_id.games] == [PRACTICE_ID]


def test_blank_ids_names_and_map_names_read_as_in_my_team():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams

    def game(game_id, map_name, *teams):
        return sample.game.model_copy(update={"id": game_id, "map": map_name, "teams": list(teams)})

    games = [
        game("spaced-map", " Ascent ", blue, red),
        game("blank-map", "  ", blue, red),
        game("blank-id", "HAVEN", blue, red.model_copy(update={"id": "  "})),
        game("blank-name", "Haven", blue, red.model_copy(update={"id": "", "name": "  "})),
    ]
    listing = Catalog({game.id: replace(sample, game=game) for game in games}, [])

    def found(**query):
        result = query_library(listing, LibraryQuery(source="invented", statuses={}, **query), None)
        return sorted(card.game.id for card in result.games)

    everything = sorted(game.id for game in games)
    result = query_library(listing, LibraryQuery(source="invented", statuses={}), None)
    assert [(team.id, team.name, team.games) for team in result.teams] == [
        (blue.id, blue.name, 4),
        ("", red.name, 1),
        (red.id, red.name, 2),
    ]
    assert result.maps == ["Ascent", "Haven"]
    assert found(map_name="Ascent") == found(map_name=" Ascent ") == ["spaced-map"]
    assert found(map_name="haven") == ["blank-id", "blank-name"]
    assert found(map_name="  ") == everything
    assert found(team_name=red.name) == ["blank-id"]
    assert found(team_id="") == found(team_id="  ") == found(team_name="") == found(team_name="  ") == []


def test_both_pages_list_teams_in_one_order(monkeypatch, tmp_path):
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    # A-Z by the names the pages show. Two teams are known only by a name that reads the same.
    opponents = [
        ("a", "alpha"),
        ("e", "Éclair"),
        ("", " Foxes"),
        ("", "Foxes"),
        ("p", "Red Pandas"),
        ("r", "Red  Zebras"),
        ("u", None),
        ("z", " Zulu"),
    ]
    games = [
        sample.game.model_copy(
            update={
                "id": f"game-{day}",
                "started_at": datetime(2030, 1, day, tzinfo=UTC),
                "teams": [blue, red.model_copy(update={"id": team_id, "name": name})],
            }
        )
        for day, (team_id, name) in enumerate(reversed(opponents), start=1)
    ]
    listing = Catalog({game.id: replace(sample, game=game) for game in games}, [])
    monkeypatch.setattr(Library, "catalog", lambda self, *, refresh=False: listing)
    api = signed_in_client(SAMPLE, tmp_path / "work")

    def listed(teams):
        return [(team["id"], team["name"]) for team in teams]

    source = {"source": "invented"}
    with_blue = [opponents[0], ("blue", blue.name), *opponents[1:]]
    assert listed(request(api)["teams"]) == with_blue
    overview = api.get("/teams/overview", params={"team_id": "blue"} | source).json()
    assert listed(overview["opponents"]) == opponents
    with_ids = [team for team in with_blue if team[0]]
    assert listed(api.get("/teams", params=source).json()["teams"]) == with_ids


@pytest.mark.parametrize(
    ("recorded", "on_card"),
    [
        ("Play-Offs", "Playoffs"),
        ("Play-Offs決勝", "Playoffs"),
        ("Group Stage", "Groups"),
        ("Semi Final", "Semifinals"),
        ("Quarter-Final", "Quarterfinals"),
        ("Grand Final", "Grand Finals"),
        ("Showmatch", "Showmatch"),
    ],
)
def test_search_finds_a_stage_as_recorded_and_as_the_card_shows_it(recorded, on_card):
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    games = [
        sample.game.model_copy(update={"id": f"game-{number}", "stage": stage})
        for number, stage in enumerate((recorded, "Swiss", "Grand Finale", None))
    ]
    listing = Catalog({game.id: replace(sample, game=game) for game in games}, [])

    def found(search):
        result = query_library(listing, LibraryQuery(source="invented", search=search, statuses={}), None)
        return [card.game.stage for card in result.games]

    assert recorded in found(recorded)
    assert found(on_card) == [recorded]


@pytest.mark.parametrize(("recorded", "typed"), [("Éclair Océan", "ocean ECLAIR"), ("Eclair Ocean", "océan")])
def test_search_ignores_accents(recorded, typed):
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    game = sample.game.model_copy(update={"id": "accents", "teams": [blue, red.model_copy(update={"name": recorded})]})
    listing = Catalog({PRACTICE_ID: sample, game.id: replace(sample, game=game)}, [])

    result = query_library(listing, LibraryQuery(source="invented", search=typed, statuses={}), None)
    assert [card.game.id for card in result.games] == ["accents"]


def test_library_pages_keep_one_order_and_the_whole_library_counts():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    # Invented games: some share a start time, two have no date, and every third is on Haven.
    games = [
        sample.game.model_copy(
            update={
                "id": f"game-{number:02}",
                "started_at": None if number in (3, 11) else datetime(2030, 1, 1 + number // 2, tzinfo=UTC),
                "map": "Haven" if number % 3 == 0 else "Ascent",
                "event": f"Invented Cup {number}",
            }
        )
        for number in range(25)
    ]
    listing = Catalog(
        {game.id: replace(sample, game=game) for game in games},
        [UnreadableGame(id="unreadable", reason="Invented unreadable game.")],
    )

    def query(**fields):
        return query_library(listing, LibraryQuery(source="invented", statuses={}, **fields), None)

    def paged(size, **fields):
        pages = [query(offset=offset, limit=size, **fields) for offset in range(0, 30, size)]
        for page in pages:
            assert (page.total_games, page.unreadable_games, page.maps) == (25, 1, ["Ascent", "Haven"])
            assert [(team.name, team.games) for team in page.teams] == [(blue.name, 25), (red.name, 25)]
        assert {page.matching_games for page in pages} == {query(**fields).matching_games}
        return [card.game.id for page in pages for card in page.games]

    for fields in (
        {},
        {"order": "oldest"},
        {"map_name": "haven"},
        {"search": "cup 1"},
        {"map_name": "Ascent", "search": "1"},
    ):
        everything = [card.game.id for card in query(**fields).games]
        assert everything
        for size in (1, 2, 7, 25):
            assert paged(size, **fields) == everything

    haven = query(map_name="Haven", offset=2, limit=3)
    assert [card.game.id for card in haven.games] == ["game-18", "game-15", "game-12"]
    assert (haven.matching_games, haven.total_games) == (9, 25)
    searched = query(search="cup 1", order="oldest", offset=0, limit=2)
    # "1" is found in games 1, 10 to 19 and 21. Game 11 has no date, so it comes last.
    assert [card.game.id for card in searched.games] == ["game-01", "game-10"]
    assert searched.matching_games == 12

    past_the_end = query(offset=25, limit=10)
    assert past_the_end.games == []
    assert (past_the_end.matching_games, past_the_end.total_games) == (25, 25)
    assert query(map_name="Haven", offset=100, limit=1).games == []


def test_library_pages_over_the_api_with_statuses_and_the_my_team_limits(library):
    first = request(library, offset=0, limit=2)
    second = request(library, offset=2, limit=2)
    assert ids(first) + ids(second) == [PRACTICE_ID, "older", "undated"]
    assert [card["status"] for card in first["games"] + second["games"]] == ["Done", "In progress", "Not started"]
    assert {(page["matching_games"], page["total_games"], page["unreadable_games"]) for page in (first, second)} == {
        (3, 3, 1)
    }
    assert first["teams"] == second["teams"]
    done = request(library, evaluation="In progress", offset=0, limit=1)
    assert (ids(done), done["matching_games"]) == (["older"], 1)
    assert ids(request(library, offset=3, limit=1)) == []

    for bad in ({"offset": -1}, {"limit": 0}, {"limit": 101}):
        assert library.post(PATH, json={"source": "invented"} | bad).status_code == 422


def test_games_shared_with_the_coach_are_searched_filtered_sorted_and_counted_with_their_own():
    sample = catalog(SAMPLE).entries[PRACTICE_ID]
    blue, red = sample.game.teams
    games = [
        sample.game.model_copy(update={"id": "newer", "started_at": datetime(2030, 1, 3, tzinfo=UTC), "map": "Ascent"}),
        sample.game.model_copy(update={"id": "older", "started_at": datetime(2030, 1, 1, tzinfo=UTC), "map": "Haven"}),
    ]
    listing = Catalog({game.id: replace(sample, game=game) for game in games}, [])
    shared = [
        {"room": "room-a", "game_id": "older", "status": "Done"},
        {"room": "room-b", "game_id": "newer", "status": None},
        # A game that isn't in this source has no card.
        {"room": "room-c", "game_id": "elsewhere", "status": "Done"},
    ]

    def cards(**fields):
        result = query_library(listing, LibraryQuery(source="invented", statuses={}, shared=shared, **fields), None)
        return [(card.game.id, card.room, card.status) for card in result.games], result

    everything, result = cards()
    assert everything == [
        ("newer", None, "Not started"),
        ("newer", "room-b", None),
        ("older", None, "Not started"),
        ("older", "room-a", "Done"),
    ]
    assert (result.matching_games, result.total_games) == (4, 4)
    assert [(team.id, team.games) for team in result.teams] == [(blue.id, 4), (red.id, 4)]
    assert cards(order="oldest")[0] == [everything[2], everything[3], everything[0], everything[1]]
    found, result = cards(search="haven")
    assert found == everything[2:]
    assert (result.matching_games, result.total_games) == (2, 4)
    assert cards(map_name="Ascent")[0] == everything[:2]
    assert cards(evaluation="Done")[0] == [("older", "room-a", "Done")]
    assert cards(offset=1, limit=2)[0] == everything[1:3]
