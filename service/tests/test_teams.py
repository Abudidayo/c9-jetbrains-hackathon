"""My team counts and saved choices, using invented reports and the invented practice game."""

import csv
import json
import os
import shutil
import sys
from contextlib import nullcontext
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path

import pytest
from auth_helpers import signed_in_client
from fastapi import FastAPI
from fastapi.testclient import TestClient

from scouter.agents import AGENT_NAMES
from scouter.app import create_app
from scouter.catalog import SAMPLE, Catalog, catalog
from scouter.feed import read_game
from scouter.models import PlayerSample, Timeline
from scouter.teams import (
    LibraryTeam,
    PlayerGame,
    entry_version,
    filter_games,
    game_players,
    named_teams,
    player_summary,
    summarize_team,
    team_games,
    teams_router,
)

SOURCE = {"source": "invented"}
SAMPLE_ID = "practice.1.ascent"
# Copies of the invented sample stand in for local games under their own series ID (see local_copy).
LOCAL_SERIES = "practice-copy"
PRACTICE_ID = f"{LOCAL_SERIES}.1.ascent"
# A second map in the local copy's series.
BIND_ROW = f"val,{LOCAL_SERIES},bind,1,true,true,Bind,2026-01-01T13:00:00Z,blue,Cloud9,1,red,Team Liquid,1\n"


def local_copy(destination, **options):
    """Copy the invented sample to stand in for a local game.

    A copy that keeps the sample's game ID or its invented source stays invented, so this copy gets its own
    series ID and leaves out the source column, as test_library's copy_local_game does.
    """
    folder = shutil.copytree(SAMPLE, destination, **options)
    index = folder / "meta/games.csv"
    with index.open(newline="") as stream:
        reader = csv.DictReader(stream)
        fields = [name for name in reader.fieldnames if name != "source"]
        rows = list(reader)
    with index.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, fields, extrasaction="ignore", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    for path in (index, folder / "val/series.csv"):
        path.write_text(path.read_text().replace("practice,", f"{LOCAL_SERIES},"))
    return folder


def test_hosted_teams_only_read_the_invented_sample():
    api = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")
    assert api.get("/teams", params={"source": "local"}).json() == {"teams": []}
    teams = api.get("/teams", params=SOURCE).json()["teams"]
    assert [(team["id"], team["name"]) for team in teams] == [
        ("blue", "Cloud9"),
        ("sentinels", "Sentinels"),
        ("red", "Team Liquid"),
    ]
    assert api.get("/work/my-team").status_code == 404

    # Team Liquid played only the invented practice game, which ends level. The full match has its own tests.
    team = api.get("/teams/overview", params={"team_id": "red"} | SOURCE).json()
    # The invented practice game ends level. Keep it in the Library without inventing a result.
    record = team["record"]
    assert "draws" not in record
    assert record["wins"] is None and record["losses"] is None
    assert record["scored_games"] == 0
    assert set(record["missing"]) == {"wins", "losses"}
    # A level game has a final score, so the reason names decided games, never a missing score.
    assert record["missing"]["wins"] == "None of this team's Library games was decided: each score is level or missing."
    (card,) = team["game_list"]["games"]
    assert card["outcome"] is None and card["missing"]["outcome"]
    assert api.get("/teams/games", params={"team_id": "red", "result": "draw"} | SOURCE).status_code == 422
    (recent,) = team["recent"]["games"]
    assert (recent["game_id"], recent["outcome"]) == (SAMPLE_ID, None)
    assert recent["missing"]["outcome"]
    assert team["games_with_players"] == 1
    (player,) = team["players"]
    assert (player["name"], player["main_agent"]) == ("Fern", "Sage")
    assert player["agents"] == [{"agent": "Sage", "games": 1}]
    assert player["kd"] is None
    assert player["missing"]["kd"]

    assert api.get("/teams/games", params={"team_id": "red"} | SOURCE | {"result": "win"}).json() == {
        "games": [],
        "matching_games": 0,
        "total_games": 1,
    }


@pytest.mark.parametrize(
    "team_id",
    ["academy/blue", "academy/games", "..", "50% & more?"],
    ids=["slash", "ends-like-a-route", "dot-segment", "query-characters"],
)
def test_my_team_opens_a_team_whatever_its_id_holds(tmp_path, team_id):
    # Team IDs come from the feed, so one can hold any text. It travels as a query parameter, so none of it can
    # change which route answers.
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    text = index.read_text()
    assert text.count(",blue,Cloud9,") == 1
    index.write_text(text.replace(",blue,Cloud9,", f",{team_id},Cloud9,"))
    report = games / "val/practice.json"
    text = report.read_text()
    assert text.count('"blue"') == 9
    report.write_text(text.replace('"blue"', json.dumps(team_id)))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    teams = api.get("/teams", params=local).json()["teams"]
    assert [team["id"] for team in teams] == [team_id, "red"]
    overview = api.get("/teams/overview", params={"team_id": team_id} | local)
    assert overview.status_code == 200
    team = overview.json()["team"]
    assert (team["id"], team["name"]) == (team_id, "Cloud9")
    assert [player["name"] for player in overview.json()["players"]] == ["Kite"]
    listed = api.get("/teams/games", params={"team_id": team_id} | local)
    assert listed.status_code == 200
    assert [game["game"]["id"] for game in listed.json()["games"]] == [PRACTICE_ID]


def test_a_blank_name_in_a_newer_game_keeps_the_older_team_name():
    # Two invented games with the same team ID and different recorded names.
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    blue, red = sample.game.teams
    entries = [
        replace(
            sample,
            game=sample.game.model_copy(
                update={
                    "id": f"example-{day}",
                    "started_at": datetime(2030, 1, day, tzinfo=UTC),
                    "teams": [blue.model_copy(update={"name": name}), red],
                }
            ),
        )
        for day, name in [(1, "Practice Blue"), (2, "   ")]
    ]
    assert named_teams(entries)[blue.id].name == "Practice Blue"


def test_a_blank_name_in_a_newer_game_keeps_the_older_opponent_name():
    # Two invented games against the same opponent, with the newer name left blank.
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    blue, red = sample.game.teams
    entries = [
        replace(
            sample,
            game=sample.game.model_copy(
                update={
                    "id": f"example-{day}",
                    "started_at": datetime(2030, 1, day, tzinfo=UTC),
                    "teams": [blue, red.model_copy(update={"name": name})],
                }
            ),
        )
        for day, name in [(1, "Practice Red"), (2, "   ")]
    ]

    team = summarize_team(LibraryTeam(id=blue.id, name=blue.name), team_games(entries, blue.id), lambda _: {})
    assert [(opponent.id, opponent.name, opponent.games) for opponent in team.opponents] == [
        (red.id, "Practice Red", 2)
    ]


def test_saved_choice_drives_the_overview_after_restart(tmp_path):
    first = signed_in_client(SAMPLE, tmp_path / "work")
    assert first.get("/work/my-team").status_code == 404
    assert first.put("/work/my-team", json={"team_id": "blue"}).status_code == 204

    for selected in ("blue", "red"):
        restarted = signed_in_client(SAMPLE, tmp_path / "work")
        assert restarted.get("/work/my-team").json() == {"team_id": selected}
        overview = restarted.get("/teams/overview", params={"team_id": selected} | SOURCE).json()
        assert overview["team"]["id"] == selected
        assert overview["game_list"]["games"][0]["game"]["id"] == SAMPLE_ID
        assert restarted.put("/work/my-team", json={"team_id": "red"}).status_code == 204


def test_empty_team_reports_no_matches_or_observations():
    api = signed_in_client(SAMPLE)
    empty = api.get("/teams/overview", params={"team_id": "invented-removed-team"} | SOURCE).json()
    assert empty["team"]["name"] is None
    assert empty["team"]["missing"]["name"]
    assert empty["game_list"] == {"games": [], "matching_games": 0, "total_games": 0}
    for field in ("wins", "losses"):
        assert empty["record"][field] is None
        assert empty["record"]["missing"][field]
    assert empty["recent"]["games"] is None
    assert empty["recent"]["missing"]["games"]
    assert empty["players"] is None
    assert empty["missing"]["players"]


def make_matches():
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    blue, red = sample.game.teams
    entries = []
    for day in range(1, 14):
        date = datetime(2030, 1, day, tzinfo=UTC) if day != 13 else None
        red_score = 5 if day % 2 else 13
        blue_score = 13 if day % 2 else 5
        if day == 11:
            blue_score = None
        game = sample.game.model_copy(
            update={
                "id": f"example-{day:02}",
                "started_at": date,
                "map": "Ascent" if day < 10 else "Haven",
                "teams": [
                    blue.model_copy(update={"rounds_won": blue_score}),
                    red.model_copy(update={"rounds_won": red_score}),
                ],
            }
        )
        entries.append(replace(sample, game=game))
    return team_games(entries, "blue")


def test_record_and_form_keep_missing_scores_and_undated_games_distinct():
    matches = make_matches()

    def read_players(entry):
        if entry.game.id == "example-12":
            return {"practice": PlayerGame("blue", "Practice", {"Jett", "Omen"}, 7, 2)}
        if entry.game.id == "example-10":
            return {"practice": PlayerGame("blue", "Older name", {"Omen"}, 3, 3)}
        if entry.game.id == "example-09":
            return {"practice": PlayerGame("blue")}
        raise OSError("Invented missing feed")

    overview = summarize_team(LibraryTeam(id="blue", name="Invented Blue"), matches, read_players)
    record = overview.record
    assert (record.wins, record.losses, record.scored_games) == (6, 6, 12)
    assert overview.recent.shown_games == 10
    assert overview.recent.dated_games == 12
    assert (overview.recent.undated_games, overview.recent.total_games) == (1, 13)
    assert [game.game_id for game in overview.recent.games] == [f"example-{day:02}" for day in range(3, 13)]
    unknown = overview.recent.games[-2]
    assert unknown.outcome is None
    assert unknown.missing["outcome"]
    assert overview.games_with_players == 3
    (player,) = overview.players
    assert (player.name, player.main_agent) == ("Practice", "Omen")
    assert [(agent.agent, agent.games) for agent in player.agents] == [("Omen", 2), ("Jett", 1)]
    assert (player.games_with_agent, player.observed_games) == (2, 3)
    assert (player.kd.ratio, player.kd.kills, player.kd.deaths, player.kd.games) == (2.0, 10, 5, 2)
    assert overview.opponents[0].games == 13


def test_a_decisive_score_counts_without_an_opponent_id_but_a_level_score_does_not():
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    blue, red = sample.game.teams

    def game(game_id, blue_score, red_score, red_id):
        teams = [
            blue.model_copy(update={"rounds_won": blue_score}),
            red.model_copy(update={"id": red_id, "rounds_won": red_score}),
        ]
        return replace(sample, game=sample.game.model_copy(update={"id": game_id, "teams": teams}))

    matches = team_games([game("example-win", 13, 8, ""), game("example-level", 12, 12, red.id)], blue.id)
    assert [(match.opponent, match.outcome) for match in matches] == [
        (LibraryTeam(id="", name=red.name), "win"),
        (LibraryTeam(id=red.id, name=red.name), None),
    ]
    overview = summarize_team(LibraryTeam(id=blue.id, name=blue.name), matches, lambda entry: {})
    record = overview.record
    assert (record.wins, record.losses, record.scored_games) == (1, 0, 1)
    assert [(team.id, team.name, team.games) for team in overview.opponents] == [
        ("", red.name, 1),
        (red.id, red.name, 1),
    ]
    assert overview.game_list.matching_games == 2
    wins = filter_games(matches, None, None, "win", "newest")
    assert [item.game.id for item in wins.games] == ["example-win"]
    assert (wins.matching_games, wins.total_games) == (1, 2)
    assert not filter_games(matches, None, None, "loss", "newest").games


def test_filters_combine_with_incomplete_scores_and_sort_undated_games_last():
    matches = make_matches()
    selected = filter_games(matches, "red", "Haven", "loss", "oldest")
    assert [item.game.id for item in selected.games] == ["example-10", "example-12"]
    assert (selected.matching_games, selected.total_games) == (2, 13)
    assert filter_games(matches, "invented-missing", None, "all", "oldest").games == []
    for order, first in (("newest", "example-12"), ("oldest", "example-01")):
        cards = filter_games(matches, None, None, "all", order).games
        assert cards[0].game.id == first
        assert cards[-1].game.id == "example-13"


@pytest.fixture
def matches_with_mixed_map_names():
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    entries = [
        replace(sample, game=sample.game.model_copy(update={"id": f"invented-map-{i}", "map": name}))
        for i, name in enumerate(["ascent", " Ascent ", "  ", None, "Ascent"])
    ]
    return team_games(entries, "blue")


def test_my_team_lists_each_map_once(matches_with_mixed_map_names):
    team = LibraryTeam(id="blue", name="Practice Blue")
    overview = summarize_team(team, matches_with_mixed_map_names, lambda _: {})
    assert overview.maps == ["Ascent"]
    assert overview.game_list.total_games == 5


@pytest.mark.parametrize(
    ("map_name", "expected"),
    [
        pytest.param("Ascent", {"Ascent", " Ascent ", "ascent"}, id="plain"),
        pytest.param(" ASCENT ", {"Ascent", " Ascent ", "ascent"}, id="padded-capitals"),
        pytest.param("Bind", set(), id="another-map"),
        pytest.param("  ", {"Ascent", " Ascent ", "  ", None, "ascent"}, id="blank"),
    ],
)
def test_my_team_finds_a_map_however_it_was_spelled(matches_with_mixed_map_names, map_name, expected):
    games = filter_games(matches_with_mixed_map_names, None, map_name, "all", "newest")
    assert {item.game.map for item in games.games} == expected
    assert games.matching_games == len(expected)


def practice_records():
    return json.loads((SAMPLE / "val/practice.json").read_text())


def blue_player(tmp_path, records, more_games=""):
    """Kite, Blue's only player, as My team shows them."""
    games = tmp_path / "games"
    local_copy(games, dirs_exist_ok=True)
    with (games / "meta/games.csv").open("a") as rows:
        rows.write(more_games)
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    return player


# The invented sample stops after its last round and gives no kill or death totals, so these tests add both.
TOTALS = {"kills": 5, "deaths": 2}
KD = {"ratio": 2.5, **TOTALS, "games": 1, "missing": {}}


def kite_state(fields, *, team="blue", game="ascent"):
    """A state of the series that lists only Kite."""
    return {"games": [{"id": game, "teams": [{"id": team, "players": [{"id": "kite", **fields}]}]}]}


def late_event(kind, state=None, *, full=True, **roles):
    """One event after the invented sample's last round, with the state it reports, if any."""
    event = {"id": f"invented-{kind}", "type": kind, **roles}
    if state is not None:
        event |= {"includesFullState": full, "seriesState": state}
    return {"occurredAt": "2026-01-01T12:02:00Z", "events": [event]}


def game_end(state=None, game="ascent"):
    return late_event("series-ended-game", state, target={"id": game})


def series_end(state, *, full=True):
    """The feed's next event after the game's end, which can report the state again."""
    return late_event("tournament-ended-series", state, full=full)


def test_kd_is_the_feeds_own_totals_even_when_a_kill_is_missing_from_it(tmp_path):
    records = [*practice_records(), game_end(kite_state(TOTALS))]
    assert blue_player(tmp_path, records)["kd"] == KD
    without_kills = [record for record in records if "killed" not in record["events"][0]["type"]]
    assert len(without_kills) == len(records) - 1
    assert blue_player(tmp_path, without_kills)["kd"] == KD


@pytest.mark.parametrize(
    "closing",
    [
        [series_end(kite_state(TOTALS))],
        [series_end(kite_state(TOTALS)), game_end()],
        [game_end(), series_end(kite_state(TOTALS), full=False)],
    ],
    ids=["no-game-end", "only-before-the-game-end", "partial-report"],
)
def test_kd_needs_a_full_report_once_the_game_has_ended(tmp_path, closing):
    player = blue_player(tmp_path, [*practice_records(), *closing])
    assert player["kd"] is None
    assert player["missing"]["kd"]


@pytest.mark.parametrize(
    "teams",
    [
        None,
        [],
        [{"id": "blue"}, {"id": "red", "players": []}],
        [{"id": "blue", "players": [{"id": " "}]}],
        [{"id": "blue", "players": [{"id": "reserve", "kills": 0, "deaths": 0}]}],
    ],
    ids=["no-teams", "empty", "no-players", "blank-id", "only-a-reserve"],
)
def test_kd_takes_the_last_full_report_that_lists_the_player(tmp_path, teams):
    ended = [*practice_records(), game_end(kite_state({"kills": 4, "deaths": 2})), series_end(kite_state(TOTALS))]
    assert blue_player(tmp_path, ended)["kd"] == KD
    # A later report without Kite says nothing about Kite's totals.
    later = series_end({"games": [{"id": "ascent", "teams": teams}]})
    assert blue_player(tmp_path, [*ended, later])["kd"] == KD


def test_kd_with_zero_deaths_has_a_game_count_and_a_missing_ratio(tmp_path):
    kd = blue_player(tmp_path, [*practice_records(), game_end(kite_state({"kills": 4, "deaths": 0}))])["kd"]
    assert (kd["ratio"], kd["kills"], kd["deaths"], kd["games"]) == (None, 4, 0, 1)
    assert kd["missing"]["ratio"]


@pytest.mark.parametrize(
    "totals",
    [
        {"kills": 5},
        {"deaths": 2},
        {"kills": None, "deaths": 2},
        {"kills": 5, "deaths": -1},
        {"kills": "5", "deaths": 2},
        {"kills": True, "deaths": 2},
    ],
    ids=["no-deaths", "no-kills", "null", "negative", "text", "boolean"],
)
def test_kd_needs_both_totals_as_whole_numbers(tmp_path, totals):
    assert blue_player(tmp_path, [*practice_records(), game_end(kite_state(totals))])["kd"] is None


@pytest.mark.parametrize(
    "kind",
    [
        "series-started-game",
        "series-!started-game",
        "series-!ended-game",
        "game-started-round",
        "game-!started-round",
        "game-!ended-round",
    ],
)
def test_kd_waits_for_the_next_game_end_when_the_game_goes_on(tmp_path, kind):
    game, number = {"id": "ascent"}, 2 if "!" in kind else 3
    round_ = {"id": f"drill-{number}", "state": {"sequenceNumber": number}}
    roles = {"target": game} if kind.startswith("series") else {"actor": game, "target": round_}
    went_on = [*practice_records(), game_end(kite_state({"kills": 4, "deaths": 2})), late_event(kind, **roles)]
    assert blue_player(tmp_path, went_on)["kd"] is None
    assert blue_player(tmp_path, [*went_on, series_end(kite_state(TOTALS))])["kd"] is None
    assert blue_player(tmp_path, [*went_on, game_end(kite_state(TOTALS))])["kd"] == KD


@pytest.mark.parametrize("kind", ["game-!started-round", "game-!ended-round"])
@pytest.mark.parametrize(
    "round_",
    [{"id": "drill-1", "state": {"sequenceNumber": 1}}, {"id": "drill"}, None],
    ids=["earlier-round", "no-number", "no-round"],
)
def test_an_undo_that_replay_ignores_leaves_kd_as_it_is(tmp_path, kind, round_):
    # The invented game has two rounds, so only an undo of round 2 takes the game back to its rounds.
    ended, roles = [*practice_records(), game_end(kite_state(TOTALS))], {"actor": {"id": "ascent"}, "target": round_}
    assert blue_player(tmp_path, [*ended, late_event(kind, **roles)])["kd"] == KD
    # The undo's own report, which may already have the round taken out, is ignored with it.
    reported = late_event(kind, kite_state({"kills": 4, "deaths": 2}), **roles)
    assert blue_player(tmp_path, [*ended, reported])["kd"] == KD
    # A later report counts again.
    later = series_end(kite_state({"kills": 6, "deaths": 2}))
    assert blue_player(tmp_path, [*ended, reported, later])["kd"]["kills"] == 6


@pytest.mark.parametrize("again", [{"name": "Kite"}, {"kills": 1, "deaths": 1}], ids=["no-totals", "other-totals"])
@pytest.mark.parametrize("team", ["blue", "red"])
def test_a_player_listed_twice_in_the_last_full_report_has_no_kd(tmp_path, team, again):
    state = kite_state(TOTALS)
    state["games"][0]["teams"].append({"id": team, "players": [{"id": "kite", **again}]})
    assert blue_player(tmp_path, [*practice_records(), game_end(state)])["kd"] is None


def test_kd_needs_the_totals_to_be_for_the_team_the_player_played_on(tmp_path):
    player = blue_player(tmp_path, [*practice_records(), game_end(kite_state(TOTALS, team="red"))])
    assert (player["id"], player["main_agent"], player["kd"]) == ("kite", "Jett", None)


@pytest.mark.parametrize(
    "unreadable",
    [
        {"players": [{"id": "fern", **TOTALS}]},
        {"id": "red", "players": [{"name": "Practice Reserve"}]},
        {"id": "red", "players": "fern"},
        "red",
    ],
    ids=["team-without-id", "player-without-id", "players-not-a-list", "not-a-team"],
)
def test_what_cannot_be_read_in_the_last_full_report_leaves_other_players_kd(tmp_path, unreadable):
    state = kite_state(TOTALS)
    state["games"][0]["teams"].append(unreadable)
    ended = [*practice_records(), game_end(kite_state({"kills": 4, "deaths": 2}))]
    assert blue_player(tmp_path, [*ended, series_end(state)])["kd"] == KD


def test_kd_is_unknown_when_the_last_full_report_has_no_team_id_for_the_player(tmp_path):
    state = kite_state(TOTALS)
    del state["games"][0]["teams"][0]["id"]
    player = blue_player(tmp_path, [*practice_records(), game_end(kite_state(TOTALS)), series_end(state)])
    assert (player["main_agent"], player["kd"]) == ("Jett", None)
    assert player["missing"]["kd"]


def then_bind(*ascent_end, lists_ascent=None):
    """Invented two-map practice feed: Ascent, then Bind, whose last report can list Ascent's players as well."""
    bind = json.loads(json.dumps(practice_records()[1:]).replace('"ascent"', '"bind"').replace("T12:", "T13:"))
    state = kite_state({"kills": 4, "deaths": 1}, game="bind")
    if lists_ascent is not None:
        state["games"] = [*kite_state(lists_ascent)["games"], *state["games"]]
    return [*practice_records(), *ascent_end, *bind, game_end(state, game="bind")]


@pytest.mark.parametrize(
    ("ascent_end", "lists_ascent"),
    [
        (kite_state(TOTALS), None),
        (kite_state(TOTALS), TOTALS),
        (None, TOTALS),
        (kite_state({"kills": 4, "deaths": 2}), TOTALS),
    ],
    ids=["at-its-own-end", "at-both-ends", "only-at-the-next-end", "corrected-at-the-next-end"],
)
def test_kd_adds_up_each_map_of_a_series(tmp_path, ascent_end, lists_ascent):
    records = then_bind(game_end(ascent_end), lists_ascent=lists_ascent)
    player = blue_player(tmp_path, records, more_games=BIND_ROW)
    assert player["observed_games"] == 2
    assert player["kd"] == {"ratio": 3.0, "kills": 9, "deaths": 3, "games": 2, "missing": {}}


def test_kd_leaves_out_a_map_whose_end_is_missing_even_when_the_next_map_lists_it(tmp_path):
    player = blue_player(tmp_path, then_bind(lists_ascent=TOTALS), more_games=BIND_ROW)
    assert player["observed_games"] == 2
    assert player["kd"] == {"ratio": 4.0, "kills": 4, "deaths": 1, "games": 1, "missing": {}}


def test_players_are_read_again_only_when_a_game_file_changes(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    reads = []

    def read_entry(entry):
        reads.append(entry.game.id)
        _, rounds = read_game(entry)
        return rounds, {}

    # A new catalog on every call stands in for a Library that rebuilds its added games on each refresh.
    app = FastAPI()
    app.include_router(teams_router(lambda refresh=False: catalog(games), read_entry, nullcontext()))
    api = TestClient(app)
    assert api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).status_code == 200
    first = list(reads)
    assert PRACTICE_ID in first
    assert api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).status_code == 200
    assert reads == first

    (games / "val/practice.json").write_text(json.dumps(practice_records()).replace("Kite", "Kate"))
    (player,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
    assert reads == [*first, PRACTICE_ID]
    assert player["name"] == "Kate"


def test_a_feed_changed_in_place_is_read_again_even_when_it_keeps_its_old_time(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    records = json.dumps(practice_records())
    feed.write_text(records)
    api = signed_in_client(games, tmp_path / "work")

    def player_name():
        (player,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
        return player["name"]

    assert player_name() == "Kite"
    before = feed.stat()
    feed.write_text(records.replace("Kite", "Kate"))
    os.utime(feed, ns=(before.st_atime_ns, before.st_mtime_ns))
    while (after := feed.stat()).st_ctime_ns == before.st_ctime_ns:
        # A coarse file clock can give both versions the same change time, so set the times until it has moved on.
        os.utime(feed, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert (after.st_size, after.st_mtime_ns, after.st_ino) == (before.st_size, before.st_mtime_ns, before.st_ino)
    assert player_name() == "Kate"


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_a_feed_the_service_can_no_longer_open_leaves_out_its_players(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    api = signed_in_client(games, tmp_path / "work")

    def coverage():
        overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
        assert overview["game_list"]["total_games"] == 1
        return overview["games_checked"], overview["games_with_players"], overview["games_unreadable"]

    assert coverage() == (1, 1, 0)
    feed.chmod(0)
    # The roster is unknown, not empty: the game is said to be unreadable rather than a game with no players.
    assert coverage() == (1, 0, 1)
    feed.chmod(0o600)
    assert coverage() == (1, 1, 0)


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="Requires named pipes")
def test_a_feed_that_is_not_a_regular_file_is_never_opened(tmp_path):
    # Opening a pipe that nothing writes to would never finish, and My team holds the Library lock while it reads.
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    feed.unlink()
    os.mkfifo(feed)
    with pytest.raises(FileNotFoundError):
        entry_version(catalog(games).entries[PRACTICE_ID])

    api = signed_in_client(games, tmp_path / "work")
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert (overview["game_list"]["total_games"], overview["games_with_players"], overview["games_unreadable"]) == (
        1,
        0,
        1,
    )


@pytest.fixture
def player_cache_api():
    listing = Catalog({}, [])
    reads = []

    def read_entry(entry):
        reads.append(entry.game.id)
        return {}, {}

    app = FastAPI()
    app.include_router(teams_router(lambda refresh=False: listing, read_entry, nullcontext()))
    return TestClient(app), listing, reads


def test_visiting_a_team_with_more_than_256_games_twice_reads_each_feed_only_once(player_cache_api):
    api, listing, reads = player_cache_api
    practice = catalog(SAMPLE).entries[SAMPLE_ID]
    for number in range(257):
        game = practice.game.model_copy(update={"id": f"invented-{number:03}"})
        listing.entries[game.id] = replace(practice, game=game)

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).json()["game_list"]["total_games"] == 257
    assert sorted(reads) == sorted(listing.entries)
    reads.clear()

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).json()["game_list"]["total_games"] == 257
    assert reads == []


def test_player_cache_drops_a_game_when_it_leaves_the_library(player_cache_api):
    api, listing, reads = player_cache_api
    practice = catalog(SAMPLE).entries[SAMPLE_ID]
    listing.entries[SAMPLE_ID] = practice

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).status_code == 200
    listing.entries.clear()
    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).json()["game_list"]["total_games"] == 0
    listing.entries[SAMPLE_ID] = practice

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).status_code == 200
    assert reads == [SAMPLE_ID, SAMPLE_ID]


def test_player_cache_replaces_the_previous_version_of_a_game(player_cache_api):
    api, listing, reads = player_cache_api
    practice = catalog(SAMPLE).entries[SAMPLE_ID]
    listing.entries[SAMPLE_ID] = practice

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).status_code == 200
    updated = practice.game.model_copy(update={"event": "Invented renamed event"})
    listing.entries[SAMPLE_ID] = replace(practice, game=updated)
    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).status_code == 200
    listing.entries[SAMPLE_ID] = practice

    assert api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).status_code == 200
    assert reads == [SAMPLE_ID, SAMPLE_ID, SAMPLE_ID]


@pytest.mark.parametrize("supplement", ["missing", "unreadable"])
def test_team_overview_includes_players_whatever_happened_to_the_supplement(tmp_path, supplement):
    # Invented practice feed whose index still points to a deleted or unreadable supplement.
    games = tmp_path / "games"
    local_copy(games)
    if supplement == "missing":
        (games / "val/casts.json").unlink()
    else:
        (games / "val/casts.json").write_text("not a list of casts")
    api = signed_in_client(games, tmp_path / "work")

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert overview["games_with_players"] == 1
    (player,) = overview["players"]
    assert (player["name"], player["main_agent"]) == ("Kite", "Jett")


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_team_overview_includes_players_when_the_supplement_folder_cannot_be_opened(tmp_path):
    # Invented practice feed whose index lists a supplement in a folder the service may not open.
    games = tmp_path / "games"
    local_copy(games)
    locked = games / "locked"
    locked.mkdir()
    (games / "val/casts.json").rename(locked / "casts.json")
    series = games / "val/series.csv"
    series.write_text(series.read_text().replace("val/casts.json", "locked/casts.json"))
    api = signed_in_client(games, tmp_path / "work")
    locked.chmod(0)
    try:
        overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    finally:
        locked.chmod(0o700)
    assert overview["games_with_players"] == 1
    (player,) = overview["players"]
    assert (player["name"], player["main_agent"]) == ("Kite", "Jett")


def test_a_game_whose_rounds_replay_refuses_has_no_players(tmp_path):
    # Invented practice feed whose first round gives a player a position that can't be placed on the map.
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    start = next(record["events"][0] for record in records if record["events"][0]["type"] == "game-started-round")
    start["seriesState"]["games"][0]["teams"][0]["players"][0]["position"]["x"] = "NaN"
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    assert api.get(f"/games/{PRACTICE_ID}/rounds/1").status_code == 503
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert overview["game_list"]["total_games"] == 1
    assert (overview["players"], overview["games_with_players"]) == (None, 0)


@pytest.mark.parametrize("red_sample", [True, False], ids=["seen-in-replay", "report-only"])
def test_player_reported_on_two_teams_does_not_count_for_either_team(tmp_path, red_sample):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    start = next(
        record["events"][0] for record in reversed(records) if record["events"][0]["type"] == "game-started-round"
    )
    teams = start["seriesState"]["games"][0]["teams"]
    red = next(team for team in teams if team["id"] == "red")
    red["players"].append({"id": "kite", "name": "Kite", "character": {"name": "Omen"}})
    if not red_sample:
        # Blue is read last, so this report gives Kite only a Blue sample in Replay.
        teams.reverse()

    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    entry = catalog(games).entries[PRACTICE_ID]
    _, rounds = read_game(entry)
    assert rounds[2].reported_teams["kite"] == {"blue", "red"}
    samples = rounds[2].timeline(PRACTICE_ID).players
    assert any(sample.player_id == "kite" and sample.team_id == "red" for sample in samples) == red_sample

    local = {"source": "local"}
    blue_overview = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    assert blue_overview["game_list"]["total_games"] == 1
    assert blue_overview["games_with_players"] == 0
    assert blue_overview["players"] is None

    red_overview = api.get("/teams/overview", params={"team_id": "red"} | local).json()
    assert red_overview["games_with_players"] == 1
    (player,) = red_overview["players"]
    assert (player["id"], player["main_agent"], player["observed_games"], player["games_with_agent"]) == (
        "fern",
        "Sage",
        1,
        1,
    )


def kite_reports(records):
    for record in records:
        for event in record["events"]:
            for game in event.get("seriesState", {}).get("games", []):
                for team in game.get("teams", []):
                    for player in team["players"]:
                        if player["id"] == "kite":
                            yield player


@pytest.mark.parametrize("previous_name", ["Kite", None], ids=["known", "missing"])
def test_a_whitespace_player_name_counts_as_missing(tmp_path, previous_name):
    records = practice_records()
    if previous_name is None:
        for report in kite_reports(records):
            report.pop("name", None)
    player = {"id": "kite", "name": "  "}
    delta = {"games": [{"id": "ascent", "teams": [{"id": "blue", "players": [player]}]}]}
    event = {"type": "player-updated-player", "includesFullState": False, "seriesStateDelta": delta}
    records.insert(-2, {"occurredAt": "2026-01-01T12:01:44Z", "events": [event]})

    player = blue_player(tmp_path, records)
    assert player["name"] == previous_name
    assert ("name" in player["missing"]) == (previous_name is None)


def test_an_agent_recorded_by_name_or_by_riot_id_counts_as_one_agent():
    @dataclass
    class InventedRound:
        agent: str
        reported_teams = {}

        def timeline(self, game_id):
            player = PlayerSample(
                at=datetime(2030, 1, 1, tzinfo=UTC),
                previous_event_at=None,
                player_id="kite",
                team_id="blue",
                agent=self.agent,
                name=None,
                position=None,
                alive=None,
                weapon=None,
                abilities=None,
            )
            return Timeline(game_id=game_id, round_number=1, players=[player], events=None)

    def game(agent):
        return game_players("example-agents", [InventedRound(agent)], {})["kite"]

    recorded = ["Omen", "8E253930-4C05-31DD-1B6C-968525494517", " kay/o ", "KAYO", "Invented agent"]
    summary = player_summary("kite", [game(agent) for agent in recorded])
    assert [(agent.agent, agent.games) for agent in summary.agents] == [
        ("KAY/O", 2),
        ("Omen", 2),
        ("Invented agent", 1),
    ]
    assert summary.main_agent == "KAY/O"


@pytest.mark.parametrize("agent", ["Invented agent", "7e7e7e7e-0000-0000-0000-00000000000a"], ids=["name", "riot-id"])
def test_an_agent_not_on_the_list_counts_once_in_any_letter_case(agent):
    recorded = [{agent}, {agent.upper()}, {agent, agent.upper()}]
    summary = player_summary("kite", [PlayerGame("blue", agents=agents) for agents in recorded])
    assert [(item.agent, item.games) for item in summary.agents] == [(agent, 3)]
    assert summary.main_agent == agent


def test_agent_names_match_the_web_app():
    metadata = json.loads((Path(__file__).resolve().parents[2] / "web/src/map/data/map-metadata.json").read_text())
    assert {agent["id"]: agent["name"] for agent in metadata["agents"]} == AGENT_NAMES


def test_a_game_with_unreadable_rounds_still_counts_for_the_record_and_cards(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text().replace(",Cloud9,1,", ",Cloud9,2,"))
    feed = games / "val/practice.json"
    feed.write_text(feed.read_text().replace('"x": 20', '"x": "not a number"', 1))

    team = signed_in_client(games, tmp_path / "work").get(
        "/teams/overview", params={"team_id": "blue", "source": "local"}
    )
    assert team.status_code == 200
    overview = team.json()
    assert overview["record"] == {"wins": 1, "losses": 0, "scored_games": 1, "missing": {}}
    assert [item["game"]["id"] for item in overview["game_list"]["games"]] == [PRACTICE_ID]
    assert (overview["players"], overview["games_with_players"], overview["games_unreadable"]) == (None, 0, 1)


def test_player_cache_remembers_an_unreadable_feed_but_retries_io_errors(tmp_path, monkeypatch):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    healthy = feed.read_text()
    records = practice_records()
    last_kill = records[-2]["events"][0]
    last_kill["seriesState"]["games"][0]["teams"][0]["players"][0]["position"] = {"x": "bad coordinate", "y": 0}
    feed.write_text(json.dumps(records))

    reads = []
    fail_next_read = False

    def read_entry(entry, **options):
        nonlocal fail_next_read
        reads.append(entry.game.id)
        if fail_next_read:
            fail_next_read = False
            raise OSError("Invented temporary read error")
        return read_game(entry, **options)

    monkeypatch.setattr("scouter.app.read_game", read_entry)
    api = signed_in_client(games, tmp_path / "work")

    def overview():
        response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
        assert response.status_code == 200
        result = response.json()
        assert result["game_list"]["total_games"] == 1
        assert result["record"]["scored_games"] == 0
        return result

    for _ in range(2):
        result = overview()
        assert (result["players"], result["games_with_players"], result["games_unreadable"]) == (None, 0, 1)
    assert reads == [PRACTICE_ID]

    feed.write_text(healthy)
    fail_next_read = True
    result = overview()
    assert (result["players"], result["games_with_players"], result["games_unreadable"]) == (None, 0, 1)
    for _ in range(2):
        result = overview()
        assert (result["games_with_players"], result["games_unreadable"]) == (1, 0)
        assert [player["id"] for player in result["players"]] == ["kite"]
    assert reads == [PRACTICE_ID, PRACTICE_ID, PRACTICE_ID]


def test_an_opponent_recorded_without_an_id_keeps_its_name_in_recent_form_and_the_filter(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text().replace(",red,Team Liquid,", ",,Team Liquid,", 1))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    overview = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    (recent,) = overview["recent"]["games"]
    assert recent["opponent"] == {"id": "", "name": "Team Liquid", "missing": {}}
    assert [(team["id"], team["name"], team["games"]) for team in overview["opponents"]] == [("", "Team Liquid", 1)]

    def matching(**query):
        return api.get("/teams/games", params={"team_id": "blue"} | local | query).json()["matching_games"]

    assert matching(opponent_name="Team Liquid") == 1
    assert matching(opponent_name="Invented other name") == 0
    assert matching(opponent="red") == 0
    assert matching(opponent="red", opponent_name="Team Liquid") == 0


@pytest.mark.parametrize(
    ("newer_name", "expected"), [("   ", "Team Liquid"), ("Red Team", "Red Team")], ids=["blank", "renamed"]
)
def test_an_opponent_with_an_id_goes_by_its_latest_recorded_name_in_every_game(tmp_path, newer_name, expected):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    # A newer game records the same opponent ID with another name, or with only spaces.
    assert BIND_ROW.count(",red,Team Liquid,") == 1
    index.write_text(index.read_text() + BIND_ROW.replace(",red,Team Liquid,", f",red,{newer_name},"))
    api = signed_in_client(games, tmp_path / "work")

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    named = {"id": "red", "name": expected, "missing": {}}
    assert [item["opponent"] for item in overview["recent"]["games"]] == [named, named]
    assert [(team["id"], team["name"], team["games"]) for team in overview["opponents"]] == [("red", expected, 2)]
    teams = api.get("/teams", params={"source": "local"}).json()["teams"]
    assert {team["id"]: team["name"] for team in teams}["red"] == expected


@pytest.mark.parametrize("name", [None, "Team Liquid"], ids=["unnamed", "named"])
def test_whitespace_opponent_id_is_absent_in_the_picker_and_filters(tmp_path, name):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    text = index.read_text().replace(",red,Team Liquid,", f",  ,{name or ''},", 1)
    if name:
        # The opponent with an empty ID and the same name should be grouped with the whitespace ID.
        text += "val,practice-copy,bind,1,true,true,Bind,2026-01-01T13:00:00Z,blue,Cloud9,1,,Team Liquid,1\n"
    index.write_text(text)
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    directory = api.get("/teams", params=local).json()
    overview = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    opponents = [(team["id"], team["name"], team["games"]) for team in overview["opponents"]]
    assert ([team["id"] for team in directory["teams"]], opponents) == (
        ["blue"],
        [("", name, 2)] if name else [],
    )
    expected = {"id": "", "name": name, "missing": {}} if name else None
    assert all(item["opponent"] == expected for item in overview["recent"]["games"])
    assert overview["game_list"]["total_games"] == (2 if name else 1)
    assert overview["record"]["scored_games"] == 0
    ascent = next(item["game"] for item in overview["game_list"]["games"] if item["game"]["id"] == PRACTICE_ID)
    assert ascent["teams"][1]["id"] == "  "

    assert api.get("/teams/overview", params={"team_id": "  "} | local).json()["game_list"]["total_games"] == 0
    assert api.get("/teams/games", params={"team_id": "  "} | local).json()["total_games"] == 0
    if name:
        assert (
            api.get("/teams/games", params={"team_id": "blue"} | local | {"opponent_name": name}).json()[
                "matching_games"
            ]
            == 2
        )
    for blank_id in ("", "  "):
        assert (
            api.get("/teams/games", params={"team_id": "blue"} | local | {"opponent": blank_id}).json()[
                "matching_games"
            ]
            == 0
        )


def test_paginated_team_cards_do_not_read_replays():
    listing = catalog(SAMPLE)
    app = FastAPI()

    def unexpected_read(entry):
        pytest.fail("A page of cards should not read a replay")

    app.include_router(teams_router(lambda refresh=False: listing, unexpected_read, nullcontext()))
    api = TestClient(app)
    query = {"team_id": "blue", "limit": 1, **SOURCE}
    summary = api.get("/teams/overview", params={**query, "include_players": False}).json()
    assert summary["players"] is None
    assert summary["game_list"]["games"][0]["game"]["id"] == SAMPLE_ID
    assert api.get("/teams/games", params={**query, "offset": 1}).json() == {
        "games": [],
        "matching_games": 1,
        "total_games": 1,
    }
    assert api.get("/teams/games", params={**query, "offset": -1}).status_code == 422
    assert api.get("/teams/games", params={**query, "limit": 101}).status_code == 422


def test_team_lineups_require_five_unambiguous_agents(monkeypatch, player_cache_api):
    api, listing, reads = player_cache_api
    practice = catalog(SAMPLE).entries[SAMPLE_ID]
    names = ["Viper", "Cypher", "Jett", "Sage", "Omen"]
    players = {name: PlayerGame("blue", agents={name}) for name in names}
    monkeypatch.setattr("scouter.teams.game_players", lambda *_: players)
    listing.entries[SAMPLE_ID] = practice
    query = {**SOURCE, "team_id": "blue", "map_name": practice.game.map}
    assert api.get("/teams/lineups", params={**query, "map_name": "Other"}).json() == {}
    assert not reads
    assert api.get("/teams/lineups", params=query).json() == {SAMPLE_ID: sorted(names)}
    players["Jett"].agents.add("Raze")
    assert api.get("/teams/lineups", params=query).json() == {}
    assert reads == [SAMPLE_ID]


def test_a_slow_roster_answers_with_the_newest_games_and_reads_on_when_asked_again():
    # Invented copies of the practice game, one a day, so the newest are read first.
    listing = Catalog({}, [])
    practice = catalog(SAMPLE).entries[SAMPLE_ID]
    for day in range(1, 8):
        game = practice.game.model_copy(
            update={"id": f"invented-{day}", "started_at": datetime(2026, 1, day, 12, tzinfo=UTC)}
        )
        listing.entries[game.id] = replace(practice, game=game)
    now = [0.0]
    reads = []

    def slow_read(entry):
        # Each game takes one second to read.
        now[0] += 1
        reads.append(entry.game.id)
        return {}, {}

    app = FastAPI()
    app.include_router(
        teams_router(lambda refresh=False: listing, slow_read, nullcontext(), read_seconds=2.5, clock=lambda: now[0])
    )
    api = TestClient(app)
    query = {"team_id": "blue", "limit": 0} | SOURCE

    checked = [api.get("/teams/overview", params=query).json()["games_checked"] for _ in range(3)]
    # Each answer checks the games read before, then reads on until its time is up.
    assert checked == [3, 6, 7]
    assert reads == [f"invented-{day}" for day in range(7, 0, -1)]
    # A team whose games were all read answers at once, without reading any game again.
    assert api.get("/teams/overview", params=query).json()["games_checked"] == 7
    assert len(reads) == 7


def test_a_game_slower_than_the_time_allowed_is_still_read():
    listing = catalog(SAMPLE)
    now = [0.0]

    def slower_than_allowed(entry):
        now[0] += 60
        return {}, {}

    app = FastAPI()
    app.include_router(
        teams_router(
            lambda refresh=False: listing, slower_than_allowed, nullcontext(), read_seconds=1, clock=lambda: now[0]
        )
    )
    overview = TestClient(app).get("/teams/overview", params={"team_id": "blue"} | SOURCE).json()
    assert (overview["games_checked"], overview["game_list"]["total_games"]) == (1, 1)


def test_cards_without_players_check_no_games():
    listing = catalog(SAMPLE)
    app = FastAPI()
    app.include_router(teams_router(lambda refresh=False: listing, lambda entry: pytest.fail("read"), nullcontext()))
    query = {"team_id": "blue", "include_players": False} | SOURCE
    overview = TestClient(app).get("/teams/overview", params=query).json()
    assert (overview["players"], overview["games_checked"], overview["game_list"]["total_games"]) == (None, 0, 1)
