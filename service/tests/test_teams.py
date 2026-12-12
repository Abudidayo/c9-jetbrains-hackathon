"""My team counts and saved choices, using invented reports and the invented practice game."""

import copy
import csv
import json
import os
import shutil
import sys
from contextlib import nullcontext
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from auth_helpers import signed_in_client
from fastapi import FastAPI
from fastapi.testclient import TestClient

from scouter.agents import AGENT_NAMES
from scouter.app import create_app
from scouter.catalog import SAMPLE, Catalog, catalog
from scouter.feed import GameReplay, InvalidRounds, RoundData, map_id, read_game, round_number
from scouter.library import PickError, validate_replay
from scouter.models import GameDetail, PlayerSample, Timeline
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
    assert [(team["id"], team["name"]) for team in teams] == [("blue", "Cloud9"), ("red", "Team Liquid")]
    assert api.get("/work/my-team").status_code == 404

    team = api.get("/teams/overview", params={"team_id": "blue"} | SOURCE).json()
    assert team["record"] == {"wins": 0, "losses": 0, "draws": 1, "scored_games": 1, "missing": {}}
    (recent,) = team["recent"]["games"]
    assert (recent["game_id"], recent["outcome"]) == (SAMPLE_ID, "draw")
    assert team["games_with_players"] == 1
    (player,) = team["players"]
    assert (player["name"], player["main_agent"]) == ("Kite", "Jett")
    assert player["agents"] == [{"agent": "Jett", "games": 1}]
    assert player["kd"] is None
    assert player["missing"]["kd"]

    other = api.get("/teams/overview", params={"team_id": "red"} | SOURCE).json()["players"][0]
    assert other["kd"] is None
    assert other["missing"]["kd"]
    assert api.get("/teams/games", params={"team_id": "blue"} | SOURCE | {"result": "win"}).json() == {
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
    for field in ("wins", "losses", "draws"):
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
    assert (record.wins, record.losses, record.draws, record.scored_games) == (6, 6, 0, 12)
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


def test_a_known_score_counts_when_the_opponent_id_is_blank_and_draws_can_be_filtered():
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    blue, red = sample.game.teams

    def game(game_id, blue_score, red_score, red_id):
        teams = [
            blue.model_copy(update={"rounds_won": blue_score}),
            red.model_copy(update={"id": red_id, "rounds_won": red_score}),
        ]
        return replace(sample, game=sample.game.model_copy(update={"id": game_id, "teams": teams}))

    matches = team_games([game("example-win", 13, 8, ""), game("example-draw", 12, 12, red.id)], blue.id)
    assert [(match.opponent, match.outcome) for match in matches] == [
        (LibraryTeam(id="", name=red.name), "win"),
        (LibraryTeam(id=red.id, name=red.name), "draw"),
    ]
    overview = summarize_team(LibraryTeam(id=blue.id, name=blue.name), matches, lambda entry: {})
    record = overview.record
    assert (record.wins, record.losses, record.draws, record.scored_games) == (1, 0, 1, 2)
    assert [(team.id, team.name, team.games) for team in overview.opponents] == [
        ("", red.name, 1),
        (red.id, red.name, 1),
    ]
    draws = filter_games(matches, None, None, "draw", "newest")
    assert [item.game.id for item in draws.games] == ["example-draw"]
    assert (draws.matching_games, draws.total_games) == (1, 2)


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
def matches_with_padded_map_names():
    sample = catalog(SAMPLE).entries[SAMPLE_ID]
    entries = [
        replace(sample, game=sample.game.model_copy(update={"id": f"invented-map-{i}", "map": name}))
        for i, name in enumerate(["Ascent", " Ascent ", "  ", None, "ascent"])
    ]
    return team_games(entries, "blue")


def test_my_team_lists_trimmed_map_names_once(matches_with_padded_map_names):
    team = LibraryTeam(id="blue", name="Practice Blue")
    overview = summarize_team(team, matches_with_padded_map_names, lambda _: {})
    assert overview.maps == ["Ascent", "ascent"]
    assert overview.game_list.total_games == 5


@pytest.mark.parametrize(
    ("map_name", "expected"),
    [
        pytest.param("Ascent", {"Ascent", " Ascent "}, id="plain"),
        pytest.param(" Ascent ", {"Ascent", " Ascent "}, id="padded"),
        pytest.param("  ", {"Ascent", " Ascent ", "  ", None, "ascent"}, id="blank"),
    ],
)
def test_my_team_trims_the_requested_map_filter(matches_with_padded_map_names, map_name, expected):
    games = filter_games(matches_with_padded_map_names, None, map_name, "all", "newest")
    assert {item.game.map for item in games.games} == expected
    assert games.matching_games == len(expected)


def practice_records():
    return json.loads((SAMPLE / "val/practice.json").read_text())


def player_report(fields):
    return {"games": [{"id": "ascent", "teams": [{"id": "blue", "players": [{"id": "kite", **fields}]}]}]}


def game_update(*, post=None, delta=None, kind="player-updated-player"):
    event = {"id": "invented-counter-update", "type": kind, "includesFullState": post is not None}
    if post is not None:
        event["seriesState"] = player_report(post)
    if delta is not None:
        event["seriesStateDelta"] = player_report(delta)
    return {"occurredAt": "2026-01-01T12:01:47Z", "events": [event]}


def kill_reversal(*, killer, victim, post=None, delta=None):
    update = game_update(post=post, delta=delta, kind="player-!killed-player")
    update["events"][0].update(actor={"type": "player", "id": killer}, target={"type": "player", "id": victim})
    return update


def game_end(kind="series-ended-game"):
    event = {"id": "invented-game-end", "type": kind, "target": {"id": "ascent"}}
    return {"occurredAt": "2026-01-01T12:02:00Z", "events": [event]}


def blue_player(tmp_path, records, *, unfinished=False):
    games = tmp_path / "games"
    local_copy(games, dirs_exist_ok=True)
    (games / "val/practice.json").write_text(json.dumps(records))
    if unfinished:
        # An unfinished game has no final score in the index.
        index = games / "meta/games.csv"
        text = index.read_text()
        assert text.count(",ascent,1,true,true,") == 1
        index.write_text(text.replace(",ascent,1,true,true,", ",ascent,1,true,false,"))
    api = signed_in_client(games, tmp_path / "work")
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    return player


@pytest.mark.parametrize("team_id", ["missing", None, []], ids=["missing", "null", "wrong-type"])
def test_kd_does_not_use_team_ids_in_reports(tmp_path, team_id):
    totals = {"kills": 4, "deaths": 1}
    report = game_update(post=totals)
    team = report["events"][0]["seriesState"]["games"][0]["teams"][0]
    if team_id == "missing":
        del team["id"]
    else:
        team["id"] = team_id

    player = blue_player(tmp_path, [*practice_records(), report])
    assert player["kd"] == {"ratio": 4.0, **totals, "games": 1, "missing": {}}


@pytest.mark.parametrize("field", ["seriesState", "seriesStateDelta"])
@pytest.mark.parametrize("game_id", ["missing", None, " "], ids=["missing-id", "null-id", "blank-id"])
def test_kd_cannot_use_earlier_totals_after_players_are_reported_without_a_map(tmp_path, field, game_id):
    report = game_update(post={"kills": 1, "deaths": 1}) if field == "seriesState" else game_update(delta={"kills": 1})
    game = report["events"][0][field]["games"][0]
    if game_id == "missing":
        del game["id"]
    else:
        game["id"] = game_id
    totals = {"kills": 0, "deaths": 1}
    records = [*practice_records(), game_update(post=totals), report]

    assert blue_player(tmp_path / "with-players", records)["kd"] is None
    game["teams"][0]["players"] = [None]
    assert blue_player(tmp_path / "without-players", records)["kd"] == {
        "ratio": 0.0,
        **totals,
        "games": 1,
        "missing": {},
    }


def test_kd_uses_absolute_game_player_totals_even_without_a_kill_event(tmp_path):
    records = practice_records()
    snapshot = records[2]["events"][0]["seriesState"]["games"][0]
    snapshot["teams"][0]["players"][0].update(kills=5, deaths=2)
    expected = {"ratio": 2.5, "kills": 5, "deaths": 2, "games": 1, "missing": {}}
    # The sample kills Kite after that report, so its totals are out of date and K/D is unknown.
    assert blue_player(tmp_path, records)["kd"] is None

    # Drop the whole update that announced Kite's death, including its player state.
    records = [
        record for record in records if not any(event["type"] == "player-killed-player" for event in record["events"])
    ]
    assert blue_player(tmp_path / "without-kill", records)["kd"] == expected


@pytest.mark.parametrize(
    ("kind", "kite_role", "state_delta"),
    [
        ("player-killed-player", "actor", {"game": {"kills": 1}}),
        ("player-killed-player", "actor", None),
        ("player-killed-player", "target", None),
        ("player-!killed-player", "target", None),
        ("player-updated-player", "actor", {"game": {"kills": 1}}),
        ("player-updated-player", "target", {"series": {"deaths": 1}}),
    ],
    ids=["kill-with-delta", "killer", "victim", "reversed-kill", "game-delta", "series-delta"],
)
def test_kd_needs_full_totals_after_a_player_action(tmp_path, kind, kite_role, state_delta):
    update = game_update(kind=kind)
    event = update["events"][0]
    actor_id, target_id = ("kite", "fern") if kite_role == "actor" else ("fern", "kite")
    event.update(actor={"type": "player", "id": actor_id}, target={"type": "player", "id": target_id})
    if state_delta is not None:
        event[kite_role]["stateDelta"] = state_delta

    records = [*practice_records(), game_update(post={"kills": 0, "deaths": 2}), update]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    totals = {"kills": 5, "deaths": 2}
    expected = {"ratio": 2.5, **totals, "games": 1, "missing": {}}
    assert blue_player(tmp_path / "later-report", [*records, game_update(post=totals)])["kd"] == expected

    event.update(includesFullState=True, seriesState=player_report(totals))
    assert blue_player(tmp_path / "same-report", records)["kd"] == expected


@pytest.mark.parametrize(
    ("role", "state"),
    [
        ("actor", {"game": {"kills": 1}}),
        ("target", {"game": {"deaths": 2}}),
        ("actor", {"kills": 1}),
        ("actor", {"round": {"kills": 1}}),
    ],
    ids=["actor-game-kills", "target-game-deaths", "actor-top-level-kills", "actor-round-kills"],
)
def test_kd_needs_full_totals_after_a_players_own_state_report(tmp_path, role, state):
    update = game_update()
    update["events"][0][role] = {"type": "player", "id": "kite", "state": state}
    records = [*practice_records(), game_update(post={"kills": 0, "deaths": 1}), update]

    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    totals = {"kills": 1, "deaths": 1}
    records.append(game_update(post=totals))
    assert blue_player(tmp_path / "later-report", records)["kd"] == {
        "ratio": 1.0,
        **totals,
        "games": 1,
        "missing": {},
    }


@pytest.mark.parametrize(
    ("role", "fields"),
    [
        pytest.param("actor", {"stateDelta": {"game": [{"kills": 1}]}}, id="actor-change-game"),
        pytest.param("actor", {"state": []}, id="actor-state"),
        pytest.param("target", {"stateDelta": ""}, id="target-change"),
        pytest.param("target", {"state": {"series": []}}, id="target-state-series"),
        pytest.param("target", {"stateDelta": {"round": False}}, id="target-change-round"),
        pytest.param("actor", {"state": {"round": []}}, id="actor-state-round"),
        pytest.param("actor", {"state": {"kills": 1, "game": {"deaths": True}}}, id="bad-counter-after-valid"),
        pytest.param("target", {"state": {"deaths": "2"}}, id="target-state-deaths"),
        pytest.param("target", {"state": {"kills": 1}, "stateDelta": []}, id="bad-change-after-valid-state"),
        pytest.param("actor", {"type": []}, id="actor-type"),
        pytest.param("actor", {"id": []}, id="actor-id"),
    ],
)
def test_wrong_types_in_player_event_fields_invalidate_the_games_totals(tmp_path, role, fields):
    update = game_update()
    update["events"][0][role] = {"type": "player", "id": "kite", **fields}
    full = game_update(post={"kills": 4, "deaths": 2})
    records = [*practice_records(), full, update]

    assert blue_player(tmp_path / "first", records)["kd"] is None
    assert blue_player(tmp_path / "later", [*records, full])["kd"] == {
        "ratio": 2.0,
        "kills": 4,
        "deaths": 2,
        "games": 1,
        "missing": {},
    }


@pytest.mark.parametrize(
    ("kind", "role", "entity"),
    [
        pytest.param("player-updated-player", "actor", {"id": 42}, id="untyped-actor"),
        pytest.param("round-ended-freezetime", "target", {"type": "round", "id": []}, id="round-target"),
        pytest.param("player-used-ability", "target", {"type": "ability", "id": False}, id="ability-target"),
    ],
)
def test_kd_clears_and_recovers_totals_after_a_non_text_event_id_without_counts(tmp_path, kind, role, entity):
    update = game_update(kind=kind)
    update["events"][0][role] = entity
    full = game_update(post={"kills": 4, "deaths": 2})
    records = [*practice_records(), full, update]

    assert blue_player(tmp_path / "unreadable", records)["kd"] is None
    assert blue_player(tmp_path / "recovered", [*records, full])["kd"] == {
        "ratio": 2.0,
        "kills": 4,
        "deaths": 2,
        "games": 1,
        "missing": {},
    }


@pytest.mark.parametrize("order", [1, -1], ids=["totals-first", "name-first"])
@pytest.mark.parametrize("report", ["seriesState", "seriesStateDelta"], ids=["full-report", "change"])
def test_kd_reads_totals_from_either_entry_of_a_player_listed_twice(tmp_path, report, order):
    # Invented practice feed: after a full report of Kite's totals, one report lists Kite twice, once with new totals
    # and once with only a name.
    update = game_update(post={}) if report == "seriesState" else game_update(delta={})
    entries = [{"id": "kite", "kills": 4, "deaths": 2}, {"id": "kite", "name": "Kite"}]
    update["events"][0][report]["games"][0]["teams"][0]["players"] = entries[::order]
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), update]

    kd = blue_player(tmp_path, records)["kd"]
    if report == "seriesState":
        assert (kd["kills"], kd["deaths"]) == (4, 2)
    else:
        # A change alone leaves the totals unknown.
        assert kd is None


def test_whole_numbers_written_with_a_decimal_point_read_the_same(tmp_path):
    def with_decimals(value):
        if isinstance(value, dict):
            return {key: with_decimals(item) for key, item in value.items()}
        if isinstance(value, list):
            return [with_decimals(item) for item in value]
        return float(value) if type(value) is int else value

    # Invented practice feed, then the same feed with round numbers, credits, kills and deaths written as 2.0 for 2.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    (detail, _), overview = ascent_and_blue_overview(tmp_path, records, "whole")
    (with_points, _), overview_with_points = ascent_and_blue_overview(tmp_path, with_decimals(records), "decimals")
    assert [team.credits for team in detail.rounds[1].teams] != [None, None]
    assert with_points.rounds == detail.rounds
    assert overview_with_points == overview
    # The game can be added too.
    validate_replay(catalog(tmp_path / "decimals").entries[PRACTICE_ID])


def test_kd_treats_null_parts_as_absent_and_reads_counts_in_a_part(tmp_path):
    update = game_update()
    actor = {"type": "player", "id": "kite", "state": None, "stateDelta": {"round": None, "game": None}}
    update["events"][0]["actor"] = actor
    full = game_update(post={"kills": 4, "deaths": 2})
    records = [*practice_records(), full, update]
    assert blue_player(tmp_path / "null", records)["kd"]["ratio"] == 2.0

    actor["stateDelta"]["round"] = {"kills": 1}
    assert blue_player(tmp_path / "reported", records)["kd"] is None


@pytest.mark.parametrize("field", ["seriesState", "seriesStateDelta", "includesFullState"])
def test_wrong_types_in_series_counts_or_full_state_invalidate_the_games_totals(tmp_path, field):
    update = game_update(post={"kills": 4, "deaths": 2}, delta={})
    event = update["events"][0]
    if field == "includesFullState":
        event[field] = "true"
    else:
        players = event[field]["games"][0]["teams"][0]["players"]
        players.append({"id": "fern", "kills": True})
    records = [*practice_records(), update]
    assert blue_player(tmp_path, records)["kd"] is None


@pytest.mark.parametrize("role", ["actor", "target"], ids=["killer", "victim"])
def test_kd_needs_full_totals_after_a_kill_with_no_player_type(tmp_path, role):
    update = game_update(kind="player-killed-player")
    other_role = "target" if role == "actor" else "actor"
    update["events"][0].update({role: {"id": "kite"}, other_role: {"type": "player", "id": "fern"}})
    records = [*practice_records(), game_update(post={"kills": 0, "deaths": 1}), update]

    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    totals = {"kills": 1, "deaths": 2}
    assert blue_player(tmp_path / "later-report", [*records, game_update(post=totals)])["kd"] == {
        "ratio": 0.5,
        **totals,
        "games": 1,
        "missing": {},
    }


@pytest.mark.parametrize("role", ["actor", "target"])
@pytest.mark.parametrize("blank", ["", "  "], ids=["empty", "whitespace"])
def test_a_blank_type_on_an_events_player_counts_as_no_type(tmp_path, blank, role):
    # Invented practice feed: after a full report of Kite's totals, an event names Kite with a blank type, and gives
    # either a new kill or another team.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]

    def blue_after(folder, **observation):
        update = game_update()
        update["events"][0][role] = {"type": blank, "id": "kite", **observation}
        _, overview = ascent_and_blue_overview(tmp_path, [*records, update], folder)
        return overview

    # The totals are from before the new kill, so K/D waits for another full report.
    (kite,) = blue_after("kill", stateDelta={"game": {"kills": 1}})["players"]
    assert (kite["id"], kite["kd"]) == ("kite", None)
    # Kite is now reported on two teams, so neither counts them.
    assert blue_after("other-team", state={"teamId": "red"})["players"] is None


@pytest.mark.parametrize("player_id", [" ", 42], ids=["blank", "not-text"])
def test_kd_is_unknown_for_the_whole_game_after_a_kill_with_an_invalid_player_id(tmp_path, player_id):
    update = game_update(kind="player-killed-player")
    update["events"][0].update(actor={"type": "player", "id": player_id}, target={"type": "player", "id": "fern"})
    records = [*practice_records(), game_update(post={"kills": 0, "deaths": 2}), update]
    assert blue_player(tmp_path, records)["kd"] is None


@pytest.mark.parametrize(
    "update",
    [game_update(delta={"deaths": 1}), game_update(post={"deaths": 1})],
    ids=["change-only", "one-total-full-report"],
)
def test_kd_cannot_reuse_a_kill_total_after_a_death_only_report(tmp_path, update):
    records = [*practice_records(), game_update(post={"kills": 0, "deaths": 0}), update]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_ignores_changes_beside_full_totals_and_rejects_unreadable_totals(tmp_path):
    records = [*practice_records(), game_update(post={"kills": 4, "deaths": 2}, delta={"kills": 8})]
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 2.0, "kills": 4, "deaths": 2, "games": 1, "missing": {}}

    records.append(game_update(post={"kills": True, "deaths": -1}, delta={"kills": 5, "deaths": 1}))
    player = blue_player(tmp_path / "unreadable-totals", records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    # An unreadable change also makes a previously known pair unknown.
    records.extend([game_update(post={"kills": 4, "deaths": 2}), game_update(delta={"kills": 1.5, "deaths": "2"})])
    assert blue_player(tmp_path / "unreadable-change", records)["kd"] is None


def test_kd_needs_both_totals_in_one_full_report(tmp_path):
    records = [
        *practice_records(),
        game_update(delta={"kills": 7, "deaths": 3}),
        game_update(post={"kills": 4}, delta={"deaths": 1}),
    ]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(game_update(post={"deaths": 2}))
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_with_zero_deaths_has_a_game_count_and_a_missing_ratio(tmp_path):
    records = [*practice_records(), game_update(post={"kills": 4, "deaths": 0})]
    kd = blue_player(tmp_path, records)["kd"]
    assert kd["ratio"] is None
    assert (kd["kills"], kd["deaths"], kd["games"]) == (4, 0, 1)
    assert kd["missing"]["ratio"]


def test_kd_uses_corrected_totals_after_the_last_round(tmp_path):
    records = [
        *practice_records(),
        game_update(post={"kills": 5, "deaths": 2}),
        kill_reversal(killer="kite", victim="fern", post={"kills": 4, "deaths": 2}, delta={"kills": -1}),
    ]
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 2.0, "kills": 4, "deaths": 2, "games": 1, "missing": {}}

    records.append(kill_reversal(killer="kite", victim="fern", post={"kills": 3}, delta={"kills": -1}))
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_needs_a_full_report_after_a_kill_reversal_reported_as_a_change(tmp_path):
    records = [
        *practice_records(),
        game_update(post={"kills": 5, "deaths": 2}),
        kill_reversal(killer="kite", victim="fern", delta={"kills": -1}),
    ]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(kill_reversal(killer="fern", victim="kite", delta={"deaths": -3}))
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(game_update(post={"kills": 4, "deaths": 2}))
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 2.0, "kills": 4, "deaths": 2, "games": 1, "missing": {}}


def test_kd_stays_unknown_after_an_unreadable_count_until_a_complete_report(tmp_path):
    records = [
        *practice_records(),
        game_update(post={"kills": 5, "deaths": 2}),
        game_update(post={"kills": "four", "deaths": 2}),
    ]
    assert blue_player(tmp_path / "unreadable", records)["kd"] is None

    records.extend([game_update(delta={"kills": 1}), game_update(post={"kills": 4})])
    assert blue_player(tmp_path / "incomplete", records)["kd"] is None

    totals = {"kills": 4, "deaths": 2}
    records.append(game_update(post=totals))
    assert blue_player(tmp_path / "complete", records)["kd"] == {"ratio": 2.0, **totals, "games": 1, "missing": {}}


@pytest.mark.parametrize("other_player", [None, {"id": "fern", "kills": 5}], ids=["absent", "partial"])
def test_kd_recovers_only_players_with_both_totals_in_a_later_full_report(tmp_path, other_player):
    games = tmp_path / "games"
    local_copy(games)
    initial = game_update(post={"kills": 5, "deaths": 2})
    initial["events"][0]["seriesState"]["games"][0]["teams"][0]["players"].append(
        {"id": "fern", "kills": 3, "deaths": 1}
    )
    recovery = game_update(post={"kills": 4, "deaths": 2})
    if other_player is not None:
        recovery["events"][0]["seriesState"]["games"][0]["teams"][0]["players"].append(other_player)
    records = [*practice_records(), initial, game_update(post={"kills": "four", "deaths": 2}), recovery]
    (games / "val/practice.json").write_text(json.dumps(records))

    totals = read_game(catalog(games).entries[PRACTICE_ID]).player_totals
    assert {player: (total.kills, total.deaths) for player, total in totals.items()} == {
        "kite": (4, 2),
        "fern": (None, None),
    }


def test_kd_does_not_treat_a_null_full_state_flag_as_a_full_report(tmp_path):
    report = game_update(post={"kills": 4, "deaths": 2})
    report["events"][0]["includesFullState"] = None
    records = [*practice_records(), game_update(post={"kills": 5, "deaths": 2}), report]

    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_stays_unknown_after_an_explicit_null_until_both_totals_are_reported(tmp_path):
    records = [
        *practice_records(),
        game_update(post={"kills": 5, "deaths": 2}),
        game_update(post={"kills": None}),
    ]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(game_update(post={"kills": 6}))
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(game_update(post={"kills": 6, "deaths": 2}))
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 3.0, "kills": 6, "deaths": 2, "games": 1, "missing": {}}

    records.append(game_update(delta={"deaths": None}))
    assert blue_player(tmp_path, records)["kd"] is None


def test_kd_without_a_final_score_needs_the_game_end_in_the_feed(tmp_path):
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    player = blue_player(tmp_path, records, unfinished=True)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(game_end())
    expected = {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}
    assert blue_player(tmp_path, records, unfinished=True)["kd"] == expected

    # A reversed game end means the feed no longer shows the game ended.
    records.append(game_end("series-!ended-game"))
    assert blue_player(tmp_path, records, unfinished=True)["kd"] is None


def records_with_mid_round_map_restart(restart, *before_next_round):
    records = practice_records()
    first_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
    restart["occurredAt"] = "2026-01-01T12:01:10Z"
    restart["events"][0].update(type="series-started-game", target={"id": "ascent"})
    new_rounds = practice_records()[2:]
    for record in new_rounds:
        at = datetime.fromisoformat(record["occurredAt"])
        record["occurredAt"] = (at + timedelta(minutes=3)).isoformat()
    return [*records[:first_end], restart, *before_next_round, *new_rounds]


def test_map_restart_with_an_unreadable_player_leaves_replay_and_my_team_readable(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    restart = game_update(post={"kills": 4, "deaths": 2})
    restart["events"][0]["seriesState"]["games"][0]["teams"][0]["players"].append({"name": "Practice Reserve"})
    (games / "val/practice.json").write_text(json.dumps(records_with_mid_round_map_restart(restart)))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [(round_["number"], round_["ended_at"]) for round_ in review.json()["rounds"]] == [
        (1, "2026-01-01T12:04:01Z"),
        (2, "2026-01-01T12:04:46Z"),
    ]
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert overview["games_with_players"] == 1
    (player,) = overview["players"]
    assert player["id"] == "kite"
    assert player["agents"] == [{"agent": "Jett", "games": 1}]
    assert player["kd"] is None

    # Add a game checks player reports even outside a round.
    with pytest.raises(PickError, match="round records could not be read"):
        validate_replay(catalog(games).entries[PRACTICE_ID])


def test_an_update_before_the_restarted_maps_first_round_stays_out_of_replay(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    update = game_update(delta={"name": "Between attempts", "character": {"name": "Omen"}})
    update["occurredAt"] = "2026-01-01T12:01:20Z"
    records = records_with_mid_round_map_restart(game_update(), update)
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    _, rounds = read_game(entry)
    assert rounds[1].started_at == "2026-01-01T12:03:05+00:00"
    kite = [sample for sample in rounds[1].timeline(PRACTICE_ID).players if sample.player_id == "kite"]
    assert {(sample.name, sample.agent) for sample in kite} == {("Kite", "Jett")}
    # The latest attempt contains a complete set of rounds and results.
    validate_replay(entry)


def first_round_of_restarted_map():
    record = next(record for record in practice_records() if record["events"][0]["type"] == "game-started-round")
    record["occurredAt"] = "2026-01-01T12:03:02Z"
    return record


def test_late_end_reversal_cannot_reopen_an_abandoned_round(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    first_end = next(record["events"][0] for record in records if record["events"][0]["type"] == "game-ended-round")
    reversal = game_update(kind="game-!ended-round")
    reversal["occurredAt"] = "2026-01-01T12:02:01Z"
    reversal["events"][0].update(actor=first_end["actor"], target=first_end["target"])
    update = game_update(delta={"name": "Between attempts", "character": {"name": "Omen"}})
    update["occurredAt"] = "2026-01-01T12:02:02Z"
    records.extend([game_end("series-started-game"), reversal, update])
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    detail, rounds = read_game(entry)
    assert 1 not in rounds, rounds[1].frames[-1].at
    assert detail.rounds is None


def test_a_new_round_cannot_inherit_the_abandoned_round_result(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = [*practice_records(), game_end("series-started-game"), first_round_of_restarted_map()]
    (games / "val/practice.json").write_text(json.dumps(records))
    detail, _ = read_game(catalog(games).entries[PRACTICE_ID])

    first = detail.rounds[0]
    assert first.ended_at is None
    assert first.winner_team_id is None
    assert first.score_after is None
    assert [round_.number for round_ in detail.rounds] == [1]


@pytest.mark.parametrize("kind", ["game-ended-round", "game-!ended-round", "game-!started-round"])
def test_import_requires_a_round_in_the_latest_attempt_for_a_boundary(tmp_path, kind):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    old_end = records[-1]["events"][0]
    boundary = game_update(kind=kind)
    boundary["occurredAt"] = "2026-01-01T12:02:01Z"
    boundary["events"][0].update(actor=old_end["actor"], target=old_end["target"])
    records.extend([game_end("series-started-game"), boundary])
    (games / "val/practice.json").write_text(json.dumps(records))

    with pytest.raises(InvalidRounds, match="without a matching"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


@pytest.fixture
def restarted_one_round_map(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text().replace("red,Team Liquid,1", "red,Team Liquid,0"))
    records = [*practice_records(), game_end("series-started-game")]
    start = first_round_of_restarted_map()
    start["events"][0]["target"]["id"] = "new-1"
    end = next(record for record in practice_records() if record["events"][0]["type"] == "game-ended-round")
    end["occurredAt"] = "2026-01-01T12:03:10Z"
    end["events"][0]["target"]["id"] = "new-1"
    return games, records, start, end


@pytest.mark.parametrize("view", ["replay", "kd", "import"])
@pytest.mark.parametrize("new_round_open", [False, True], ids=["before-start", "round-open"])
def test_delayed_round_end_cannot_supply_evidence_for_a_new_attempt(
    tmp_path, restarted_one_round_map, new_round_open, view
):
    games, records, start, end = restarted_one_round_map
    delayed = next(record for record in practice_records() if record["events"][0]["type"] == "game-ended-round")
    delayed["occurredAt"] = "2026-01-01T12:03:03Z" if new_round_open else "2026-01-01T12:02:01Z"
    event = delayed["events"][0]
    event["target"]["id"] = "old-1"
    event["seriesState"]["games"][0]["teams"] = player_report({"kills": 9, "deaths": 1})["games"][0]["teams"]
    if new_round_open:
        records.append(start)
    records.append(delayed)
    if view == "kd" and not new_round_open:
        records.extend([start, end])
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    if view == "import":
        with pytest.raises(PickError, match="different ID" if new_round_open else "matching start or result"):
            validate_replay(entry)
    elif view == "kd":
        api = signed_in_client(games, tmp_path / "work")
        (kite,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
        assert kite["kd"] is None
    else:
        detail, _ = read_game(entry)
        if new_round_open:
            (round_,) = detail.rounds
            assert (round_.ended_at, round_.winner_team_id, round_.score_after) == (None, None, None)
        else:
            assert detail.rounds is None


def late_buy_phase_end(report):
    """The end of round 1's buy phase, which names the round drill-1, sent again with a full report after a restart."""
    buy = copy.deepcopy(
        next(record for record in practice_records() if record["events"][0]["type"] == "round-ended-freezetime")
    )
    buy["occurredAt"] = "2026-01-01T12:03:30Z"
    assert buy["events"][0]["actor"]["id"] == "drill-1"
    buy["events"][0].update(includesFullState=True, seriesState=report)
    return buy


@pytest.mark.parametrize(("round_id", "ratio"), [("drill-1", 3.0), ("new-1", 0.5)], ids=["abandoned", "this-attempt"])
def test_a_late_buy_phase_report_from_an_abandoned_attempt_counts_for_nothing(
    tmp_path, restarted_one_round_map, round_id, ratio
):
    games, records, start, end = restarted_one_round_map
    totals = game_update(post={"kills": 3, "deaths": 1})
    totals["occurredAt"] = "2026-01-01T12:03:04Z"
    # While this attempt's round 1 is being played, the end of a buy phase reports other totals. It names the abandoned
    # attempt's round 1, or this attempt's.
    buy = late_buy_phase_end(player_report({"kills": 1, "deaths": 2}))
    buy["occurredAt"] = "2026-01-01T12:03:05Z"
    buy["events"][0]["actor"]["id"] = round_id
    (games / "val/practice.json").write_text(json.dumps([*records, start, totals, buy, end]))
    api = signed_in_client(games, tmp_path / "work")

    (kite,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
    kills, deaths = (3, 1) if round_id == "drill-1" else (1, 2)
    assert kite["kd"] == {"ratio": ratio, "kills": kills, "deaths": deaths, "games": 1, "missing": {}}


@pytest.mark.parametrize("named_by", ["round-start", "buy-phase-only"])
def test_a_round_id_any_event_of_an_abandoned_attempt_gives_marks_its_late_reports(
    tmp_path, restarted_one_round_map, named_by
):
    games, records, start, end = restarted_one_round_map
    # The map restarts during the abandoned attempt's round 1, after the end of its buy phase. The round's start names
    # it drill-1, or gives no ID, so that only the end of its buy phase names it.
    *played, restart = records
    assert restart["events"][0]["type"] == "series-started-game"
    opening = [record for record in played if record["occurredAt"] <= "2026-01-01T12:00:10Z"]
    first_start = next(record for record in opening if record["events"][0]["type"] == "game-started-round")
    if named_by == "buy-phase-only":
        del first_start["events"][0]["target"]["id"]
    final = game_update(post={"kills": 3, "deaths": 1})
    final["occurredAt"] = "2026-01-01T12:03:20Z"
    buy = late_buy_phase_end(player_report({"kills": 1, "deaths": 2}))
    (games / "val/practice.json").write_text(json.dumps([*opening, restart, start, end, final, buy]))
    api = signed_in_client(games, tmp_path / "work")

    (kite,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
    assert kite["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}


@pytest.mark.parametrize("players", ["readable", "unreadable"])
def test_adding_a_game_checks_the_teams_of_a_late_report_from_an_abandoned_attempt(
    tmp_path, restarted_one_round_map, players
):
    games, records, start, end = restarted_one_round_map
    report = player_report({"kills": 1, "deaths": 2})
    if players == "unreadable":
        report["games"][0]["teams"][0]["players"].append(None)
    # The late end of the abandoned attempt's buy phase counts for nothing, but adding the game still checks its teams.
    (games / "val/practice.json").write_text(json.dumps([*records, start, end, late_buy_phase_end(report)]))
    entry = catalog(games).entries[PRACTICE_ID]

    with pytest.raises(PickError, match="unreadable player") if players == "unreadable" else nullcontext():
        validate_replay(entry)


@pytest.mark.parametrize("arrives", ["round-open", "round-ended"])
def test_a_late_start_from_an_abandoned_attempt_leaves_the_new_attempts_round_alone(
    tmp_path, restarted_one_round_map, arrives
):
    games, records, start, end = restarted_one_round_map
    # A delayed start names the abandoned attempt's round 1, while the new attempt's round 1 is open or after it ended.
    delayed = first_round_of_restarted_map()
    assert delayed["events"][0]["target"]["id"] == "drill-1"
    delayed["occurredAt"] = "2026-01-01T12:03:05Z" if arrives == "round-open" else "2026-01-01T12:03:15Z"
    final = game_update(post={"kills": 3, "deaths": 1})
    final["occurredAt"] = "2026-01-01T12:03:20Z"
    played = [start, delayed, end] if arrives == "round-open" else [start, end, delayed]
    (games / "val/practice.json").write_text(json.dumps([*records, *played, final]))
    entry = catalog(games).entries[PRACTICE_ID]

    replay = read_game(entry)
    assert list(replay[1]) == [1]
    assert (replay[1][1].started_at, replay[1][1].ended_at) == (start["occurredAt"], end["occurredAt"])
    api = signed_in_client(games, tmp_path / "work")
    (kite,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
    assert kite["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}
    with pytest.raises(InvalidRounds, match="same round more than once"):
        read_game(entry, check_rounds=True)


def test_the_new_attempts_start_for_its_next_round_can_repeat_a_round_id_of_the_abandoned_attempt(
    restarted_one_round_map,
):
    games, records, start, end = restarted_one_round_map
    # The new attempt's round 2 starts and ends with the ID that the abandoned attempt gave its own round 2.
    second_start = next(
        record
        for record in practice_records()
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    second_start["occurredAt"] = "2026-01-01T12:03:30Z"
    second_end = round_end(practice_records(), 2)
    assert second_end["events"][0]["target"]["id"] == "drill-2"
    second_end["occurredAt"] = "2026-01-01T12:03:40Z"
    (games / "val/practice.json").write_text(json.dumps([*records, start, end, second_start, second_end]))

    replay = read_game(catalog(games).entries[PRACTICE_ID])
    assert list(replay[1]) == [1, 2]
    assert (replay[1][2].started_at, replay[1][2].ended_at) == (second_start["occurredAt"], second_end["occurredAt"])


@pytest.mark.parametrize("second_id", ["shared", "drill-2"], ids=["same-id", "own-id"])
def test_adding_a_game_needs_a_round_id_from_any_event_to_name_one_round(tmp_path, second_id):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # Round 1 starts and ends with only its number, and the end of its buy phase names it "shared". Round 2's events
    # give it that ID too, or its own.
    for record in records:
        event = record["events"][0]
        for role in ("actor", "target"):
            entity = event.get(role)
            if not (isinstance(entity, dict) and entity.get("type") == "round"):
                continue
            if entity["id"] == "drill-2":
                entity["id"] = second_id
            elif event["type"] == "round-ended-freezetime":
                entity["id"] = "shared"
            else:
                del entity["id"]
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    with pytest.raises(PickError, match="names more than one round") if second_id == "shared" else nullcontext():
        validate_replay(entry)


def test_a_late_start_for_an_earlier_round_leaves_the_rounds_as_they_were(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # After round 2 has started, a delayed start for round 1 arrives.
    delayed = first_round_of_restarted_map()
    delayed["occurredAt"] = "2026-01-01T12:01:40Z"
    position = next(index for index, record in enumerate(records) if record["occurredAt"] > delayed["occurredAt"])
    records.insert(position, delayed)
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    rounds = read_game(entry)[1]
    assert [(round_.number, round_.started_at, round_.ended_at) for round_ in rounds.values()] == [
        (1, "2026-01-01T12:00:05Z", "2026-01-01T12:01:01Z"),
        (2, "2026-01-01T12:01:30Z", "2026-01-01T12:01:46Z"),
    ]
    with pytest.raises(InvalidRounds, match="same round more than once"):
        read_game(entry, check_rounds=True)


def test_a_late_start_for_an_earlier_round_still_counts_the_teams_it_reports(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # After round 2 has started, a delayed start for round 1 lists Kite, who plays for Blue, on Red.
    delayed = first_round_of_restarted_map()
    delayed["occurredAt"] = "2026-01-01T12:01:40Z"
    red_kite = {"id": "ascent", "teams": [{"id": "red", "players": [{"id": "kite"}]}]}
    delayed["events"][0]["seriesState"] = {"games": [red_kite]}
    position = next(index for index, record in enumerate(records) if record["occurredAt"] > delayed["occurredAt"])
    records.insert(position, delayed)
    (games / "val/practice.json").write_text(json.dumps(records))

    # It is part of this attempt, so Kite counts for neither team.
    assert read_game(catalog(games).entries[PRACTICE_ID]).reported_teams["kite"] == {"blue", "red"}
    api = signed_in_client(games, tmp_path / "work")
    blue = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert (blue["games_with_players"], blue["players"]) == (0, None)


@pytest.mark.parametrize("before", ["buy-phase-end", "game-end", "undone-game-end", "player-update"])
def test_any_event_that_names_a_round_or_ends_the_map_makes_a_later_start_of_it_a_restart(tmp_path, before):
    games = tmp_path / "games"
    local_copy(games)
    opening = practice_records()[:2]
    assert [record["events"][0]["type"] for record in opening] == ["grid-started-feed", "series-started-game"]
    if before == "buy-phase-end":
        # Round 1's buy phase ends, though the feed sent no start for that round, and its report gives no results.
        earlier = [
            next(record for record in practice_records() if record["events"][0]["type"] == "round-ended-freezetime")
        ]
        assert "segments" not in earlier[0]["events"][0]["seriesState"]["games"][0]
    elif before == "player-update":
        # An update that names no round.
        update = game_update(post={"kills": 0, "deaths": 0})
        update["occurredAt"] = "2026-01-01T12:00:10Z"
        earlier = [update]
    else:
        # The map ends, though the feed reported no round events or results, and that end may be undone.
        earlier = [game_end()] if before == "game-end" else [game_end(), game_end("series-!ended-game")]
    # Once the map has started again, a full report lists round 1's result while no round is being played.
    result = round_end(practice_records(), 1)["events"][0]["seriesState"]["games"][0]["segments"]
    report = game_update()
    report["occurredAt"] = "2026-01-01T12:02:30Z"
    report["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": result}]})
    (games / "val/practice.json").write_text(json.dumps([*opening, *earlier, game_end("series-started-game"), report]))

    detail, _ = read_game(catalog(games).entries[PRACTICE_ID])
    if before == "player-update":
        (round_,) = detail.rounds
        assert round_.winner_team_id == "blue"
    else:
        # The start after it restarts the map, so the result left over from the abandoned attempt gives no round.
        assert detail.rounds is None


@pytest.mark.parametrize("view", ["replay", "kd", "import"])
def test_an_abandoned_round_id_cannot_end_a_new_round_started_without_one(tmp_path, restarted_one_round_map, view):
    games, records, start, _ = restarted_one_round_map
    del start["events"][0]["target"]["id"]
    # The delayed end names the abandoned attempt's round 1 by its own ID, with the same sequence number.
    delayed = next(record for record in practice_records() if record["events"][0]["type"] == "game-ended-round")
    delayed["occurredAt"] = "2026-01-01T12:03:03Z"
    event = delayed["events"][0]
    assert event["target"]["id"] == "drill-1"
    event["seriesState"]["games"][0]["teams"] = player_report({"kills": 9, "deaths": 1})["games"][0]["teams"]
    (games / "val/practice.json").write_text(json.dumps([*records, start, delayed]))
    entry = catalog(games).entries[PRACTICE_ID]

    if view == "import":
        with pytest.raises(PickError, match="without a matching round"):
            validate_replay(entry)
    elif view == "kd":
        api = signed_in_client(games, tmp_path / "work")
        (kite,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
        assert kite["kd"] is None
    else:
        detail, _ = read_game(entry)
        (round_,) = detail.rounds
        assert (round_.ended_at, round_.winner_team_id, round_.score_after) == (None, None, None)


def test_a_late_report_from_an_abandoned_attempt_reports_no_teams(tmp_path, restarted_one_round_map):
    games, records, start, end = restarted_one_round_map
    # After the new attempt's round 1, a delayed end names the abandoned round 1 and reports Kite on Red.
    delayed = copy.deepcopy(round_end(practice_records(), 1))
    delayed["occurredAt"] = "2026-01-01T12:03:12Z"
    event = delayed["events"][0]
    assert event["target"]["id"] == "drill-1"
    event["seriesStateDelta"] = {"games": [{"id": "ascent", "teams": [{"id": "red", "players": [{"id": "kite"}]}]}]}
    totals = game_update(post={"kills": 4, "deaths": 2})
    totals["occurredAt"] = "2026-01-01T12:03:13Z"
    (games / "val/practice.json").write_text(json.dumps([*records, start, end, delayed, totals]))
    api = signed_in_client(games, tmp_path / "work")

    blue = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert blue["games_with_players"] == 1
    (kite,) = blue["players"]
    assert kite["id"] == "kite"
    assert kite["kd"] == {"ratio": 2.0, "kills": 4, "deaths": 2, "games": 1, "missing": {}}


def test_import_takes_a_result_for_an_end_without_a_start_only_from_the_game_end(restarted_one_round_map):
    games, records, _, end = restarted_one_round_map
    segments = end["events"][0]["seriesState"]["games"][0]["segments"]
    result = game_end()
    result["occurredAt"] = "2026-01-01T12:03:11Z"
    result["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": []}]})
    # The game end gives no results. A later update repeats round 1's result, which may be the abandoned attempt's.
    later = game_update(post={"kills": 1, "deaths": 0})
    later["occurredAt"] = "2026-01-01T12:03:12Z"
    later["events"][0]["seriesState"]["games"][0]["segments"] = segments
    (games / "val/practice.json").write_text(json.dumps([*records, end, result, later]))
    entry = catalog(games).entries[PRACTICE_ID]

    with pytest.raises(PickError, match="matching start or result"):
        validate_replay(entry)
    detail, rounds = read_game(entry)
    assert rounds == {}
    assert detail.rounds is None


def test_a_restart_after_an_undone_round_start_still_keeps_old_results_out(tmp_path):
    records = practice_records()
    records = records[: records.index(round_end(records, 1)) + 1]
    undo = game_update(kind="game-!started-round")
    undo["occurredAt"] = "2026-01-01T12:01:10Z"
    undo["events"][0]["target"] = {"type": "round", "id": "drill-1", "state": {"sequenceNumber": 1}}
    # After the restart, a full report repeats the result of the round whose start was undone.
    snapshot = game_update(post={"kills": 1, "deaths": 0})
    snapshot["occurredAt"] = "2026-01-01T12:02:05Z"
    snapshot["events"][0]["seriesState"]["games"][0]["segments"] = round_end(records, 1)["events"][0]["seriesState"][
        "games"
    ][0]["segments"]
    records += [undo, game_end("series-started-game"), snapshot]
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(records))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds == {}
    assert detail.rounds is None


def test_kd_waits_for_a_round_played_after_the_final_score(tmp_path):
    records = practice_records()
    # The index gives a final score of 1-1, but the feed goes on to start round 3 and report its totals.
    third = copy.deepcopy(next(record for record in records if record["events"][0]["target"].get("id") == "drill-2"))
    third["occurredAt"] = "2026-01-01T12:01:50Z"
    third["events"][0]["target"].update(id="drill-3", state={"sequenceNumber": 3})
    totals = game_update(post={"kills": 4, "deaths": 2})
    totals["occurredAt"] = "2026-01-01T12:01:55Z"
    assert blue_player(tmp_path / "before", [*records, totals])["kd"]["kills"] == 4
    assert blue_player(tmp_path / "after", [*records, third, totals])["kd"] is None


@pytest.mark.parametrize("report", ["round-start", "mid-round"])
def test_a_restarted_map_takes_results_only_for_rounds_it_has_ended(tmp_path, report):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    old_results = round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"]
    later = [first_round_of_restarted_map()]
    if report == "mid-round":
        freezetime = next(
            record for record in practice_records() if record["events"][0]["type"] == "round-ended-freezetime"
        )
        freezetime["occurredAt"] = "2026-01-01T12:03:10Z"
        later.append(freezetime)
    # A full report in the new attempt still lists the abandoned attempt's results for rounds 1 and 2.
    later[-1]["events"][0]["seriesState"]["games"][0]["segments"] = old_results
    (games / "val/practice.json").write_text(json.dumps([*records, game_end("series-started-game"), *later]))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert list(rounds) == [1]
    (round_,) = detail.rounds
    assert (round_.ended_at, round_.winner_team_id, round_.score_after) == (None, None, None)


@pytest.mark.parametrize("restarted", [False, True], ids=["one-attempt", "restarted-map"])
def test_a_report_during_a_round_gives_that_round_no_result(tmp_path, restarted):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    results = copy.deepcopy(round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"])
    if restarted:
        # A report in the new attempt's round 1 still lists the abandoned attempt's results.
        report = next(
            record for record in practice_records() if record["events"][0]["type"] == "round-ended-freezetime"
        )
        report["occurredAt"] = "2026-01-01T12:03:10Z"
        end = round_end(practice_records(), 1)
        end["occurredAt"] = "2026-01-01T12:03:20Z"
        records.extend([game_end("series-started-game"), first_round_of_restarted_map(), report, end])
        number = 1
    else:
        # A report in round 2 lists a result for round 2 before the round ends.
        report = [record for record in records if record["events"][0]["type"] == "round-ended-freezetime"][1]
        end = round_end(records, 2)
        number = 2
    report["events"][0]["seriesState"]["games"][0]["segments"] = results
    # The round's own end reports no results.
    end["events"][0]["seriesState"]["games"][0]["segments"] = None
    (games / "val/practice.json").write_text(json.dumps(records))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert list(rounds) == list(range(1, number + 1))
    assert rounds[number].ended_at is not None
    assert rounds[number].winner is None
    assert (detail.rounds[-1].winner_team_id, detail.rounds[-1].score_after) == (None, None)
    if number == 2:
        assert rounds[1].winner is not None


@pytest.mark.parametrize("restarted", [False, True], ids=["one-attempt", "restarted-map"])
def test_import_checks_the_team_entries_of_a_result_it_does_not_use(tmp_path, restarted):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    results = copy.deepcopy(round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"])
    # Round 2's result names its winner by a number instead of a text ID.
    results[1]["teams"][1]["id"] = 7
    if restarted:
        # The new attempt hasn't played round 2, so it doesn't use that result.
        report = first_round_of_restarted_map()
        records.extend([game_end("series-started-game"), report])
    else:
        # The report comes while round 2 is being played, so it gives round 2 no result.
        report = [record for record in records if record["events"][0]["type"] == "round-ended-freezetime"][1]
        round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"] = None
    report["events"][0]["seriesState"]["games"][0]["segments"] = results
    (games / "val/practice.json").write_text(json.dumps(records))

    read_game(catalog(games).entries[PRACTICE_ID])
    with pytest.raises(InvalidRounds, match="unreadable team ID"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


@pytest.mark.parametrize("ending", ["no-results", "empty-teams", "no-winner"])
@pytest.mark.parametrize("restarted", [False, True], ids=["one-attempt", "restarted-map"])
def test_a_round_that_ends_without_a_result_takes_a_later_one_only_without_a_restart(tmp_path, restarted, ending):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    first_end, second_start = round_end(records, 1), records[records.index(round_end(records, 1)) + 1]
    assert second_start["events"][0]["type"] == "game-started-round"
    winner = next(
        team["id"] for team in first_end["events"][0]["seriesState"]["games"][0]["segments"][0]["teams"] if team["won"]
    )
    results = copy.deepcopy(round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"])
    # Round 1 ends without a result, and the next round's start lists one for it. An entry for the round that names
    # no winner gives no result either.
    end_report = first_end["events"][0]["seriesState"]["games"][0]
    if ending == "no-results":
        end_report["segments"] = None
    else:
        (entry,) = end_report["segments"]
        assert entry["sequenceNumber"] == 1
        if ending == "empty-teams":
            entry["teams"] = []
        else:
            for team in entry["teams"]:
                team["won"] = False
    second_start["events"][0]["seriesState"]["games"][0]["segments"] = results
    later = records[: records.index(second_start) + 1]
    if restarted:
        # After a restart, that list may still be the abandoned attempt's.
        for record, at in zip(
            later[2:], ["12:03:02", "12:03:10", "12:03:14", "12:03:22", "12:03:40", "12:03:41", "12:03:50"], strict=True
        ):
            record["occurredAt"] = f"2026-01-01T{at}Z"
        later = [*practice_records(), game_end("series-started-game"), *later[2:]]
    (games / "val/practice.json").write_text(json.dumps(later))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert list(rounds) == [1, 2]
    assert rounds[1].ended_at is not None
    assert rounds[1].winner == (None if restarted else winner)
    assert (detail.rounds[0].score_after is None) is restarted


def results_report(segments, at):
    event = {"id": "invented-results", "type": "team-updated-team", "includesFullState": True}
    event["seriesState"] = {"games": [{"id": "ascent", "segments": segments}]}
    return {"occurredAt": at, "events": [event]}


@pytest.mark.parametrize("undone", [True, False], ids=["game-end-undone", "game-end-stands"])
def test_a_kill_after_an_undone_game_end_counts_in_the_round_it_left_open(tmp_path, undone):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    kill = next(record for record in records if record["events"][0]["type"] == "player-killed-player")
    last_end = round_end(records, 2)
    records.remove(kill)
    records.remove(last_end)
    # The game ends while round 2 is open and a kill follows. Then the game end is undone, or not, and round 2 ends.
    end = game_end()
    end["occurredAt"] = "2026-01-01T12:01:40Z"
    records.extend([end, kill])
    if undone:
        undo = game_end("series-!ended-game")
        undo["occurredAt"] = "2026-01-01T12:01:50Z"
        records.append(undo)
    last_end["occurredAt"] = "2026-01-01T12:01:55Z"
    records.append(last_end)
    (games / "val/practice.json").write_text(json.dumps(records))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    events = rounds[2].timeline(PRACTICE_ID).events or []
    assert [(event.killer_id, event.victim_id) for event in events if event.kind == "kill"] == (
        [("fern", "kite")] if undone else []
    )
    assert rounds[2].ended_at is not None


@pytest.mark.parametrize("names_winner", [True, False], ids=["names-winner", "no-winner"])
def test_after_a_restart_the_game_end_gives_a_result_only_for_a_round_it_names_a_winner_for(
    tmp_path, restarted_one_round_map, names_winner
):
    games, records, start, _ = restarted_one_round_map
    old_first = round_end(practice_records(), 1)["events"][0]["seriesState"]["games"][0]["segments"][0]
    winner = next(team["id"] for team in old_first["teams"] if team["won"])
    # The game end's own report lists the open new round 1, with or without a winner, and a later report repeats the
    # abandoned attempt's result for it.
    entry = copy.deepcopy(old_first)
    if not names_winner:
        entry["teams"] = []
    end = game_end()
    end["occurredAt"] = "2026-01-01T12:03:20Z"
    end["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": [entry]}]})
    later = results_report([old_first], "2026-01-01T12:03:30Z")
    (games / "val/practice.json").write_text(json.dumps([*records, start, end, later]))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds[1].winner == (winner if names_winner else None)


@pytest.mark.parametrize("undone", [False, True], ids=["game-ended", "game-end-undone"])
def test_a_report_after_the_game_end_keeps_the_last_rounds_result_while_the_end_stands(tmp_path, undone):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    last_end = round_end(records, 2)
    results = last_end["events"][0]["seriesState"]["games"][0]["segments"]
    # The last round has no end of its own, so the game end's report gives its result, and a later report repeats it.
    records.remove(last_end)
    end = game_end()
    end["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": results}]})
    records.extend([end, results_report(results, "2026-01-01T12:02:05Z")])
    if undone:
        # Without the game end, the last round never ended, so it has no result.
        undo = game_end("series-!ended-game")
        undo["occurredAt"] = "2026-01-01T12:02:10Z"
        records.append(undo)
    (games / "val/practice.json").write_text(json.dumps(records))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds[2].ended_at is None
    winner = next(team["id"] for team in results[1]["teams"] if team["won"])
    assert rounds[2].winner == (None if undone else winner)
    assert (detail.rounds[1].score_after is None) is undone
    if undone:
        with pytest.raises(PickError, match="round winners do not match"):
            validate_replay(catalog(games).entries[PRACTICE_ID])
    else:
        validate_replay(catalog(games).entries[PRACTICE_ID])


@pytest.mark.parametrize("game_end_report", [False, True], ids=["bare-game-end", "game-end-with-report"])
def test_a_report_after_the_game_end_adds_no_player_to_the_open_last_round(tmp_path, game_end_report):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    last_end = round_end(records, 2)
    # The last round has no end of its own, so it is still open when the game ends.
    records.remove(last_end)
    end = game_end()
    if game_end_report:
        end["events"][0].update(includesFullState=True, seriesState=copy.deepcopy(last_end["events"][0]["seriesState"]))
    # After the game end, a team report first lists a reserve player.
    snapshot = copy.deepcopy(
        [record for record in records if record["events"][0]["type"] == "round-ended-freezetime"][1]
    )
    snapshot["occurredAt"] = "2026-01-01T12:02:05Z"
    snapshot["events"][0]["type"] = "team-updated-team"
    blue = snapshot["events"][0]["seriesState"]["games"][0]["teams"][0]
    blue["players"].append({**blue["players"][0], "id": "reserve", "name": "Reserve"})
    records.extend([end, snapshot])
    (games / "val/practice.json").write_text(json.dumps(records))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert "reserve" not in {sample.player_id for sample in rounds[2].timeline(PRACTICE_ID).players or ()}
    api = signed_in_client(games, tmp_path / "work")
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert [player["id"] for player in overview["players"]] == ["kite"]


@pytest.mark.parametrize(
    ("round_end_at", "end_gives_result", "winner"),
    [
        pytest.param("2026-01-01T12:02:20Z", False, None, id="round-ends-after-the-undo"),
        pytest.param("2026-01-01T12:02:05Z", False, None, id="round-ends-before-the-undo"),
        pytest.param("2026-01-01T12:02:05Z", True, "red", id="round-end-gives-its-result"),
    ],
)
def test_an_undone_game_end_gives_the_round_it_left_open_no_result(tmp_path, round_end_at, end_gives_result, winner):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    last_end = round_end(records, 2)
    results = last_end["events"][0]["seriesState"]["games"][0]["segments"]
    records.remove(last_end)
    # The game end names a winner for the open last round, then it is undone. The round ends after or before the
    # undo, with or without its own result.
    end = game_end()
    end["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": results}]})
    undo = game_end("series-!ended-game")
    undo["occurredAt"] = "2026-01-01T12:02:10Z"
    later_end = copy.deepcopy(last_end)
    later_end["occurredAt"] = round_end_at
    if not end_gives_result:
        later_end["events"][0]["seriesState"]["games"][0]["segments"] = None
    records.extend(sorted([end, undo, later_end], key=lambda record: record["occurredAt"]))
    (games / "val/practice.json").write_text(json.dumps(records))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds[2].ended_at is not None
    assert rounds[2].winner == winner
    assert (detail.rounds[1].score_after is None) is (winner is None)


@pytest.mark.parametrize(("blue", "red"), [("-1", "3"), ("3", "-1")], ids=["first-team", "second-team"])
def test_a_negative_index_score_cannot_be_read(tmp_path, blue, red):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    text = index.read_text()
    assert text.count("blue,Cloud9,1,red,Team Liquid,1") == 1
    index.write_text(text.replace("blue,Cloud9,1,red,Team Liquid,1", f"blue,Cloud9,{blue},red,Team Liquid,{red}"))
    api = signed_in_client(games, tmp_path / "work")

    listed = api.get("/games", params={"source": "local"}).json()
    assert [game["id"] for game in listed["games"]] == []
    assert [(game["id"], game["reason"]) for game in listed["unreadable"]] == [
        (PRACTICE_ID, "The recorded final score could not be read.")
    ]
    # My team doesn't count the game, as for a score that isn't a number.
    assert api.get("/teams", params={"source": "local"}).json()["teams"] == []


@pytest.mark.parametrize("unreadable", [{}, "1-1", 7], ids=["object", "text", "number"])
def test_results_that_are_not_a_list_leave_the_earlier_ones_in_place(tmp_path, unreadable):
    games = tmp_path / "games"
    local_copy(games)
    records = [*practice_records(), results_report(unreadable, "2026-01-01T12:01:50Z")]
    (games / "val/practice.json").write_text(json.dumps(records))

    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert all(rounds[number].winner is not None for number in (1, 2))
    assert detail.rounds[1].score_after is not None
    with pytest.raises(InvalidRounds, match="unreadable round result"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


def malformed_results(records):
    results = copy.deepcopy(round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"])
    results[1]["teams"][1]["id"] = 7
    return results


@pytest.mark.parametrize("where", ["replaced-mid-round", "late-round-end", "map-restart"])
def test_import_checks_the_results_of_every_full_report(tmp_path, restarted_one_round_map, where):
    games, records, start, end = restarted_one_round_map
    if where == "map-restart":
        # The restart's own report lists results, which the new attempt doesn't use.
        records[-1]["events"][0].update(
            includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": malformed_results(records)}]}
        )
        records.extend([start, end])
    else:
        records = practice_records()
        if where == "replaced-mid-round":
            # A report during round 2 lists results that the round's end then replaces with readable ones.
            report = [record for record in records if record["events"][0]["type"] == "round-ended-freezetime"][1]
        else:
            # Round 1's end comes after round 2's, when round 1 is no longer open, so its report is ignored.
            report = round_end(records, 1)
            records.remove(report)
            report["occurredAt"] = "2026-01-01T12:01:50Z"
            records.append(report)
        report["events"][0]["seriesState"]["games"][0]["segments"] = malformed_results(records)
        index = games / "meta/games.csv"
        index.write_text(index.read_text().replace("red,Team Liquid,0", "red,Team Liquid,1"))
    (games / "val/practice.json").write_text(json.dumps(records))

    read_game(catalog(games).entries[PRACTICE_ID])
    with pytest.raises(InvalidRounds, match="unreadable team ID"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


@pytest.mark.parametrize("number", [2, None], ids=["different-number", "no-number"])
def test_matching_round_id_ends_its_round(restarted_one_round_map, number):
    games, records, start, end = restarted_one_round_map
    start["events"][0]["target"]["id"] = "new-round"
    end["events"][0]["target"] = {"id": "new-round", "state": {"sequenceNumber": number}}
    (games / "val/practice.json").write_text(json.dumps([*records, start, end]))
    entry = catalog(games).entries[PRACTICE_ID]

    _, rounds = read_game(entry)
    assert rounds[1].ended_at == end["occurredAt"]
    message = "different number" if number is not None else "missing a valid round number"
    with pytest.raises(InvalidRounds, match=message):
        read_game(entry, check_rounds=True)


@pytest.mark.parametrize("kind", ["game-!started-round", "game-!ended-round"])
def test_a_reversal_with_an_old_round_id_leaves_the_new_round_alone(restarted_one_round_map, kind):
    games, records, start, end = restarted_one_round_map
    reversal = game_update(kind=kind, post={"kills": 9, "deaths": 1})
    reversal["occurredAt"] = "2026-01-01T12:03:11Z"
    reversal["events"][0]["target"] = {"id": "old-1"}
    (games / "val/practice.json").write_text(json.dumps([*records, start, end, reversal]))
    entry = catalog(games).entries[PRACTICE_ID]

    replay = read_game(entry)
    assert replay[1][1].started_at == start["occurredAt"]
    assert replay[1][1].ended_at == end["occurredAt"]
    assert replay.player_totals == {}
    with pytest.raises(InvalidRounds, match="reversal appears without a matching round"):
        read_game(entry, check_rounds=True)


@pytest.mark.parametrize("named_by", ["buy-phase-end", "start"])
def test_an_old_id_the_new_attempt_gives_keeps_naming_its_round_when_the_round_starts_again(
    restarted_one_round_map, named_by
):
    # Invented practice feed: after the map restarts, the new attempt's round 1 starts with drill-1, an ID the
    # abandoned attempt used, and then starts again without an ID. The end of its buy phase, or another start, then
    # names round 1 only by drill-1, and so does its end.
    games, records, start, end = restarted_one_round_map
    start["events"][0]["target"]["id"] = "drill-1"
    restart = copy.deepcopy(start)
    restart["occurredAt"] = "2026-01-01T12:03:05Z"
    del restart["events"][0]["target"]["id"]
    if named_by == "buy-phase-end":
        named = buy_phase_end("drill-1", 1)
        del named["events"][0]["actor"]["state"]
    else:
        named = copy.deepcopy(start)
    named["occurredAt"] = "2026-01-01T12:03:06Z"
    end["events"][0]["target"]["id"] = "drill-1"
    (games / "val/practice.json").write_text(json.dumps([*records, start, restart, named, end]))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    # The new attempt gave drill-1 to round 1, so the event is round 1's, not a late report from the abandoned attempt.
    if named_by == "buy-phase-end":
        assert rounds[1].barriers_dropped_at == "2026-01-01T12:03:06Z"
    else:
        assert rounds[1].started_at == "2026-01-01T12:03:06Z"
    assert rounds[1].ended_at == "2026-01-01T12:03:10Z"


@pytest.mark.parametrize("repeated", [False, True], ids=["game-end-last", "repeated-by-a-later-report"])
def test_import_accepts_an_end_without_a_start_when_an_independent_result_exists(restarted_one_round_map, repeated):
    games, records, _, end = restarted_one_round_map
    result = game_end()
    result["occurredAt"] = "2026-01-01T12:03:11Z"
    segments = end["events"][0]["seriesState"]["games"][0]["segments"]
    result["events"][0].update(includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": segments}]})
    end["events"][0]["seriesState"]["games"][0]["teams"] = player_report({"kills": 9, "deaths": 1})["games"][0]["teams"]
    later = []
    if repeated:
        # A full report after the game end repeats the result the game end gave.
        update = game_update()
        update["occurredAt"] = "2026-01-01T12:03:12Z"
        update["events"][0].update(
            includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": segments}]}
        )
        later.append(update)
    (games / "val/practice.json").write_text(json.dumps([*records, end, result, *later]))
    entry = catalog(games).entries[PRACTICE_ID]

    validate_replay(entry)
    replay = read_game(entry)
    assert replay[1][1].winner == "blue"
    assert replay.player_totals == {}


@pytest.mark.parametrize(
    "kind,target",
    [
        ("game-ended-round", {"id": "old-1"}),
        ("game-!started-round", {"id": "old-1"}),
        ("game-!ended-round", {"id": "old-1"}),
        ("game-started-round", {"id": None}),
    ],
    ids=["game-ended-round", "game-!started-round", "game-!ended-round", "start-without-a-number"],
)
@pytest.mark.parametrize("later_report", [False, True], ids=["no-later-report", "later-full-report"])
def test_an_unmatched_round_event_that_reports_totals_leaves_kd_unknown_until_a_full_report(
    tmp_path, kind, target, later_report
):
    # Nothing the event reports is used: no round in this attempt has the ID "old-1", as round 1 has its own ID,
    # and a start needs a readable round number.
    unmatched = game_update(kind=kind, post={"kills": 9, "deaths": 1})
    unmatched["events"][0]["target"] = target
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), unmatched]
    if later_report:
        records.append(game_update(post={"kills": 4, "deaths": 1}))
    player = blue_player(tmp_path, records)
    assert player["kd"] == (
        {"ratio": 4.0, "kills": 4, "deaths": 1, "games": 1, "missing": {}} if later_report else None
    )


def round_end(records, number):
    return next(
        record
        for record in records
        if record["events"][0]["type"] == "game-ended-round"
        and record["events"][0]["target"]["state"]["sequenceNumber"] == number
    )


def end_reversal(records, number):
    end = round_end(records, number)["events"][0]
    return {
        "occurredAt": "2026-01-01T12:01:48Z",
        "events": [{"type": "game-!ended-round", "actor": end["actor"], "target": end["target"]}],
    }


@pytest.mark.parametrize("kind", ["game-!ended-round", "game-!started-round"])
def test_a_late_undo_of_a_round_boundary_changes_nothing(tmp_path, kind):
    def replay(records, name):
        games = tmp_path / name
        local_copy(games)
        (games / "val/practice.json").write_text(json.dumps(records))
        entry = catalog(games).entries[PRACTICE_ID]
        detail, rounds = read_game(entry)
        return entry, detail, {number: round_.timeline(PRACTICE_ID) for number, round_ in rounds.items()}

    records = practice_records()
    # Round 1's end or start is undone after round 2 has started, before round 2's buy phase, kill and end.
    reversal = end_reversal(records, 1)
    reversal["occurredAt"] = "2026-01-01T12:01:31Z"
    reversal["events"][0]["type"] = kind
    second_start = next(
        index
        for index, record in enumerate(records)
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    entry, *late = replay([*records[: second_start + 1], reversal, *records[second_start + 1 :]], "late-undo")
    _, *without_undo = replay(records, "no-undo")

    # Round 2 keeps its events and its own end, and round 1 keeps its start, end and result.
    assert late == without_undo
    # Import reads the undo the same way.
    validate_replay(entry)


def test_a_rollback_can_reopen_a_round_once_the_later_rounds_start_is_undone(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    second_start = next(
        index
        for index, record in enumerate(records)
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    # Undos come latest first: round 2's start is undone, then round 1's end. Round 1 ends again, and round 2 starts
    # again and plays out.
    start_undo, restart = copy.deepcopy(records[second_start]), copy.deepcopy(records[second_start])
    start_undo["occurredAt"] = "2026-01-01T12:01:31Z"
    start_undo["events"][0]["type"] = "game-!started-round"
    end_undo = end_reversal(records, 1)
    end_undo["occurredAt"] = "2026-01-01T12:01:32Z"
    corrected_end = copy.deepcopy(round_end(records, 1))
    corrected_end["occurredAt"] = "2026-01-01T12:01:33Z"
    restart["occurredAt"] = "2026-01-01T12:01:34Z"
    rollback = [start_undo, end_undo, corrected_end, restart]
    records[second_start + 1 : second_start + 1] = rollback
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    _, rounds = read_game(entry)
    # Round 1's end undo is not late, since no later round's start stands, so the corrected end is the one shown.
    assert (rounds[1].ended_at, rounds[1].winner) == ("2026-01-01T12:01:33Z", "blue")
    assert (rounds[2].started_at, rounds[2].ended_at) == ("2026-01-01T12:01:34Z", "2026-01-01T12:01:46Z")
    validate_replay(entry)


def test_undoing_the_end_of_a_restarted_round_reopens_it(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # The last round, round 2, starts again after its end and ends, then that end is undone.
    restart = copy.deepcopy(
        next(
            record
            for record in records
            if record["events"][0]["type"] == "game-started-round"
            and record["events"][0]["target"]["state"]["sequenceNumber"] == 2
        )
    )
    restart["occurredAt"] = "2026-01-01T12:01:50Z"
    end = copy.deepcopy(round_end(records, 2))
    end["occurredAt"] = "2026-01-01T12:01:55Z"
    reversal = end_reversal(records, 2)
    reversal["occurredAt"] = "2026-01-01T12:01:56Z"
    (games / "val/practice.json").write_text(json.dumps([*records, restart, end, reversal]))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert (rounds[2].started_at, rounds[2].ended_at) == ("2026-01-01T12:01:50Z", None)
    assert rounds[1].ended_at == "2026-01-01T12:01:01Z"


def test_a_repeated_round_end_changes_nothing_in_replay(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    repeated = copy.deepcopy(round_end(records, 1))
    repeated["occurredAt"] = "2026-01-01T12:01:40Z"
    records.insert(records.index(round_end(records, 2)), repeated)
    (games / "val/practice.json").write_text(json.dumps(records))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert (rounds[1].ended_at, rounds[2].ended_at) == ("2026-01-01T12:01:01Z", "2026-01-01T12:01:46Z")


def test_a_late_end_of_an_unended_round_counts_for_kd_but_changes_nothing_in_replay(tmp_path):
    records = practice_records()
    late = round_end(records, 1)
    records.remove(late)
    late["occurredAt"] = "2026-01-01T12:01:50Z"
    records += [late, game_update(post={"kills": 3, "deaths": 1})]
    player = blue_player(tmp_path, records)
    assert player["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}

    _, rounds = read_game(catalog(tmp_path / "games").entries[PRACTICE_ID])
    assert (rounds[1].ended_at, rounds[2].ended_at) == (None, "2026-01-01T12:01:46Z")


@pytest.mark.parametrize("skipped", ["first-end-late", "repeated-end", "late-undo", "unmatched-end", "unplaced-start"])
def test_a_skipped_round_boundary_still_reports_teams(tmp_path, skipped):
    records = practice_records()
    second_start = next(
        index
        for index, record in enumerate(records)
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    if skipped == "first-end-late":
        boundary = round_end(records, 1)
        records.remove(boundary)
        second_start -= 1
    elif skipped == "repeated-end":
        boundary = copy.deepcopy(round_end(records, 1))
    elif skipped == "late-undo":
        boundary = end_reversal(records, 1)
    else:
        boundary = copy.deepcopy(round_end(records, 1))
        event = boundary["events"][0]
        if skipped == "unmatched-end":
            event["target"] = {"type": "round", "id": "drill-9", "state": {"sequenceNumber": 9}}
        else:
            event.update(type="game-started-round", target={"type": "round", "id": "drill", "state": {}})
    # After round 2 has started, a boundary whose totals and results are left out reports Kite on Red.
    boundary["occurredAt"] = "2026-01-01T12:01:31Z"
    boundary["events"][0]["seriesStateDelta"] = {
        "games": [{"id": "ascent", "teams": [{"id": "red", "players": [{"id": "kite"}]}]}]
    }
    records.insert(second_start + 1, boundary)
    records.append(game_update(post={"kills": 4, "deaths": 2}))
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    # Kite was reported on two teams in the attempt, so neither counts Kite's appearance, agent or K/D.
    blue = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    assert blue["games_with_players"] == 0
    assert blue["players"] is None
    red = api.get("/teams/overview", params={"team_id": "red"} | local).json()
    assert [player["id"] for player in red["players"]] == ["fern"]


def test_a_map_restart_report_gives_the_new_attempt_no_results(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    old_results = next(
        event["seriesState"]["games"][0]["segments"]
        for event in (record["events"][0] for record in reversed(records))
        if event.get("includesFullState") and event["seriesState"]["games"][0].get("segments")
    )
    # The restart's own full report still lists the results of the attempt it discards.
    restart = game_end("series-started-game")
    restart["events"][0].update(
        includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": old_results}]}
    )
    (games / "val/practice.json").write_text(json.dumps([*records, restart]))

    # The new attempt hasn't started a round, so Replay has no rounds or results for it yet.
    detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds == {}
    assert detail.rounds is None


def test_a_round_end_gives_its_id_to_a_round_started_without_one(tmp_path):
    records = practice_records()
    start = next(
        record["events"][0]
        for record in records
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    del start["target"]["id"]
    end = round_end(records, 2)["events"][0]
    end["target"]["id"] = "final-round"
    # The reversal names round 2 by the ID its end gave, without repeating the sequence number.
    reversal = {
        "occurredAt": "2026-01-01T12:01:48Z",
        "events": [
            {"type": "game-!ended-round", "actor": end["actor"], "target": {"type": "round", "id": "final-round"}}
        ],
    }
    records += [reversal, game_update(post={"kills": 4, "deaths": 2})]
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(records))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert (rounds[2].round_id, rounds[2].ended_at) == ("final-round", None)
    # The last round is open again and no game end follows, so K/D can't be known.
    assert blue_player(tmp_path / "kd", records)["kd"] is None


def test_a_repeated_round_end_keeps_newer_results(tmp_path):
    def replay_rounds(records):
        games = tmp_path / f"games-{len(records)}"
        local_copy(games)
        (games / "val/practice.json").write_text(json.dumps(records))
        detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
        return detail.rounds, {number: (r.ended_at, r.winner) for number, r in rounds.items()}

    records = practice_records()
    # Round 1's end report again, after round 2 ended, with the results list as it was then.
    repeated = copy.deepcopy(round_end(records, 1))
    repeated["occurredAt"] = "2026-01-01T12:01:50Z"
    assert replay_rounds([*records, repeated]) == replay_rounds(records)


def test_a_round_start_without_a_number_changes_nothing_in_replay(tmp_path):
    def replay_rounds(records):
        games = tmp_path / f"games-{len(records)}"
        local_copy(games)
        (games / "val/practice.json").write_text(json.dumps(records))
        detail, rounds = read_game(catalog(games).entries[PRACTICE_ID])
        return detail.rounds, {number: (r.ended_at, r.winner) for number, r in rounds.items()}

    records = practice_records()
    # A full report on a start with neither a round number nor a round ID, with an empty results list.
    start = game_update(kind="game-started-round", post={})
    start["events"][0]["target"] = {"id": None}
    start["events"][0]["seriesState"]["games"][0]["segments"] = []
    start["occurredAt"] = "2026-01-01T12:01:50Z"
    assert replay_rounds([*records, start]) == replay_rounds(records)


@pytest.mark.parametrize("kind", ["game-started-round", "game-!started-round", "game-!ended-round"])
def test_a_restarted_or_reversed_round_loses_its_earlier_result(tmp_path, kind):
    games = tmp_path / "games"
    local_copy(games)
    # The new start or the reversal comes without a fresh results list.
    reversal = game_update(kind=kind)
    reversal["occurredAt"] = "2026-01-01T12:01:50Z"
    reversal["events"][0]["target"] = {"id": "drill-2", "state": {"sequenceNumber": 2}}
    (games / "val/practice.json").write_text(json.dumps([*practice_records(), reversal]))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds[1].winner is not None
    if kind == "game-!started-round":
        assert list(rounds) == [1]
    else:
        assert (rounds[2].ended_at, rounds[2].winner) == (None, None)


@pytest.mark.parametrize("late", [False, True], ids=["end-without-start", "end-of-a-round-not-open"])
def test_import_checks_the_reports_of_an_ignored_round_end(tmp_path, restarted_one_round_map, late):
    if late:
        games = tmp_path / "late"
        local_copy(games)
        records = practice_records()
        end = round_end(records, 1)
        records.remove(end)
        end["occurredAt"] = "2026-01-01T12:01:50Z"
        records.append(end)
    else:
        games, records, _, end = restarted_one_round_map
        result = game_end()
        result["occurredAt"] = "2026-01-01T12:03:11Z"
        segments = end["events"][0]["seriesState"]["games"][0]["segments"]
        result["events"][0].update(
            includesFullState=True, seriesState={"games": [{"id": "ascent", "segments": segments}]}
        )
        records = [*records, end, result]
    feed = games / "val/practice.json"
    feed.write_text(json.dumps(records))
    validate_replay(catalog(games).entries[PRACTICE_ID])

    end["events"][0]["seriesState"]["games"][0]["teams"] = [{"id": "blue", "players": [None]}]
    feed.write_text(json.dumps(records))
    with pytest.raises(PickError, match="could not be read|unreadable player"):
        validate_replay(catalog(games).entries[PRACTICE_ID])


def test_a_round_id_names_one_round_in_an_attempt(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    for record in records:
        target = record["events"][0].get("target") or {}
        if target.get("id") == "drill-2":
            target["id"] = "drill-1"
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    _, rounds = read_game(entry)
    assert (rounds[1].ended_at, rounds[2].ended_at) == ("2026-01-01T12:01:01Z", "2026-01-01T12:01:46Z")
    with pytest.raises(InvalidRounds, match="starts the same round more than once"):
        read_game(entry, check_rounds=True)


@pytest.mark.parametrize("reused_by", ["same-round", "next-round"])
def test_a_round_id_keeps_naming_its_round_after_the_start_is_undone(tmp_path, reused_by):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    start = next(record for record in records if record["events"][0]["type"] == "game-started-round")
    # Round 1 starts as drill-1, that start is undone, and round 1 starts again.
    undo, restart = copy.deepcopy(start), copy.deepcopy(start)
    undo["events"][0]["type"] = "game-!started-round"
    after_start = records.index(start) + 1
    records[after_start:after_start] = [undo, restart]
    if reused_by == "next-round":
        # The restarted round 1 has a new ID, and round 2 takes the ID of the start that was undone.
        restart["events"][0]["target"]["id"] = "drill-1b"
        round_end(records, 1)["events"][0]["target"]["id"] = "drill-1b"
        for record in records:
            target = record["events"][0].get("target") or {}
            if target.get("id") == "drill-2":
                target["id"] = "drill-1"
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    assert sorted(read_game(entry)[1]) == [1, 2]
    if reused_by == "same-round":
        validate_replay(entry)
    else:
        with pytest.raises(PickError, match="round ID names more than one round"):
            validate_replay(entry)


@pytest.mark.parametrize(
    "damage", ["maps-as-an-object", "null-map", "report-as-a-list", "map-without-id", "blank-map-id", "number-map-id"]
)
def test_import_rejects_a_report_that_cannot_be_read(tmp_path, damage):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # A player update inside round 2.
    update = game_update(delta={"name": "Kite"})
    update["occurredAt"] = "2026-01-01T12:01:40Z"
    event = update["events"][0]
    if damage == "maps-as-an-object":
        event["seriesStateDelta"]["games"] = {"ascent": event["seriesStateDelta"]["games"][0]}
    elif damage == "null-map":
        event["seriesStateDelta"]["games"].append(None)
    elif damage == "report-as-a-list":
        event["seriesState"] = ["ascent"]
    else:
        (changed,) = event["seriesStateDelta"]["games"]
        if damage == "map-without-id":
            del changed["id"]
        else:
            changed["id"] = " " if damage == "blank-map-id" else 7
    records.insert(records.index(round_end(records, 2)), update)
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    # Replay skips what it can't read; adding the game needs every report readable.
    assert sorted(read_game(entry)[1]) == [1, 2]
    with pytest.raises(PickError, match="report that can't be read"):
        validate_replay(entry)


@pytest.mark.parametrize(
    "faulty_teams",
    [[None], [{"id": None}], [{"id": "blue", "players": [None]}]],
    ids=["null-team", "team-without-id", "null-player"],
)
@pytest.mark.parametrize("reported_map", ["ascent", "bind"])
def test_import_checks_only_the_teams_a_report_gives_for_the_game_being_added(tmp_path, reported_map, faulty_teams):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # Invented practice feed: a report inside Ascent's round 2 gives faulty teams for Ascent, or for another map.
    update = game_update(delta={})
    update["occurredAt"] = "2026-01-01T12:01:40Z"
    maps = update["events"][0]["seriesStateDelta"]["games"]
    if reported_map == "ascent":
        maps[0]["teams"] += faulty_teams
    else:
        maps.append({"id": reported_map, "teams": faulty_teams})
    records.insert(records.index(round_end(records, 2)), update)
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries[PRACTICE_ID]

    if reported_map == "ascent":
        with pytest.raises(PickError):
            validate_replay(entry)
    else:
        validate_replay(entry)


def restarted_map_records(*, kite_returns):
    records = practice_records()
    if kite_returns:
        report = game_update()
        report["events"][0]["actor"] = {"id": "kite", "state": {"teamId": "red"}}
        records.append(report)

    restart = game_update(kind="series-started-game")
    restart["occurredAt"] = "2026-01-01T12:03:00Z"
    restart["events"][0]["target"] = {"id": "ascent"}
    records.append(restart)
    for second, record in enumerate(practice_records(), start=1):
        event = record["events"][0]
        if event["type"] not in {"game-started-round", "game-ended-round"} or round_number(event.get("target")) != 1:
            continue
        for team in event["seriesState"]["games"][0].get("teams", []):
            if team["id"] == "blue":
                if kite_returns:
                    for player in team["players"]:
                        if player["id"] == "kite":
                            player["character"] = {"name": "Omen"}
                else:
                    team["players"] = [player for player in team["players"] if player["id"] != "kite"]
        record["occurredAt"] = f"2026-01-01T12:03:{second:02}Z"
        records.append(record)
    end = game_end()
    end["occurredAt"] = "2026-01-01T12:04:00Z"
    return [*records, end]


def test_my_team_omits_players_only_seen_in_an_earlier_map_attempt(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(restarted_map_records(kite_returns=False)))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    replay = api.get(f"/games/{PRACTICE_ID}/rounds/2")
    assert replay.status_code == 404
    blue = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    assert blue["game_list"]["total_games"] == 1
    assert blue["games_with_players"] == 0
    assert blue["players"] is None
    red = api.get("/teams/overview", params={"team_id": "red"} | local).json()
    assert red["games_with_players"] == 1
    assert [player["id"] for player in red["players"]] == ["fern"]


def test_my_team_ignores_other_team_reports_from_an_earlier_map_attempt(tmp_path):
    records = restarted_map_records(kite_returns=True)
    totals = {"kills": 4, "deaths": 2}
    report = game_update(post=totals)
    report["occurredAt"] = "2026-01-01T12:04:01Z"

    player = blue_player(tmp_path, [*records, report])
    assert (player["id"], player["observed_games"], player["games_with_agent"]) == ("kite", 1, 1)
    assert player["agents"] == [{"agent": "Omen", "games": 1}]
    assert player["kd"] == {"ratio": 2.0, **totals, "games": 1, "missing": {}}


def test_my_team_keeps_the_invented_samples_first_map_attempt(tmp_path):
    records = practice_records()
    assert any(record["events"][0]["type"] == "series-started-game" for record in records)
    totals = {"kills": 4, "deaths": 2}
    player = blue_player(tmp_path, [*records, game_update(post=totals)])
    assert (player["id"], player["observed_games"], player["games_with_agent"]) == ("kite", 1, 1)
    assert player["agents"] == [{"agent": "Jett", "games": 1}]
    assert player["kd"] == {"ratio": 2.0, **totals, "games": 1, "missing": {}}


@pytest.mark.parametrize("has_final_score", [False, True], ids=["game-end", "round-ends"])
def test_kd_requires_the_current_map_attempt_to_finish(tmp_path, has_final_score):
    rounds = practice_records()
    before = [*rounds, game_update(post={"kills": 9, "deaths": 1})]
    if not has_final_score:
        before.append(game_end())

    totals = {"kills": 4, "deaths": 2}
    start = game_update(kind="series-started-game", post=None if has_final_score else totals)
    start["occurredAt"] = "2026-01-01T12:03:00Z"
    start["events"][0]["target"] = {"id": "ascent"}
    records = [*before, start]
    if has_final_score:
        report = game_update(post=totals)
        report["occurredAt"] = "2026-01-01T12:03:01Z"
        records.append(report)

    records.append(first_round_of_restarted_map())
    unfinished = not has_final_score
    player = blue_player(tmp_path / "open-attempt", records, unfinished=unfinished)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    if has_final_score:
        boundaries = [
            record["events"][0]
            for record in rounds
            if record["events"][0]["type"] in {"game-started-round", "game-ended-round"}
        ]
        second_attempt = [
            {"occurredAt": f"2026-01-01T12:03:{i:02}Z", "events": [event]}
            for i, event in enumerate(boundaries[1:], start=3)
        ]
        assert blue_player(tmp_path / "one-round-ended", [*records, second_attempt[0]])["kd"] is None
        records.extend(second_attempt)
    else:
        end = game_end()
        end["occurredAt"] = "2026-01-01T12:03:10Z"
        records.append(end)

    player = blue_player(tmp_path / "ended-attempt", records, unfinished=unfinished)
    assert player["kd"] == {"ratio": 2.0, **totals, "games": 1, "missing": {}}


def test_kd_cannot_use_totals_from_an_earlier_map_attempt(tmp_path):
    start = game_update(kind="series-started-game")
    start["occurredAt"] = "2026-01-01T12:03:00Z"
    start["events"][0]["target"] = {"id": "ascent"}
    end = game_end()
    end["occurredAt"] = "2026-01-01T12:03:10Z"
    records = [
        *practice_records(),
        game_update(post={"kills": 9, "deaths": 1}),
        game_end(),
        start,
        first_round_of_restarted_map(),
        end,
    ]

    player = blue_player(tmp_path, records, unfinished=True)
    assert player["kd"] is None
    assert player["missing"]["kd"]


@pytest.mark.parametrize("target", [{"id": 42}, {"id": None}, {}], ids=["number-id", "null-id", "missing-id"])
def test_kd_needs_a_game_end_that_names_the_map_when_the_final_score_is_missing(tmp_path, target):
    end = game_end()
    end["events"][0]["target"] = target
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), end]
    player = blue_player(tmp_path, records, unfinished=True)

    assert player["observed_games"] == 1
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_applies_a_game_end_reversal_without_a_map_id(tmp_path):
    totals = {"kills": 3, "deaths": 1}
    records = [*practice_records(), game_update(post=totals), game_end()]
    expected = {"ratio": 3.0, **totals, "games": 1, "missing": {}}
    assert blue_player(tmp_path / "before-reversal", records, unfinished=True)["kd"] == expected

    reversal = game_end("series-!ended-game")
    del reversal["events"][0]["target"]["id"]
    records.append(reversal)
    player = blue_player(tmp_path, records, unfinished=True)
    assert (player["name"], player["observed_games"]) == ("Kite", 1)
    assert player["kd"] is None


def test_players_are_read_again_only_when_a_game_file_changes(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    reads = []

    def read_entry(entry):
        reads.append(entry.game.id)
        return read_game(entry)

    # A new catalog on every call stands in for a Library that rebuilds its added games on each refresh.
    app = FastAPI()
    app.include_router(teams_router(lambda refresh=False: catalog(games), read_entry, nullcontext()))
    api = TestClient(app)
    assert api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).status_code == 200
    first = list(reads)
    assert PRACTICE_ID in first
    assert api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).status_code == 200
    assert reads == first

    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    (games / "val/practice.json").write_text(json.dumps(records))
    (player,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
    assert reads == [*first, PRACTICE_ID]
    assert (player["kd"]["kills"], player["kd"]["deaths"]) == (3, 1)


def test_a_feed_changed_in_place_is_read_again_even_when_it_keeps_its_old_time(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    records = practice_records()
    feed.write_text(json.dumps([*records, game_update(post={"kills": 3, "deaths": 1})]))
    api = signed_in_client(games, tmp_path / "work")

    def kills():
        (player,) = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()["players"]
        return player["kd"]["kills"]

    assert kills() == 3
    before = feed.stat()
    feed.write_text(json.dumps([*records, game_update(post={"kills": 8, "deaths": 1})]))
    os.utime(feed, ns=(before.st_atime_ns, before.st_mtime_ns))
    while (after := feed.stat()).st_ctime_ns == before.st_ctime_ns:
        # A coarse file clock can give both versions the same change time, so set the times until it has moved on.
        os.utime(feed, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert (after.st_size, after.st_mtime_ns, after.st_ino) == (before.st_size, before.st_mtime_ns, before.st_ino)
    assert kills() == 8


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="Requires POSIX file permission checks")
def test_a_feed_the_service_can_no_longer_open_leaves_out_its_players(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    api = signed_in_client(games, tmp_path / "work")

    def games_with_players():
        overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
        assert overview["game_list"]["total_games"] == 1
        return overview["games_with_players"]

    assert games_with_players() == 1
    feed.chmod(0)
    assert games_with_players() == 0
    feed.chmod(0o600)
    assert games_with_players() == 1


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
    assert (overview["game_list"]["total_games"], overview["games_with_players"]) == (1, 0)


@pytest.fixture
def player_cache_api():
    listing = Catalog({}, [])
    reads = []

    def read_entry(entry):
        reads.append(entry.game.id)
        return GameReplay(GameDetail(game=entry.game, rounds=None), {}, {}, {})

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


@pytest.mark.parametrize("blank", ["", "  "], ids=["empty", "spaces"])
def test_a_blank_score_is_unknown_and_keeps_the_game(tmp_path, blank):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    assert index.read_text().count("Cloud9,1,") == 1
    index.write_text(index.read_text().replace("Cloud9,1,", f"Cloud9,{blank},"))
    api = signed_in_client(games, tmp_path / "work")

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    (match,) = overview["game_list"]["games"]
    assert (match["game"]["teams"][0]["rounds_won"], match["outcome"]) == (None, None)
    assert (overview["record"]["scored_games"], overview["record"]["wins"]) == (0, None)


def test_kd_refreshes_when_an_original_game_feed_changes(tmp_path):
    # Invented practice feed with two versions of the final player totals.
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    records = practice_records()
    feed.write_text(json.dumps([*records, game_update(post={"kills": 3, "deaths": 1})]))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}

    (player,) = api.get("/teams/overview", params={"team_id": "blue"} | local).json()["players"]
    assert (player["kd"]["kills"], player["kd"]["deaths"]) == (3, 1)

    feed.write_text(json.dumps([*records, game_update(post={"kills": 12, "deaths": 2})]))
    assert api.get("/teams", params=local).status_code == 200
    (player,) = api.get("/teams/overview", params={"team_id": "blue"} | local).json()["players"]
    assert (player["kd"]["kills"], player["kd"]["deaths"]) == (12, 2)


@pytest.mark.parametrize("field", ["seriesState", "seriesStateDelta"])
@pytest.mark.parametrize(
    "damage", ["null-team", "null-player", "missing-team-id", "null-team-id", "blank-team-id", "whitespace-team-id"]
)
def test_replay_skips_unattributed_observations_but_import_rejects_them(tmp_path, field, damage):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    frame = next(record for record in records if record["events"][0]["type"] == "round-ended-freezetime")
    event = frame["events"][0]
    teams = event["seriesState"]["games"][0]["teams"]
    if field == "seriesStateDelta":
        event[field] = player_report({})
        teams = event[field]["games"][0]["teams"]
    if damage == "null-team":
        teams.append(None)
    elif damage == "null-player":
        teams[0]["players"].append(None)
    else:
        team = {"side": "attacker", "money": 500, "players": [{"id": "invented-unattributed"}]}
        if damage in {"null-team-id", "blank-team-id", "whitespace-team-id"}:
            team["id"] = {"null-team-id": None, "blank-team-id": "", "whitespace-team-id": "  "}[damage]
        teams.append(team)
    records.append(game_update(post={"kills": 4, "deaths": 2}))
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    assert api.get(f"/games/{PRACTICE_ID}").status_code == 200
    timeline = api.get(f"/games/{PRACTICE_ID}/rounds/1")
    assert timeline.status_code == 200
    assert {player["player_id"] for player in timeline.json()["players"]} == {"kite", "fern"}
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert player["id"] == "kite"
    assert player["kd"]["ratio"] == 2.0

    entry = catalog(games).entries[PRACTICE_ID]
    detail, rounds = read_game(entry)
    assert len(detail.rounds) == 2
    assert set(rounds[1].sides) == {"blue", "red"}
    assert set(rounds[1].economy) == {"blue", "red"}
    with pytest.raises(InvalidRounds, match="team|player"):
        read_game(entry, check_rounds=True)


def test_import_rejects_a_null_player_reported_after_the_last_round(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    update = game_update(delta={})
    update["events"][0]["seriesStateDelta"]["games"][0]["teams"][0]["players"].append(None)
    records = [*practice_records(), game_update(post={"kills": 4, "deaths": 2}), update]
    (games / "val/practice.json").write_text(json.dumps(records))

    entry = catalog(games).entries[PRACTICE_ID]
    assert read_game(entry).player_totals["kite"].kills == 4
    with pytest.raises(InvalidRounds, match="unreadable player"):
        read_game(entry, check_rounds=True)


@pytest.mark.parametrize("damage", ["team-id", "player-id"])
def test_replay_still_rejects_non_text_team_and_player_ids(tmp_path, damage):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    event = next(record["events"][0] for record in records if record["events"][0]["type"] == "game-started-round")
    team = event["seriesState"]["games"][0]["teams"][0]
    if damage == "team-id":
        team["id"] = []
    else:
        team.pop("id")
        team["players"][0]["id"] = []
    (games / "val/practice.json").write_text(json.dumps(records))
    with pytest.raises((KeyError, TypeError, ValueError)):
        read_game(catalog(games).entries[PRACTICE_ID])


@pytest.mark.parametrize("supplement", ["missing", "unreadable"])
def test_team_overview_includes_players_whatever_happened_to_the_supplement(tmp_path, supplement):
    # Invented practice feed whose index still points to a deleted or unreadable supplement.
    games = tmp_path / "games"
    local_copy(games)
    if supplement == "missing":
        (games / "val/casts.json").unlink()
    else:
        (games / "val/casts.json").write_text("not a list of casts")
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert overview["games_with_players"] == 1
    (player,) = overview["players"]
    assert player["name"] == "Kite"
    assert (player["kd"]["kills"], player["kd"]["deaths"]) == (3, 1)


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
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")
    locked.chmod(0)
    try:
        overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    finally:
        locked.chmod(0o700)
    assert overview["games_with_players"] == 1
    (player,) = overview["players"]
    assert (player["kd"]["kills"], player["kd"]["deaths"]) == (3, 1)


@pytest.mark.parametrize(
    ("kind", "value"),
    [("game-ended-round", "2026-01-01T12:00:04Z"), ("round-ended-freezetime", "2026-01-01T12:00:10")],
    ids=["round-end-before-start", "barrier-drop-without-time-zone"],
)
def test_a_game_whose_rounds_replay_refuses_has_no_players(tmp_path, kind, value):
    # Invented practice feed with full totals, whose first round has times Replay can't put in order.
    games = tmp_path / "games"
    local_copy(games)
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    next(record for record in records if record["events"][0]["type"] == kind)["occurredAt"] = value
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    assert api.get(f"/games/{PRACTICE_ID}/rounds/1").status_code == 503
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    assert overview["game_list"]["total_games"] == 1
    assert (overview["players"], overview["games_with_players"]) == (None, 0)


def test_a_player_without_an_id_after_the_last_round_only_makes_kd_unknown(tmp_path):
    # Invented practice feed with known totals and a name-only player in its game-end snapshot.
    games = tmp_path / "games"
    local_copy(games)
    end = game_end()
    snapshot = player_report({"kills": 3, "deaths": 1})
    snapshot["games"][0]["teams"][0]["players"].append({"name": "Practice Reserve"})
    end["events"][0].update(includesFullState=True, seriesState=snapshot)
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), end]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    assert api.get(f"/games/{PRACTICE_ID}/rounds/1").status_code == 200

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    (player,) = overview["players"]
    assert player["main_agent"] == "Jett"
    assert player["kd"] is None
    assert player["missing"]["kd"]


@pytest.mark.parametrize(
    ("kind", "role"),
    [
        ("player-updated-player", "actor"),
        ("series-ended-game", "target"),
        ("game-ended-round", "target"),
    ],
    ids=["update-actor", "map-end-target", "round-end-target"],
)
def test_a_non_object_event_entity_after_the_last_round_only_makes_kd_unknown(tmp_path, kind, role):
    games = tmp_path / "games"
    local_copy(games)
    update = game_update(kind=kind)
    update["events"][0][role] = [{"id": "kite"}]
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), update]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    assert api.get(f"/games/{PRACTICE_ID}/rounds/1").status_code == 200

    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert (player["id"], player["observed_games"]) == ("kite", 1)
    assert player["kd"] is None
    assert player["missing"]["kd"]


@pytest.mark.parametrize("role", ["actor", "target"])
def test_a_null_event_entity_after_the_last_round_keeps_kd(tmp_path, role):
    update = game_update()
    update["events"][0][role] = None
    totals = {"kills": 3, "deaths": 1}
    records = [*practice_records(), game_update(post=totals), update]
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 3.0, **totals, "games": 1, "missing": {}}


ABSENT = object()


def replayed_entity_steps(case, value):
    """Replay invented events with value as an actor or target, its state or change, or its ID. ABSENT leaves it out."""

    def put(record, key):
        return {k: v for k, v in record.items() if k != key} | ({} if value is ABSENT else {key: value})

    kite = {"type": "player", "id": "kite", "state": {"teamId": "blue"}}
    ability = {"type": "ability", "id": "C"}
    cast = {
        "id": "invented-cast",
        "type": "player-used-ability",
        "actor": kite,
        "target": {**ability, "state": {"charges": 1}},
    }
    undo = {"type": "player-!used-ability", "actor": kite, "target": ability}
    update = {"type": "player-updated-player"}

    def charges(count):
        return [{"id": "blue", "players": [{"id": "kite", "abilities": [{"id": "C", "charges": count}]}]}]

    before = [(update, charges(2), []), (cast, [], [])]
    steps = {
        "cast-caster-state": [(update, charges(2), []), ({**cast, "actor": put(kite, "state")}, [], [])],
        "undo-caster": [*before, (put(undo, "actor"), [], [])],
        "undo-ability": [*before, (put(undo, "target"), [], [])],
        "undo-caster-id": [*before, ({**undo, "actor": put(kite, "id")}, [], [])],
        "undo-ability-id": [*before, ({**undo, "target": put(ability, "id")}, [], [])],
        "update-player-change": [
            (update, charges(2), []),
            ({**update, "actor": put(kite, "stateDelta")}, [], charges(-1)),
        ],
        "spike-player-id": [({"type": "player-completed-plantBomb", "actor": put({"type": "player"}, "id")}, [], [])],
    }[case]
    record = RoundData(1, started_at="2030-01-01T12:00:00Z")
    for second, (event, teams, delta_teams) in enumerate(steps):
        record.observe_event(event, f"2030-01-01T12:00:0{second}Z", teams, delta_teams, {})
    return record.timeline("invented-test")


@pytest.mark.parametrize(
    "case,value",
    [
        pytest.param(case, value, id=f"{case}-{name}")
        for cases, values in (
            (
                ["cast-caster-state", "undo-caster", "undo-ability", "update-player-change"],
                {"text": "text", "number": 7, "list": ["kite"]},
            ),
            (
                ["undo-caster-id", "undo-ability-id", "spike-player-id"],
                {"list": ["C"], "object": {"id": "C"}, "number": 7},
            ),
        )
        for case in cases
        for name, value in values.items()
    ],
)
def test_an_actor_or_target_that_cannot_be_read_counts_as_missing_in_replay(case, value):
    # An actor, target, state or change that isn't an object, or an ID that isn't text, is the same as none.
    assert replayed_entity_steps(case, value) == replayed_entity_steps(case, ABSENT)


@pytest.mark.parametrize(
    "actor", [{"id": []}, {"id": {"id": "ascent"}}, ["ascent"], "ascent"], ids=["list-id", "object-id", "list", "text"]
)
def test_a_round_end_with_an_unreadable_actor_ends_the_round_and_keeps_the_review(tmp_path, actor):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    # Round 2's own end, while the round is open.
    round_end(records, 2)["events"][0]["actor"] = actor
    records.append(game_update(post={"kills": 3, "deaths": 1}))
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    assert api.get(f"/games/{PRACTICE_ID}/rounds/2").status_code == 200
    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    assert rounds[2].ended_at is not None

    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    # The end's unreadable actor leaves K/D unknown until the later full report gives both totals.
    assert player["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}


@pytest.mark.parametrize("actor", [[{"id": "ascent"}], {"id": []}], ids=["non-object", "non-text-id"])
def test_a_round_end_reversal_with_an_unreadable_actor_keeps_the_review(tmp_path, actor):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    target = records[-1]["events"][0]["target"]
    records.append(game_update(post={"kills": 3, "deaths": 1}))
    undo = game_update(kind="game-!ended-round")
    undo["events"][0].update(actor=actor, target=target)
    records.append(undo)
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    assert api.get(f"/games/{PRACTICE_ID}/rounds/2").status_code == 200

    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert (player["id"], player["observed_games"], player["kd"]) == ("kite", 1, None)


@pytest.mark.parametrize(
    ("target", "keeps_kd"),
    [
        pytest.param({"id": None}, True, id="null-id"),
        pytest.param({"id": []}, False, id="non-text-id"),
        pytest.param({"id": "drill-2", "state": [1]}, False, id="non-object-state"),
        pytest.param({"id": "drill-2", "state": {"sequenceNumber": "2"}}, True, id="text-number"),
        pytest.param({"id": "drill-2", "state": {"sequenceNumber": True}}, True, id="boolean-number"),
        pytest.param({"id": "drill-2", "state": {"sequenceNumber": -1}}, True, id="negative-number"),
        pytest.param({"id": "drill-0"}, True, id="zero-suffix"),
        pytest.param({"id": "drill-²"}, True, id="non-decimal-suffix"),
    ],
)
def test_late_round_end_with_an_unreadable_number_keeps_the_review(tmp_path, target, keeps_kd):
    games = tmp_path / "games"
    local_copy(games)
    end = game_update(kind="game-ended-round")
    end["events"][0].update(actor={"id": "ascent"}, target=target)
    totals = {"kills": 3, "deaths": 1}
    records = [*practice_records(), game_update(post=totals), end]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    expected = {"ratio": 3.0, **totals, "games": 1, "missing": {}} if keeps_kd else None
    assert player["kd"] == expected
    assert round_number(target) is None
    with pytest.raises(InvalidRounds, match="A round is missing a valid round number"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


def test_a_null_round_id_with_a_sequence_number_can_end_the_round(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    last = records[-1]
    last["events"][0]["target"]["id"] = None
    (games / "val/practice.json").write_text(json.dumps(records))

    entry = catalog(games).entries[PRACTICE_ID]
    for check_rounds in (False, True):
        _, rounds = read_game(entry, check_rounds=check_rounds)
        assert rounds[2].ended_at == last["occurredAt"]


@pytest.mark.parametrize(
    "target",
    [{"id": None}, {"id": [], "state": {"sequenceNumber": 2}}],
    ids=["null-round-id", "non-text-id-with-sequence"],
)
@pytest.mark.parametrize("kind", ["game-ended-round", "game-!ended-round", "game-started-round"])
def test_an_unnumbered_round_event_does_not_interrupt_the_round_in_progress(tmp_path, kind, target):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    kill = next(i for i, record in enumerate(records) if record["occurredAt"] == "2026-01-01T12:01:45Z")
    boundary = game_update(kind=kind)
    boundary["occurredAt"] = "2026-01-01T12:01:44Z"
    boundary["events"][0].update(actor={"id": "ascent"}, target=target)
    records.insert(kill, boundary)
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert review.json()["rounds"][1]["ended_at"] == records[-1]["occurredAt"]
    timeline = api.get(f"/games/{PRACTICE_ID}/rounds/2")
    assert timeline.status_code == 200
    assert any(event.get("victim_id") == "kite" for event in timeline.json()["events"])

    with pytest.raises(InvalidRounds, match="A round is missing a valid round number"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


@pytest.mark.parametrize("damage", ["non-text-id", "non-object"])
@pytest.mark.parametrize("kind", ["game-started-round", "game-!ended-round"])
def test_import_rejects_an_unreadable_actor_when_an_event_opens_a_round(tmp_path, kind, damage):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    actor = {"id": []} if damage == "non-text-id" else ["ascent"]
    if kind == "game-started-round":
        start = next(record["events"][0] for record in records if record["events"][0]["type"] == kind)
        start["actor"] = {**start["actor"], **actor} if isinstance(actor, dict) else actor
    else:
        end = records[-1]
        undo = game_update(kind=kind)
        undo["events"][0].update(actor=actor, target=end["events"][0]["target"])
        records.extend([undo, {**end, "occurredAt": "2026-01-01T12:01:48Z"}])
    (games / "val/practice.json").write_text(json.dumps(records))

    entry = catalog(games).entries[PRACTICE_ID]
    assert sorted(read_game(entry)[1]) == [1, 2]
    with pytest.raises(InvalidRounds, match="round event"):
        read_game(entry, check_rounds=True)


def test_import_rejects_an_unreadable_actor_on_a_start_while_the_previous_round_is_open(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    first_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
    records.pop(first_end)
    second_start = records[first_end]["events"][0]
    assert second_start["type"] == "game-started-round"
    second_start["actor"]["id"] = 42
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    first, second = review.json()["rounds"]
    assert first["ended_at"] is None and first["winner_team_id"]
    assert second["number"] == 2 and second["ended_at"]
    assert api.get(f"/games/{PRACTICE_ID}/rounds/2").status_code == 200

    check = api.post("/library/check", json={"path": str(games)})
    assert check.status_code == 200
    assert check.json()["readable"] is False
    assert check.json()["message"] == "A round event has an unreadable actor or target."


@pytest.mark.parametrize(
    "damage",
    [
        "null-segment",
        "text-segment",
        "results-not-a-list",
        "null-number",
        "null-team",
        "text-team",
        "teams-not-a-list",
        "non-text-team-id",
        "missing-team-id",
        "blank-team-id",
    ],
)
def test_unreadable_round_summary_entries_keep_the_review_but_fail_import(tmp_path, damage):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    segments = records[-1]["events"][0]["seriesState"]["games"][0]["segments"]
    if damage == "null-segment":
        segments.append(None)
    elif damage == "text-segment":
        segments.append("round")
    elif damage == "results-not-a-list":
        segments = 5
    elif damage == "text-team":
        segments[-1]["teams"].append("red")
    elif damage == "teams-not-a-list":
        segments[-1]["teams"] = 5
    elif damage == "null-number":
        segments.append({"type": "round", "sequenceNumber": None})
    else:
        team = {"side": "attacker"}
        if damage == "non-text-team-id":
            team["id"] = []
        elif damage == "blank-team-id":
            team["id"] = " "
        segments[-1]["teams"].append(None if damage == "null-team" else team)

    report = game_update(post={"kills": 3, "deaths": 1})
    report["events"][0]["seriesState"]["games"][0]["segments"] = segments
    records.append(report)
    del records[-2]["events"][0]["seriesState"]["games"][0]["segments"]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert [round_["number"] for round_ in review.json()["rounds"]] == [1, 2]
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert player["kd"]["kills"] == 3

    with pytest.raises(InvalidRounds, match="round"):
        read_game(catalog(games).entries[PRACTICE_ID], check_rounds=True)


def test_a_full_report_with_null_results_keeps_the_earlier_ones(tmp_path):
    update = game_update(post={"kills": 3, "deaths": 1})
    update["occurredAt"] = "2026-01-01T12:01:50Z"
    update["events"][0]["seriesState"]["games"][0]["segments"] = None
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps([*practice_records(), update]))

    detail, _ = read_game(catalog(games).entries[PRACTICE_ID])
    assert [round_.winner_team_id for round_ in detail.rounds] == ["blue", "red"]
    validate_replay(catalog(games).entries[PRACTICE_ID])


def test_round_values_of_the_wrong_type_read_as_not_recorded(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    buy = next(
        record
        for record in records
        if record["events"][0]["type"] == "round-ended-freezetime" and record["occurredAt"] == "2026-01-01T12:01:35Z"
    )
    for team in buy["events"][0]["seriesState"]["games"][0]["teams"]:
        team.update(side=5, money="lots", loadoutValue=1.5)
    # Round 2's result gives its sides and win type as other values, and its won flag as text.
    second = round_end(records, 2)["events"][0]["seriesState"]["games"][0]["segments"][1]
    for team in second["teams"]:
        team.update(side=["attacker"], winType=7, won="true" if team["id"] == "red" else "false")
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    second_round = review.json()["rounds"][1]
    assert (second_round["winner_team_id"], second_round["end_reason"]) == (None, None)
    # The sides come from the round's start, which gives them as text.
    assert [(team["side"], team["credits"], team["loadout_value"]) for team in second_round["teams"]] == [
        ("defender", None, None),
        ("attacker", None, None),
    ]


@pytest.mark.parametrize(
    ("field", "wrong"),
    [
        pytest.param(("actor",), "", id="actor"),
        pytest.param(("target",), [], id="target"),
        pytest.param(("seriesState",), "", id="report"),
        pytest.param(("seriesState", "games"), {}, id="report-games"),
        pytest.param(("seriesState", "games", 0), "", id="report-game"),
        pytest.param(("seriesState", "games", 0, "teams"), {}, id="report-teams"),
        pytest.param(("seriesState", "games", 0, "teams", 0), [], id="report-team"),
        pytest.param(("seriesState", "games", 0, "teams", 0, "players"), {}, id="report-players"),
        pytest.param(("seriesState", "games", 0, "teams", 0, "players", 0), "", id="report-player"),
        pytest.param(("seriesStateDelta",), [], id="change"),
        pytest.param(("seriesStateDelta", "games"), "", id="change-games"),
        pytest.param(("seriesStateDelta", "games", 0), [], id="change-game"),
        pytest.param(("seriesStateDelta", "games", 0, "teams"), "", id="change-teams"),
        pytest.param(("seriesStateDelta", "games", 0, "teams", 0), "", id="change-team"),
        pytest.param(("seriesStateDelta", "games", 0, "teams", 0, "players"), "", id="change-players"),
        pytest.param(("seriesStateDelta", "games", 0, "teams", 0, "players", 0), [], id="change-player"),
    ],
)
def test_kd_rejects_wrong_event_shapes_but_accepts_null(tmp_path, field, wrong):
    totals = {"kills": 3, "deaths": 1}
    records = [*practice_records(), game_update(post=totals)]

    for value, label in ((wrong, "wrong"), (None, "null")):
        end = game_end()
        event = end["events"][0]
        event["includesFullState"] = True
        for report_field in ("seriesState", "seriesStateDelta"):
            event[report_field] = player_report({})
        parent = event
        for key in field[:-1]:
            parent = parent[key]
        parent[field[-1]] = value

        player = blue_player(tmp_path / label, [*records, end])
        expected = {"ratio": 3.0, **totals, "games": 1, "missing": {}} if value is None else None
        assert player["kd"] == expected


@pytest.mark.parametrize("player_id", [None, 12], ids=["null", "number"])
def test_kd_requires_a_text_id_for_a_reported_player(tmp_path, player_id):
    end = game_end()
    snapshot = player_report({})
    snapshot["games"][0]["teams"][0]["players"][0]["id"] = player_id
    end["events"][0].update(includesFullState=True, seriesState=snapshot)
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), end]
    assert blue_player(tmp_path, records)["kd"] is None


def test_a_blank_player_id_after_the_last_round_makes_kd_unknown(tmp_path):
    # Invented practice feed whose game-end snapshot reports Kite's totals under a blank ID.
    end = game_end()
    snapshot = player_report({"kills": 3, "deaths": 1})
    snapshot["games"][0]["teams"][0]["players"][0]["id"] = ""
    end["events"][0].update(includesFullState=True, seriesState=snapshot)
    player = blue_player(tmp_path, [*practice_records(), game_update(post={"kills": 0, "deaths": 1}), end])
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_a_kill_count_that_cannot_be_read_after_the_last_round_makes_kd_unknown(tmp_path):
    # Invented practice feeds whose game-end report gives Kite's kills as text, once as a total and once as a change.
    for key, fields in (("seriesState", {"kills": "5", "deaths": 1}), ("seriesStateDelta", {"kills": "1"})):
        end = game_end()
        end["events"][0].update({"includesFullState": key == "seriesState", key: player_report(fields)})
        records = [*practice_records(), game_update(post={"kills": 0, "deaths": 1}), end]
        player = blue_player(tmp_path / key, records)
        assert player["kd"] is None, key
        assert player["missing"]["kd"], key


def test_a_blank_player_id_in_an_open_last_round_adds_no_player(tmp_path):
    # Invented practice feed with no end for its last round, so the game-end snapshot is read inside that round,
    # and the snapshot reports Kite under a blank ID.
    records = [
        record
        for record in practice_records()
        if not any(
            event["type"] == "game-ended-round" and (event.get("target") or {}).get("id") == "drill-2"
            for event in record["events"]
        )
    ]
    end = game_end()
    snapshot = player_report({"name": "Kite", "kills": 3, "deaths": 1})
    snapshot["games"][0]["teams"][0]["players"][0]["id"] = ""
    end["events"][0].update(includesFullState=True, seriesState=snapshot)
    player = blue_player(tmp_path, [*records, end])
    assert player["id"] == "kite"
    assert player["kd"] is None


def test_kd_omits_a_feed_that_ends_short_of_the_indexed_final_score(tmp_path):
    records = practice_records()
    first_round_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
    records = [*records[: first_round_end + 1], game_update(post={"kills": 1, "deaths": 1})]
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]
    assert player["main_agent"] == "Jett"


def test_kd_requires_the_final_round_to_remain_ended(tmp_path):
    # The invented two-round drill keeps the last winner snapshot when the end is reversed.
    records = practice_records()
    last_round = records[-1]["events"][0]
    target = last_round["target"]
    actor = last_round["actor"]
    records.extend(
        [
            game_update(post={"kills": 3, "deaths": 1}),
            {
                "occurredAt": "2026-01-01T12:01:48Z",
                "events": [{"type": "game-!ended-round", "actor": actor, "target": target}],
            },
        ]
    )

    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]

    records.append(
        {
            "occurredAt": "2026-01-01T12:01:49Z",
            "events": [{"type": "game-ended-round", "actor": actor, "target": target}],
        }
    )
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}


def test_kd_requires_a_restarted_round_to_end_again(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    previous_end = records[-1]["events"][0]
    target, actor = previous_end["target"], previous_end["actor"]
    restart = {
        "occurredAt": "2026-01-01T12:01:47Z",
        "events": [{"type": "game-started-round", "actor": actor, "target": target}],
    }
    totals = {"kills": 4, "deaths": 2}
    report = game_update(post=totals)
    report["occurredAt"] = "2026-01-01T12:01:48Z"
    records.extend([restart, report])
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    review = api.get(f"/games/{PRACTICE_ID}")
    assert review.status_code == 200
    assert review.json()["rounds"][1]["ended_at"] is None
    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    (kite,) = overview["players"]
    assert kite["kd"] is None
    assert kite["missing"]["kd"] == "No game has complete kill and death totals for this player."

    records.append({"occurredAt": "2026-01-01T12:01:49Z", "events": [previous_end]})
    assert blue_player(tmp_path / "ended-again", records)["kd"] == {
        "ratio": 2.0,
        **totals,
        "games": 1,
        "missing": {},
    }


@pytest.mark.parametrize(
    ("in_round", "with_undo", "expected"),
    [
        pytest.param(
            None, None, {"ratio": 0.0, "kills": 0, "deaths": 1, "games": 1, "missing": {}}, id="nothing-reported"
        ),
        pytest.param({"kills": 2, "deaths": 1}, None, None, id="totals-reported"),
        pytest.param(
            {"kills": 2, "deaths": 1},
            {"kills": 0, "deaths": 1},
            {"ratio": 0.0, "kills": 0, "deaths": 1, "games": 1, "missing": {}},
            id="the-undo-reports-totals",
        ),
    ],
)
def test_undoing_a_round_start_takes_back_the_totals_reported_in_that_round(tmp_path, in_round, with_undo, expected):
    records = practice_records()
    after_second = game_update(post={"kills": 0, "deaths": 1})
    third = copy.deepcopy(next(record for record in records if record["events"][0]["target"].get("id") == "drill-2"))
    third["occurredAt"] = "2026-01-01T12:01:50Z"
    third["events"][0]["target"].update(id="drill-3", state={"sequenceNumber": 3})
    records.extend([after_second, third])
    if in_round is not None:
        report = game_update(post=in_round)
        report["occurredAt"] = "2026-01-01T12:01:55Z"
        records.append(report)
    undo = game_update(post=with_undo, kind="game-!started-round")
    undo["occurredAt"] = "2026-01-01T12:01:58Z"
    undo["events"][0].update(actor=third["events"][0]["actor"], target=third["events"][0]["target"])
    records.extend([undo, game_end()])

    player = blue_player(tmp_path, records)
    assert player["kd"] == expected
    if expected is None:
        assert player["missing"]["kd"] == "No game has complete kill and death totals for this player."


@pytest.mark.parametrize(
    ("in_round", "with_restart", "expected"),
    [
        pytest.param(
            None, None, {"ratio": 0.0, "kills": 0, "deaths": 1, "games": 1, "missing": {}}, id="nothing-reported"
        ),
        pytest.param({"kills": 2, "deaths": 1}, None, None, id="totals-reported"),
        pytest.param(
            {"kills": 2, "deaths": 1},
            {"kills": 0, "deaths": 1},
            {"ratio": 0.0, "kills": 0, "deaths": 1, "games": 1, "missing": {}},
            id="the-restart-reports-totals",
        ),
    ],
)
def test_starting_a_round_again_takes_back_the_totals_reported_in_its_first_play(
    tmp_path, in_round, with_restart, expected
):
    records = practice_records()
    after_second = game_update(post={"kills": 0, "deaths": 1})
    third = copy.deepcopy(next(record for record in records if record["events"][0]["target"].get("id") == "drill-2"))
    third["occurredAt"] = "2026-01-01T12:01:50Z"
    third["events"][0]["target"].update(id="drill-3", state={"sequenceNumber": 3})
    records.extend([after_second, third])
    if in_round is not None:
        report = game_update(post=in_round)
        report["occurredAt"] = "2026-01-01T12:01:55Z"
        records.append(report)
    restart = game_update(post=with_restart, kind="game-started-round")
    restart["occurredAt"] = "2026-01-01T12:01:58Z"
    restart["events"][0].update(actor=third["events"][0]["actor"], target=third["events"][0]["target"])
    records.extend([restart, game_end()])

    player = blue_player(tmp_path, records)
    assert player["kd"] == expected
    if expected is None:
        assert player["missing"]["kd"] == "No game has complete kill and death totals for this player."


@pytest.mark.parametrize(
    "extra", ["end-without-start", "undone-start", "buy-phase-end", "untyped-buy-phase-end", "repeated-last-end"]
)
def test_kd_without_a_game_end_needs_the_feed_to_show_no_round_after_the_final_score(tmp_path, extra):
    records = practice_records()
    second_end = round_end(records, 2)
    later = copy.deepcopy(second_end)
    later["occurredAt"] = "2026-01-01T12:01:50Z"
    if extra in {"buy-phase-end", "untyped-buy-phase-end"}:
        # The feed ends a round 3 buy phase, naming round 3 as the event's actor, with no start for it. The actor may
        # give no type, and only its ID may give its round number, since the event's type names a round as its actor.
        buy = copy.deepcopy(
            next(
                record
                for record in records
                if record["events"][0]["type"] == "round-ended-freezetime"
                and record["events"][0]["actor"]["id"] == "drill-2"
            )
        )
        buy["occurredAt"] = "2026-01-01T12:01:50Z"
        buy["events"][0]["actor"].update(id="drill-3", state={"sequenceNumber": 3})
        if extra == "untyped-buy-phase-end":
            del buy["events"][0]["actor"]["type"], buy["events"][0]["actor"]["state"]
        records.append(buy)
    elif extra == "end-without-start":
        # The index says 1-1, and the feed then ends a round 3 that never started.
        later["events"][0]["target"].update(id="drill-3", state={"sequenceNumber": 3})
        records.append(later)
    elif extra == "undone-start":
        third = copy.deepcopy(
            next(record for record in records if record["events"][0]["target"].get("id") == "drill-2")
        )
        third["occurredAt"] = "2026-01-01T12:01:50Z"
        third["events"][0]["target"].update(id="drill-3", state={"sequenceNumber": 3})
        undo = game_update(kind="game-!started-round")
        undo["occurredAt"] = "2026-01-01T12:01:52Z"
        undo["events"][0].update(actor=third["events"][0]["actor"], target=third["events"][0]["target"])
        records.extend([third, undo])
    else:
        # A repeated end for the last scored round shows nothing after the final score.
        records.append(later)
    report = game_update(post={"kills": 3, "deaths": 1})
    report["occurredAt"] = "2026-01-01T12:01:55Z"
    records.append(report)

    player = blue_player(tmp_path, records)
    if extra == "repeated-last-end":
        assert player["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}
    else:
        assert player["kd"] is None
        assert player["missing"]["kd"] == "No game has complete kill and death totals for this player."


def test_kd_requires_every_round_to_remain_ended_without_a_game_end(tmp_path):
    records = practice_records()
    totals = {"kills": 3, "deaths": 1}
    records.append(game_update(post=totals))
    expected = {"ratio": 3.0, **totals, "games": 1, "missing": {}}
    assert blue_player(tmp_path / "before-reversal", records)["kd"] == expected

    # Round 1's end can't be undone once round 2 has started, so round 1 still counts as ended.
    records.append(end_reversal(records, 1))
    assert blue_player(tmp_path / "late-reversal", records)["kd"] == expected

    # Undoing the last round's end reopens it.
    records.append(end_reversal(records, 2))
    player = blue_player(tmp_path, records)
    assert player["kd"] is None
    assert player["missing"]["kd"]


def test_kd_routes_a_round_end_reversal_by_its_change_then_by_the_map_in_progress(tmp_path):
    records = practice_records()
    target = records[-1]["events"][0]["target"]
    totals = {"kills": 3, "deaths": 1}
    records.append(game_update(post=totals))
    expected = {"ratio": 3.0, **totals, "games": 1, "missing": {}}
    assert blue_player(tmp_path / "before-reversal", records)["kd"] == expected

    # The reversal names Bind in its changes, so Ascent still has its round end.
    records.append(
        {
            "occurredAt": "2026-01-01T12:01:48Z",
            "events": [
                {
                    "type": "game-!ended-round",
                    "actor": {"type": "game"},
                    "target": target,
                    "seriesStateDelta": {"games": [{"id": "bind"}]},
                }
            ],
        }
    )
    assert blue_player(tmp_path / "named-map", records)["kd"] == expected

    # With no named map, the reversal goes to Ascent, the map in progress.
    del records[-1]["events"][0]["seriesStateDelta"]
    player = blue_player(tmp_path / "current-map", records)
    assert (player["name"], player["observed_games"]) == ("Kite", 1)
    assert player["kd"] is None


def test_kd_applies_a_late_round_end_reversal_to_the_map_it_names(tmp_path):
    # Invented two-map practice feed: Ascent's last round end is reversed after Bind has been played.
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    with index.open("a") as rows:
        rows.write(BIND_ROW)

    records = practice_records()
    ascent_end = records[-1]["events"][0]
    records.extend(
        [
            game_update(post={"kills": 3, "deaths": 1}),
            {
                "occurredAt": "2026-01-01T13:00:00Z",
                "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
            },
        ]
    )
    for record in practice_records():
        event = record["events"][0]
        if event["type"] not in {"game-started-round", "game-ended-round"}:
            continue
        event["actor"]["id"] = "bind"
        event["seriesState"]["games"][0]["id"] = "bind"
        record["occurredAt"] = record["occurredAt"].replace("T12:", "T13:")
        records.append(record)

    bind_totals = game_update(post={"kills": 8, "deaths": 2})
    bind_totals["occurredAt"] = "2026-01-01T13:01:47Z"
    bind_totals["events"][0]["seriesState"]["games"][0]["id"] = "bind"
    records.extend(
        [
            bind_totals,
            {
                "occurredAt": "2026-01-01T13:01:48Z",
                "events": [{"type": "game-!ended-round", "actor": ascent_end["actor"], "target": ascent_end["target"]}],
            },
        ]
    )
    (games / "val/practice.json").write_text(json.dumps(records))

    api = signed_in_client(games, tmp_path / "work")
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert player["observed_games"] == 2
    assert player["kd"] == {"ratio": 4.0, "kills": 8, "deaths": 2, "games": 1, "missing": {}}


@pytest.mark.parametrize(
    "kind", ["series-!ended-game", "series-!started-game", "game-!started-round", "player-!killed-player"]
)
def test_kd_keeps_the_current_map_after_a_reversal_names_an_earlier_map(tmp_path, kind):
    # Invented two-map practice feed: a reversal naming Ascent arrives while Bind is in progress.
    games = tmp_path / "games"
    local_copy(games)
    with (games / "meta/games.csv").open("a") as rows:
        rows.write(BIND_ROW)

    records = practice_records()
    ascent_end = records[-1]["events"][0]
    if kind == "player-!killed-player":
        records.append(game_update(post={"kills": 3, "deaths": 1}))
    records.append(
        {
            "occurredAt": "2026-01-01T13:00:00Z",
            "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
        }
    )
    for record in practice_records():
        event = record["events"][0]
        if event["type"] in {"game-started-round", "game-ended-round"}:
            event["actor"]["id"] = "bind"
            event["seriesState"]["games"][0]["id"] = "bind"
            record["occurredAt"] = record["occurredAt"].replace("T12:", "T13:")
            records.append(record)

    original = game_update(post={"kills": 2, "deaths": 2})
    original["occurredAt"] = "2026-01-01T13:01:47Z"
    original["events"][0]["seriesState"]["games"][0]["id"] = "bind"
    records.append(original)

    reversal = {"type": kind, "target": {"id": "ascent"}}
    if kind == "game-!started-round":
        reversal.update(actor=ascent_end["actor"], target=ascent_end["target"])
    elif kind == "player-!killed-player":
        reversal = kill_reversal(killer="kite", victim="fern", delta={"kills": -1})["events"][0]
    records.append({"occurredAt": "2026-01-01T13:01:48Z", "events": [reversal]})

    report = game_update(post={"kills": 8, "deaths": 2})
    report["occurredAt"] = "2026-01-01T13:01:49Z"
    bind_games = report["events"][0]["seriesState"]["games"]
    bind_games[0]["id"] = "bind"
    bind_games.insert(0, {"id": "ascent"})
    records.append(report)
    (games / "val/practice.json").write_text(json.dumps(records))

    api = signed_in_client(games, tmp_path / "work")
    response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
    assert response.status_code == 200
    (player,) = response.json()["players"]
    assert player["observed_games"] == 2
    assert player["kd"] == {"ratio": 4.0, "kills": 8, "deaths": 2, "games": 1, "missing": {}}


@pytest.mark.parametrize("late_kind", ["series-ended-game", "player-updated-player"])
def test_kd_keeps_the_current_map_after_a_late_event_names_an_earlier_map(tmp_path, late_kind):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index_text = index.read_text()
    if late_kind == "series-ended-game":
        # With no final score, Ascent only counts when it receives the late game end.
        index_text = index_text.replace(",ascent,1,true,true,", ",ascent,1,true,false,")
    index.write_text(index_text + BIND_ROW)

    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    records.append(
        {
            "occurredAt": "2026-01-01T13:00:00Z",
            "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
        }
    )
    for record in practice_records():
        event = record["events"][0]
        if event["type"] in {"game-started-round", "game-ended-round"}:
            event["actor"]["id"] = "bind"
            event["seriesState"]["games"][0]["id"] = "bind"
            record["occurredAt"] = record["occurredAt"].replace("T12:", "T13:")
            records.append(record)

    bind_report = game_update(post={"kills": 2, "deaths": 2})
    bind_report["occurredAt"] = "2026-01-01T13:01:47Z"
    bind_report["events"][0]["seriesState"]["games"][0]["id"] = "bind"
    late_event = game_end() if late_kind == "series-ended-game" else game_update(post={"kills": 4, "deaths": 1})
    late_event["occurredAt"] = "2026-01-01T13:01:48Z"

    both_maps = game_update(post={"kills": 5, "deaths": 1})
    both_maps["occurredAt"] = "2026-01-01T13:01:49Z"
    bind_totals = player_report({"kills": 8, "deaths": 2})["games"][0]
    bind_totals["id"] = "bind"
    both_maps["events"][0]["seriesState"]["games"].append(bind_totals)
    records.extend([bind_report, late_event, both_maps])
    (games / "val/practice.json").write_text(json.dumps(records))

    entries = catalog(games).entries
    ascent = read_game(entries[PRACTICE_ID]).player_totals["kite"]
    bind = read_game(entries["practice-copy.1.bind"]).player_totals["kite"]
    ascent_kills = 3 if late_kind == "series-ended-game" else 4
    assert (ascent.kills, ascent.deaths) == (ascent_kills, 1)
    assert (bind.kills, bind.deaths) == (8, 2)


@pytest.mark.parametrize("ascent", ["played", "game-end-only"])
@pytest.mark.parametrize("late_start", ["round", "game"])
def test_a_late_start_for_an_earlier_map_leaves_the_next_maps_events_with_it(tmp_path, late_start, ascent):
    # Invented two-map practice feed: while Bind is in progress, a delayed start for Ascent arrives, then a kill that
    # names no map. Ascent was played before Bind, or the feed's first event to name it was its game end.
    games = tmp_path / "games"
    local_copy(games)
    with (games / "meta/games.csv").open("a") as rows:
        rows.write(BIND_ROW)
    bind_rounds = []
    for record in practice_records():
        event = record["events"][0]
        if event["type"] in {"game-started-round", "game-ended-round"}:
            event["actor"]["id"] = "bind"
            event["seriesState"]["games"][0]["id"] = "bind"
            record["occurredAt"] = record["occurredAt"].replace("T12:", "T13:")
            bind_rounds.append(record)
    bind_start = {
        "occurredAt": "2026-01-01T13:00:00Z",
        "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
    }
    bind_report = game_update(post={"kills": 2, "deaths": 2})
    bind_report["occurredAt"] = "2026-01-01T13:01:40Z"
    bind_report["events"][0]["seriesState"]["games"][0]["id"] = "bind"
    delayed = first_round_of_restarted_map() if late_start == "round" else game_end("series-started-game")
    assert map_id(delayed["events"][0]["actor" if late_start == "round" else "target"]) == "ascent"
    delayed["occurredAt"] = "2026-01-01T13:01:41Z"
    kill = {
        "occurredAt": "2026-01-01T13:01:42Z",
        "events": [
            {
                "type": "player-killed-player",
                "actor": {"type": "player", "id": "fern"},
                "target": {"type": "player", "id": "kite"},
            }
        ],
    }
    played = practice_records() if ascent == "played" else [practice_records()[0], game_end()]
    records = [*played, bind_start, *bind_rounds[:3], bind_report, delayed, kill, bind_rounds[3]]
    (games / "val/practice.json").write_text(json.dumps(records))

    # The kill goes to Bind, the map in progress, so Kite's totals there are unknown after it.
    bind = read_game(catalog(games).entries["practice-copy.1.bind"]).player_totals["kite"]
    assert (bind.kills, bind.deaths) == (None, None)


def ascent_and_blue_overview(tmp_path, records, folder):
    """Read Ascent from an invented two-map practice feed, and Blue's My team overview."""
    games = tmp_path / folder
    local_copy(games)
    with (games / "meta/games.csv").open("a") as rows:
        rows.write(BIND_ROW)
    (games / "val/practice.json").write_text(json.dumps(records))
    replay = read_game(catalog(games).entries[PRACTICE_ID])
    api = signed_in_client(games, tmp_path / f"{folder}-work")
    return replay, api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()


def late_report(event, report):
    """Give a delayed event no report, a full report with lower totals, or a report K/D can't read."""
    event.pop("seriesState", None)
    event.pop("seriesStateDelta", None)
    event["includesFullState"] = report != "no-report"
    if report != "no-report":
        totals = {"kills": 1, "deaths": 1} if report == "full-report" else {"kills": "none"}
        event["seriesState"] = player_report(totals)
        event["seriesState"]["games"][0]["segments"] = []


@pytest.mark.parametrize("report", ["no-report", "full-report", "unreadable-report"])
def test_a_late_start_for_a_map_the_feed_has_moved_on_from_leaves_that_map_as_it_was(tmp_path, report):
    # Invented two-map practice feed: Ascent is played to its end and Bind starts. Then a delayed start for Ascent
    # arrives, with no report, with a full report from the time Ascent started, or with a report K/D can't read.
    bind_start = {
        "occurredAt": "2026-01-01T13:00:00Z",
        "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
    }
    played = [*practice_records(), game_update(post={"kills": 3, "deaths": 1}), game_end(), bind_start]
    delayed = game_end("series-started-game")
    delayed["occurredAt"] = "2026-01-01T13:00:30Z"
    late_report(delayed["events"][0], report)

    (detail, _), overview = ascent_and_blue_overview(tmp_path, played, "before")
    late, late_overview = ascent_and_blue_overview(tmp_path, [*played, delayed], "after")
    assert [round_.winner_team_id for round_ in detail.rounds] == ["blue", "red"]
    # Maps are played one after another, so it is a late report of Ascent's start: Ascent keeps its rounds, results
    # and totals, and My team still counts it.
    assert late[0].rounds == detail.rounds
    assert (late.player_totals["kite"].kills, late.player_totals["kite"].deaths) == (3, 1)
    assert late_overview == overview


@pytest.mark.parametrize("report", ["no-report", "full-report", "unreadable-report"])
@pytest.mark.parametrize("over", ["next-map-started", "game-ended"])
def test_a_late_round_start_for_a_map_that_is_over_leaves_it_as_it_was(tmp_path, over, report):
    # Invented practice feed: Ascent's last round ends, then Bind starts or Ascent's game end arrives. Then a delayed
    # start for Ascent's last round arrives, with no report, with a full report from the time that round started, or
    # with a report K/D can't read.
    bind_start = {
        "occurredAt": "2026-01-01T13:00:00Z",
        "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
    }
    played = [
        *practice_records(),
        game_update(post={"kills": 3, "deaths": 1}),
        bind_start if over == "next-map-started" else game_end(),
    ]
    delayed = copy.deepcopy(
        next(record for record in practice_records() if record["events"][0]["target"].get("id") == "drill-2")
    )
    assert delayed["events"][0]["type"] == "game-started-round"
    delayed["occurredAt"] = "2026-01-01T13:00:30Z"
    late_report(delayed["events"][0], report)

    (detail, _), overview = ascent_and_blue_overview(tmp_path, played, "before")
    late, late_overview = ascent_and_blue_overview(tmp_path, [*played, delayed], "after")
    assert [round_.winner_team_id for round_ in detail.rounds] == ["blue", "red"]
    # Maps are played one after another, and no round starts once the game has ended, so it is a late report of
    # that round's start: Ascent keeps its rounds, results and totals, and My team still counts it.
    assert late[0].rounds == detail.rounds
    assert (late.player_totals["kite"].kills, late.player_totals["kite"].deaths) == (3, 1)
    assert late_overview == overview


def buy_phase_end(round_id, number):
    """The invented sample's end of round 2's buy phase, renamed to end the given round's buy phase."""
    end = copy.deepcopy(
        next(
            record
            for record in practice_records()
            if record["events"][0]["type"] == "round-ended-freezetime"
            and record["events"][0]["actor"]["id"] == "drill-2"
        )
    )
    end["events"][0]["actor"].update(id=round_id, state={"sequenceNumber": number})
    return end


@pytest.mark.parametrize("report", ["no-report", "full-report", "unreadable-report"])
@pytest.mark.parametrize("when", ["during-the-next-round", "after-the-last-totals"])
def test_a_late_report_for_an_earlier_round_changes_nothing(tmp_path, when, report):
    # Invented practice feed: round 1's buy phase ends again, late, while round 2 is being played or after the last
    # report of Kite's totals, with no report, with a full report from round 1's buy phase, or with a report K/D can't
    # read.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    delayed = buy_phase_end("drill-1", 1)
    late_report(delayed["events"][0], report)
    if when == "during-the-next-round":
        delayed["occurredAt"] = "2026-01-01T12:01:40Z"
        position = next(index for index, record in enumerate(records) if record["occurredAt"] > delayed["occurredAt"])
    else:
        delayed["occurredAt"] = "2026-01-01T12:01:50Z"
        position = len(records)

    (detail, timeline), overview = ascent_and_blue_overview(tmp_path, records, "before")
    late_records = [*records[:position], delayed, *records[position:]]
    late, late_overview = ascent_and_blue_overview(tmp_path, late_records, "after")
    # It can only be a late report from round 1, so round 2 keeps its buy phase, and the rounds keep their results.
    assert late[0].rounds == detail.rounds
    assert [round_.barriers_dropped_at for round_ in late[1].values()] == [
        round_.barriers_dropped_at for round_ in timeline.values()
    ]
    # Its totals are older than the last ones reported, so they don't count, even when they can't be read.
    assert (late.player_totals["kite"].kills, late.player_totals["kite"].deaths) == (3, 1)
    assert late_overview == overview


@pytest.mark.parametrize("report", ["no-report", "full-report", "unreadable-report"])
@pytest.mark.parametrize(
    ("kind", "named_by"),
    [
        ("round-started-freezetime", "actor"),
        ("round-ended-freezetime", "actor"),
        ("round-!ended-freezetime", "actor"),
        ("round-ended-freezetime", "target"),
    ],
)
@pytest.mark.parametrize("over", ["round-ended", "game-ended"])
def test_a_late_buy_phase_report_for_the_last_round_changes_nothing(tmp_path, over, kind, named_by, report):
    # Invented practice feed: round 2, the last one, is over, by its own end or by the game's, and a full report gives
    # Kite's totals. Then round 2's buy phase starts, ends or has its end undone, late, with no report, with a full
    # report from that buy phase, or with a report K/D can't read. The event names round 2 as its actor, or has no
    # actor and names round 2 as its target.
    records = practice_records()
    if over == "game-ended":
        last = round_end(records, 2)
        results = {"includesFullState": True, "seriesState": last["events"][0]["seriesState"]}
        last["events"] = [{**game_end()["events"][0], **results}]
    records.append(game_update(post={"kills": 3, "deaths": 1}))
    delayed = buy_phase_end("drill-2", 2)
    delayed["occurredAt"] = "2026-01-01T12:01:50Z"
    delayed["events"][0]["type"] = kind
    if named_by == "target":
        delayed["events"][0]["target"] = delayed["events"][0].pop("actor")
    late_report(delayed["events"][0], report)

    (detail, timeline), overview = ascent_and_blue_overview(tmp_path, records, "before")
    late, late_overview = ascent_and_blue_overview(tmp_path, [*records, delayed], "after")
    # A buy phase comes before its round's end, so the rounds keep their results and round 2 keeps its buy phase.
    assert [round_.winner_team_id for round_ in late[0].rounds] == ["blue", "red"]
    assert late[0].rounds == detail.rounds
    assert late[1][2].barriers_dropped_at == timeline[2].barriers_dropped_at == "2026-01-01T12:01:35Z"
    # Its totals are older than the last ones reported, so they don't count, even when they can't be read.
    assert (late.player_totals["kite"].kills, late.player_totals["kite"].deaths) == (3, 1)
    assert late_overview == overview


def test_an_event_that_names_only_another_round_leaves_the_round_being_played_alone(tmp_path):
    # Invented practice feed: while round 2 is being played, the feed ends round 3's buy phase, though round 3 has not
    # started.
    records = practice_records()
    later = buy_phase_end("drill-3", 3)
    later["occurredAt"] = "2026-01-01T12:01:40Z"
    position = next(index for index, record in enumerate(records) if record["occurredAt"] > later["occurredAt"])

    (detail, timeline), _ = ascent_and_blue_overview(tmp_path, records, "before")
    late_records = [*records[:position], later, *records[position:]]
    (late, late_timeline), _ = ascent_and_blue_overview(tmp_path, late_records, "after")
    # Replay can't use it, so round 2 keeps its own buy phase.
    assert late.rounds == detail.rounds
    assert late_timeline[2].barriers_dropped_at == timeline[2].barriers_dropped_at
    assert late_timeline[2].economy == timeline[2].economy


def test_a_round_started_without_an_id_takes_the_one_its_buy_phase_end_gives(tmp_path):
    # Invented practice feed: round 1 starts and ends with its number but no ID, and the end of its buy phase gives
    # both. After round 2 ends and a full report gives Kite's totals, a delayed report from round 1's buy phase names
    # round 1 only by that ID, with older totals.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    for record in records:
        event = record["events"][0]
        if event["type"] in {"game-started-round", "game-ended-round"} and event["target"]["id"] == "drill-1":
            del event["target"]["id"]
        elif event["type"] == "round-ended-freezetime" and event["actor"]["id"] == "drill-1":
            event["actor"]["id"] = "round-alpha"
    delayed = buy_phase_end("round-alpha", 1)
    del delayed["events"][0]["actor"]["state"]
    assert round_number(delayed["events"][0]["actor"]) is None
    delayed["occurredAt"] = "2026-01-01T12:01:50Z"
    late_report(delayed["events"][0], "full-report")

    (detail, _), overview = ascent_and_blue_overview(tmp_path, records, "before")
    late, late_overview = ascent_and_blue_overview(tmp_path, [*records, delayed], "after")
    # The ID names round 1, so the report is a late one from round 1, and its older totals don't count.
    assert late[0].rounds == detail.rounds
    assert (late.player_totals["kite"].kills, late.player_totals["kite"].deaths) == (3, 1)
    assert late_overview == overview


@pytest.mark.parametrize("given_by", ["start", "buy-phase-end", "end"])
@pytest.mark.parametrize("again", ["started-again", "undone-and-started-again"])
def test_a_round_id_keeps_naming_its_round_when_the_round_starts_again_without_one(tmp_path, given_by, again):
    # Invented practice feed: round 2's first play gets the ID round-alpha from its start, the end of its buy phase or
    # its own end. Round 2 then starts again without an ID, either straight away or after its start is undone, and the
    # end of its buy phase and its end name it only by round-alpha. A full report after that end gives Kite's totals.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    start = next(
        record
        for record in records
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    buy_end = next(
        record
        for record in records
        if record["events"][0]["type"] == "round-ended-freezetime" and record["events"][0]["actor"]["id"] == "drill-2"
    )
    end = round_end(records, 2)
    second_buy_end = copy.deepcopy(buy_end)
    if given_by == "start":
        start["events"][0]["target"]["id"] = "round-alpha"
    else:
        del start["events"][0]["target"]["id"]
    if given_by == "end":
        del buy_end["events"][0]["actor"]["id"]
    else:
        buy_end["events"][0]["actor"]["id"] = "round-alpha"
    first_play = []
    if given_by == "end":
        first_end = copy.deepcopy(end)
        first_end["occurredAt"] = "2026-01-01T12:01:36Z"
        first_end["events"][0]["target"]["id"] = "round-alpha"
        first_play.append(first_end)
    if again == "undone-and-started-again":
        undo = copy.deepcopy(start)
        undo["occurredAt"] = "2026-01-01T12:01:37Z"
        undo["events"][0]["type"] = "game-!started-round"
        first_play.append(undo)
    restart = copy.deepcopy(start)
    restart["occurredAt"] = "2026-01-01T12:01:38Z"
    restart["events"][0]["target"].pop("id", None)
    second_buy_end["occurredAt"] = "2026-01-01T12:01:40Z"
    second_buy_end["events"][0]["actor"]["id"] = "round-alpha"
    del second_buy_end["events"][0]["actor"]["state"]
    end["events"][0]["target"]["id"] = "round-alpha"
    del end["events"][0]["target"]["state"]
    assert round_number(second_buy_end["events"][0]["actor"]) is None
    assert round_number(end["events"][0]["target"]) is None
    after_buy_end = records.index(buy_end) + 1
    records[after_buy_end:after_buy_end] = [*first_play, restart, second_buy_end]

    games = tmp_path / "replay"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(records))
    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    # round-alpha still names round 2, so the end of its buy phase and its end are round 2's.
    assert (rounds[2].started_at, rounds[2].barriers_dropped_at, rounds[2].ended_at, rounds[2].winner) == (
        "2026-01-01T12:01:38Z",
        "2026-01-01T12:01:40Z",
        "2026-01-01T12:01:46Z",
        "red",
    )
    # Both rounds of the 1-1 final score have ended, so the game counts for K/D.
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}


@pytest.mark.parametrize("given_by", ["end-undo", "start-undo", "repeated-end"])
def test_an_id_that_a_round_end_or_undo_gives_a_round_without_one_names_it_for_a_later_end(tmp_path, given_by):
    # Invented practice feed: round 2 starts, its buy phase ends and it ends, all with only its number. Then an undo of
    # its end, an undo of its start or a repeated end names round 2 by its number and by round-alpha. Round 2 then ends
    # again, after starting again when its start was undone, and later events name it only by round-alpha. A full
    # report after the last end gives Kite's totals.
    records = practice_records()
    start = next(
        record
        for record in records
        if record["events"][0]["type"] == "game-started-round" and record["events"][0]["target"]["id"] == "drill-2"
    )
    buy_end = next(
        record
        for record in records
        if record["events"][0]["type"] == "round-ended-freezetime" and record["events"][0]["actor"]["id"] == "drill-2"
    )
    end = round_end(records, 2)
    del start["events"][0]["target"]["id"]
    del buy_end["events"][0]["actor"]["id"]
    del end["events"][0]["target"]["id"]

    def named(record, at, kind, *, with_number):
        """A copy of the record at the given time and of the given type, naming round 2 by round-alpha."""
        copied = copy.deepcopy(record)
        copied["occurredAt"] = at
        copied["events"][0]["type"] = kind
        copied["events"][0]["target"]["id"] = "round-alpha"
        if not with_number:
            del copied["events"][0]["target"]["state"]
        return copied

    if given_by == "end-undo":
        chain = [named(end, "2026-01-01T12:01:47Z", "game-!ended-round", with_number=True)]
    elif given_by == "start-undo":
        restart = copy.deepcopy(start)
        restart["occurredAt"] = "2026-01-01T12:01:48Z"
        chain = [named(start, "2026-01-01T12:01:47Z", "game-!started-round", with_number=True), restart]
    else:
        chain = [
            named(end, "2026-01-01T12:01:47Z", "game-ended-round", with_number=True),
            named(end, "2026-01-01T12:01:48Z", "game-!ended-round", with_number=False),
        ]
    last_end = named(end, "2026-01-01T12:01:49Z", "game-ended-round", with_number=False)
    assert round_number(last_end["events"][0]["target"]) is None
    report = game_update(post={"kills": 3, "deaths": 1})
    report["occurredAt"] = "2026-01-01T12:01:50Z"
    records += [*chain, last_end, report]

    games = tmp_path / "replay"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps(records))
    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    # round-alpha names round 2, so the last end is round 2's, and it gives round 2's result.
    assert (rounds[2].ended_at, rounds[2].winner) == ("2026-01-01T12:01:49Z", "red")
    # Both rounds of the 1-1 final score have ended, so the game counts for K/D.
    assert blue_player(tmp_path, records)["kd"] == {"ratio": 3.0, "kills": 3, "deaths": 1, "games": 1, "missing": {}}


@pytest.mark.parametrize("then", ["nothing-more", "a-full-report"])
def test_totals_after_an_event_that_names_only_rounds_replay_cannot_place_wait_for_a_full_report(tmp_path, then):
    # Invented practice feed: after the last report of Kite's totals, the end of a buy phase names a round only by an
    # ID no other event gives, with a full report. A full report of Kite's totals may follow it.
    records = [*practice_records(), game_update(post={"kills": 3, "deaths": 1})]
    unplaced = buy_phase_end("round-unknown", 1)
    del unplaced["events"][0]["actor"]["state"]
    unplaced["occurredAt"] = "2026-01-01T12:01:50Z"
    late_report(unplaced["events"][0], "full-report")
    records.append(unplaced)
    if then == "a-full-report":
        restored = game_update(post={"kills": 3, "deaths": 1})
        restored["occurredAt"] = "2026-01-01T12:01:55Z"
        records.append(restored)

    (detail, _), _ = ascent_and_blue_overview(tmp_path, records, "after")
    replay = read_game(catalog(tmp_path / "after").entries[PRACTICE_ID])
    # Replay can't place it, as with a round end that matches no round: its totals may be newer than those already
    # read, so Kite's totals are unknown until the next full report.
    kite = replay.player_totals["kite"]
    assert (kite.kills, kite.deaths) == ((3, 1) if then == "a-full-report" else (None, None))
    assert [round_.winner_team_id for round_ in detail.rounds] == ["blue", "red"]


def test_an_event_that_names_a_round_before_any_round_has_started_gives_no_totals(tmp_path):
    # Invented practice feed: before any round starts, the end of a buy phase names a round only by an ID no other
    # event gives, with a full report, and then the map ends.
    unplaced = buy_phase_end("round-unknown", 1)
    del unplaced["events"][0]["actor"]["state"]
    unplaced["occurredAt"] = "2026-01-01T12:00:03Z"
    late_report(unplaced["events"][0], "full-report")
    games = tmp_path / "games"
    local_copy(games)
    (games / "val/practice.json").write_text(json.dumps([*practice_records()[:2], unplaced, game_end()]))

    # Replay can't place it, so its totals don't count, and no other report gives Kite any.
    assert "kite" not in read_game(catalog(games).entries[PRACTICE_ID]).player_totals


@pytest.mark.parametrize(
    ("field", "extra_game", "expected_kills"),
    [
        pytest.param("seriesState", None, 4, id="null-report-entry"),
        pytest.param("seriesState", {"id": None}, 4, id="null-report-id"),
        pytest.param("seriesState", {"id": []}, None, id="non-text-report-id"),
        pytest.param("seriesState", [], None, id="non-object-report-entry"),
        pytest.param("seriesStateDelta", None, None, id="null-last-change-entry"),
        pytest.param("seriesStateDelta", {"id": []}, None, id="non-text-last-change-id"),
    ],
)
def test_kd_routes_reports_and_changes_past_games_without_usable_ids(tmp_path, field, extra_game, expected_kills):
    late = game_update(post={"kills": 4, "deaths": 1}) if field == "seriesState" else game_update(delta={"kills": 1})
    late["events"][0][field]["games"].append(extra_game)
    late["occurredAt"] = "2026-01-01T13:00:01Z"
    records = [
        *practice_records(),
        game_update(post={"kills": 3, "deaths": 1}),
        {
            "occurredAt": "2026-01-01T13:00:00Z",
            "events": [{"type": "series-started-game", "target": {"id": "bind"}}],
        },
        late,
    ]

    player = blue_player(tmp_path, records)
    if expected_kills is None:
        assert player["kd"] is None
    else:
        assert player["kd"] == {"ratio": 4.0, "kills": expected_kills, "deaths": 1, "games": 1, "missing": {}}


@pytest.mark.parametrize("kind", ["game-started-round", "series-started-game"])
def test_unreadable_start_does_not_switch_maps_or_drop_the_next_event(tmp_path, kind):
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text() + BIND_ROW)
    bad_start = {"type": kind, "target": {"id": None}}
    if kind == "game-started-round":
        bad_start["actor"] = {"id": "ascent"}
    else:
        bad_start["seriesState"] = player_report({})
    events = [
        {"type": "series-started-game", "target": {"id": "bind"}},
        {"type": "game-started-round", "actor": {"id": "bind"}, "target": {"id": "round-1"}},
        bad_start,
        {"type": "player-killed-player", "actor": {"id": "fern"}, "target": {"id": "kite"}},
        {"type": "game-ended-round", "actor": {"id": "bind"}, "target": {"id": "round-1"}},
    ]
    records = [*practice_records()]
    records.extend({"occurredAt": f"2026-01-01T13:00:0{i}Z", "events": [event]} for i, event in enumerate(events))
    (games / "val/practice.json").write_text(json.dumps(records))
    entry = catalog(games).entries["practice-copy.1.bind"]
    _, rounds = read_game(entry)
    (kill,) = rounds[1].timeline(entry.game.id).events
    assert kill.victim_id == "kite"


def test_kd_switches_to_the_map_a_start_names_even_when_its_changes_end_with_another_map(tmp_path):
    # Invented two-map practice feed: Bind's start also carries a change for Ascent, listed last.
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text() + BIND_ROW)
    start = {
        "type": "series-started-game",
        "target": {"id": "bind"},
        "seriesStateDelta": {"games": [{"id": "bind"}, {"id": "ascent"}]},
    }
    both_maps = game_update(post={"kills": 5, "deaths": 1})
    both_maps["occurredAt"] = "2026-01-01T13:00:01Z"
    bind_totals = player_report({"kills": 8, "deaths": 2})["games"][0]
    bind_totals["id"] = "bind"
    both_maps["events"][0]["seriesState"]["games"].append(bind_totals)
    bind_end = game_end()
    bind_end["occurredAt"] = "2026-01-01T13:00:02Z"
    bind_end["events"][0]["target"]["id"] = "bind"
    records = [
        *practice_records(),
        game_update(post={"kills": 3, "deaths": 1}),
        {"occurredAt": "2026-01-01T13:00:00Z", "events": [start]},
        both_maps,
        bind_end,
    ]
    (games / "val/practice.json").write_text(json.dumps(records))

    entries = catalog(games).entries
    ascent = read_game(entries[PRACTICE_ID]).player_totals["kite"]
    bind = read_game(entries["practice-copy.1.bind"]).player_totals["kite"]
    assert (ascent.kills, ascent.deaths) == (3, 1)
    assert (bind.kills, bind.deaths) == (8, 2)


def test_kd_needs_a_game_end_when_the_final_score_is_zero_zero(tmp_path):
    # Invented practice feed with a 0-0 index score that stops during the first round.
    games = tmp_path / "games"
    local_copy(games)
    index = games / "meta/games.csv"
    index.write_text(index.read_text().replace(",1,red,Team Liquid,1", ",0,red,Team Liquid,0"))
    records = practice_records()
    first_round_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
    records = [*records[:first_round_end], game_update(post={"kills": 0, "deaths": 1})]
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")

    overview = api.get("/teams/overview", params={"team_id": "blue", "source": "local"}).json()
    (player,) = overview["players"]
    assert player["main_agent"] == "Jett"
    assert player["kd"] is None
    assert player["missing"]["kd"]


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

    totals = game_update(post={"kills": 2, "deaths": 1})
    totals["events"][0]["seriesState"]["games"][0]["teams"].append(
        {"id": "red", "players": [{"id": "fern", "kills": 4, "deaths": 2}]}
    )
    (games / "val/practice.json").write_text(json.dumps([*records, totals]))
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
    assert player["kd"] == {"ratio": 2.0, "kills": 4, "deaths": 2, "games": 1, "missing": {}}


@pytest.mark.parametrize("when", ["game-end", "between-rounds", "game-end-with-unreadable-team"])
def test_player_reported_on_another_team_outside_rounds_does_not_count(tmp_path, when):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    totals = {"kills": 4, "deaths": 2}
    red_report = {"id": "ascent", "teams": [{"id": "red", "players": [{"id": "kite", **totals}]}]}
    if when == "between-rounds":
        first_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
        change = game_update()
        change["occurredAt"] = "2026-01-01T12:01:00Z"
        change["events"][0]["seriesStateDelta"] = {"games": [red_report]}
        records.insert(first_end + 1, change)
        records.append(game_update(post=totals))
    else:
        end = game_end()
        # The Ascent end can also carry a report for Bind. It doesn't affect Ascent's players.
        bind = {"id": "bind", "teams": [{"id": "blue", "players": [{"id": "fern"}]}]}
        end["events"][0].update(includesFullState=True, seriesState={"games": [red_report, bind]})
        if when == "game-end-with-unreadable-team":
            red_report["teams"].insert(0, {"id": "invented-unreadable", "players": "malformed"})
        records.append(end)
    (games / "val/practice.json").write_text(json.dumps(records))

    replay = read_game(catalog(games).entries[PRACTICE_ID])
    _, rounds = replay
    assert all(round_data.reported_teams["kite"] == {"blue"} for round_data in rounds.values())
    if when != "game-end-with-unreadable-team":
        assert (replay.player_totals["kite"].kills, replay.player_totals["kite"].deaths) == (4, 2)

    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}
    blue = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    assert blue["game_list"]["total_games"] == 1
    assert blue["games_with_players"] == 0
    assert blue["players"] is None

    red = api.get("/teams/overview", params={"team_id": "red"} | local).json()
    assert red["games_with_players"] == 1
    (fern,) = red["players"]
    assert (fern["id"], fern["observed_games"], fern["games_with_agent"]) == ("fern", 1, 1)


@pytest.mark.parametrize("team_id", ["", "  "], ids=["blank", "whitespace"])
def test_a_blank_team_in_a_late_report_does_not_count_as_another_team(tmp_path, team_id):
    totals = {"kills": 4, "deaths": 2}
    end = game_end()
    report = player_report(totals)
    report["games"][0]["teams"][0]["id"] = team_id
    end["events"][0].update(includesFullState=True, seriesState=report)

    player = blue_player(tmp_path, [*practice_records(), end])
    assert (player["id"], player["main_agent"], player["observed_games"]) == ("kite", "Jett", 1)
    assert player["kd"] == {"ratio": 2.0, **totals, "games": 1, "missing": {}}


def test_a_whitespace_team_id_on_a_cast_uses_the_previous_player_team(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    cast = next(record["events"][0] for record in records if record["events"][0]["type"] == "player-used-ability")
    cast["actor"]["state"]["teamId"] = "  "
    del cast["seriesState"]
    (games / "val/practice.json").write_text(json.dumps(records))

    _, rounds = read_game(catalog(games).entries[PRACTICE_ID])
    samples = rounds[1].timeline(PRACTICE_ID).players
    assert {sample.team_id for sample in samples if sample.player_id == "kite"} == {"blue"}


@pytest.mark.parametrize(
    ("role", "field", "level"),
    [
        pytest.param("actor", "state", None, id="actor-state"),
        pytest.param("target", "stateDelta", None, id="target-change"),
        pytest.param("actor", "state", "game", id="nested-game-state"),
        pytest.param("actor", "stateDelta", "game", id="nested-game-change"),
        pytest.param("target", "state", "series", id="nested-series-state"),
        pytest.param("target", "stateDelta", "round", id="nested-round-change"),
    ],
)
def test_a_player_event_between_rounds_can_report_another_team(tmp_path, role, field, level):
    games = tmp_path / "games"
    local_copy(games)
    records = practice_records()
    first_end = next(i for i, record in enumerate(records) if record["events"][0]["type"] == "game-ended-round")
    update = game_update()
    update["occurredAt"] = "2026-01-01T12:01:00Z"
    observation = {"teamId": "  "}
    state = {level: observation} if level else observation
    entity = {"id": "kite", field: state}
    if role == "target":
        entity["type"] = "player"
    update["events"][0][role] = entity
    records.insert(first_end + 1, update)
    records.append(game_update(post={"kills": 4, "deaths": 2}))
    assert blue_player(tmp_path / "blank", records)["id"] == "kite"

    observation["teamId"] = "red"
    (games / "val/practice.json").write_text(json.dumps(records))
    api = signed_in_client(games, tmp_path / "work")
    local = {"source": "local"}
    blue = api.get("/teams/overview", params={"team_id": "blue"} | local).json()
    assert blue["games_with_players"] == 0
    assert blue["players"] is None

    red = api.get("/teams/overview", params={"team_id": "red"} | local).json()
    assert [player["id"] for player in red["players"]] == ["fern"]


def kite_reports(records):
    for record in records:
        for event in record["events"]:
            for game in event.get("seriesState", {}).get("games", []):
                for team in game.get("teams", []):
                    for player in team["players"]:
                        if player["id"] == "kite":
                            yield player


def test_a_whitespace_character_name_falls_back_to_its_agent_id(tmp_path):
    records = practice_records()
    omen_id = next(agent_id for agent_id, name in AGENT_NAMES.items() if name == "Omen")
    for report in kite_reports(records):
        report.pop("character", None)
    next(kite_reports(records))["character"] = {"id": omen_id, "name": "  "}

    player = blue_player(tmp_path, records)
    assert player["main_agent"] == "Omen"
    assert player["agents"] == [{"agent": "Omen", "games": 1}]
    assert (player["games_with_agent"], player["observed_games"]) == (1, 1)


@pytest.mark.parametrize(
    ("state", "change", "field", "expected"),
    [
        pytest.param({"character": {"name": "  "}}, {"character": {"name": "Omen"}}, "main_agent", "Omen", id="agent"),
        pytest.param({"character": " "}, {"character": {"name": "Omen"}}, "main_agent", "Omen", id="agent-as-text"),
        pytest.param({"name": "  "}, {"name": "Kite"}, "name", "Kite", id="name"),
    ],
)
def test_partial_player_reports_use_the_change_when_state_is_blank(tmp_path, state, change, field, expected):
    records = practice_records()
    for report in kite_reports(records):
        report.pop("character", None)
        report.pop("name", None)
    update = game_update(post=state, delta=change)
    update["events"][0]["includesFullState"] = False
    update["occurredAt"] = "2026-01-01T12:01:44Z"
    records.insert(-2, update)

    assert blue_player(tmp_path, records)[field] == expected


@pytest.mark.parametrize("character", [" ", 7, ["Omen"]], ids=["text", "number", "list"])
def test_a_character_that_is_not_an_object_names_no_agent(tmp_path, character):
    def kite(name, change):
        records = practice_records()
        # A full report that leaves out the character, with the change sent with it.
        update = game_update(post={}, delta=change)
        update["occurredAt"] = "2026-01-01T12:01:44Z"
        records.insert(-2, update)
        return blue_player(tmp_path / name, records)

    assert kite("not-an-object", {"character": character}) == kite("absent", {})


@pytest.mark.parametrize("previous_name", ["Kite", None], ids=["known", "missing"])
def test_a_whitespace_player_name_counts_as_missing(tmp_path, previous_name):
    records = practice_records()
    if previous_name is None:
        for report in kite_reports(records):
            report.pop("name", None)
    update = game_update(delta={"name": "  "})
    update["occurredAt"] = "2026-01-01T12:01:44Z"
    records.insert(-2, update)

    player = blue_player(tmp_path, records)
    assert player["name"] == previous_name
    assert ("name" in player["missing"]) == (previous_name is None)


@pytest.mark.parametrize("name", [7, {"text": "Kite"}], ids=["number", "object"])
@pytest.mark.parametrize("part", ["post", "delta"], ids=["state", "change"])
@pytest.mark.parametrize("previous_name", ["Kite", None], ids=["known", "missing"])
def test_a_partial_report_whose_name_is_not_text_keeps_the_earlier_name(tmp_path, previous_name, part, name):
    # Invented practice feed: while round 2 is being played, a partial report gives Kite a name that isn't text.
    records = practice_records()
    if previous_name is None:
        for report in kite_reports(records):
            report.pop("name", None)
    update = game_update(**{part: {"name": name}})
    update["events"][0]["includesFullState"] = False
    update["occurredAt"] = "2026-01-01T12:01:44Z"
    records.insert(-2, update)

    _, overview = ascent_and_blue_overview(tmp_path, records, "games")
    if previous_name is None:
        # With no earlier name to keep, the game's rounds can't be read, as when a full report gives such a name.
        assert overview["players"] is None
    else:
        (kite,) = overview["players"]
        assert (kite["id"], kite["name"], kite["missing"].get("name")) == ("kite", previous_name, None)


@pytest.mark.parametrize("full", [True, False], ids=["full", "partial"])
def test_a_name_that_is_not_text_in_a_change_counts_when_the_state_gives_none(tmp_path, full):
    # Invented practice feed: while round 2 is being played, a report has an empty name and a change to a number.
    update = game_update(post={"name": None}, delta={"name": 7})
    update["events"][0]["includesFullState"] = full
    update["occurredAt"] = "2026-01-01T12:01:44Z"
    records = practice_records()
    records.insert(-2, update)

    _, overview = ascent_and_blue_overview(tmp_path, records, "games")
    # A full report keeps no earlier name, so the game's rounds can't be read. A partial one keeps "Kite".
    assert [player["name"] for player in overview["players"] or []] == ([] if full else ["Kite"])


@pytest.mark.parametrize("kind", [7, None, [], "  ", "missing"], ids=["number", "null", "list", "spaces", "missing"])
def test_an_event_without_a_readable_type_only_makes_kd_unknown(tmp_path, kind):
    # Invented practice feed: one event can't say what it did, during round 2 or after the last round.
    totals = game_update(post={"kills": 3, "deaths": 1})
    damaged = game_update(post={"position": {"x": 1, "y": 2}})
    damaged["occurredAt"] = "2026-01-01T12:01:44Z"
    if kind == "missing":
        del damaged["events"][0]["type"]
    else:
        damaged["events"][0]["type"] = kind
    round_2, last = practice_records()[:-2], practice_records()[-2:]

    for folder, records, kills in (
        ("during-round-2", [*round_2, damaged, *last, totals], 3),
        ("after-the-last-round", [*round_2, *last, totals, damaged], None),
    ):
        (detail, rounds), overview = ascent_and_blue_overview(tmp_path, records, folder)
        assert [round_.number for round_ in detail.rounds] == [1, 2]
        assert rounds[2].timeline(PRACTICE_ID).events
        (kite,) = overview["players"]
        assert (kite["name"], kite["kd"] and kite["kd"]["kills"]) == ("Kite", kills)
        with pytest.raises(InvalidRounds, match="an event that can't be read"):
            read_game(catalog(tmp_path / folder).entries[PRACTICE_ID], check_rounds=True)


def test_an_agent_recorded_by_name_or_by_riot_id_counts_as_one_agent():
    @dataclass
    class InventedRound:
        agent: str

        def timeline(self, game_id):
            player = PlayerSample(
                at=datetime(2030, 1, 1, tzinfo=UTC),
                player_id="kite",
                team_id="blue",
                agent=self.agent,
                name=None,
                position=None,
                alive=None,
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


def test_agent_names_match_the_web_app():
    metadata = json.loads((Path(__file__).resolve().parents[2] / "web/src/map/data/map-metadata.json").read_text())
    assert {agent["id"]: agent["name"] for agent in metadata["agents"]} == AGENT_NAMES


def test_a_game_with_unreadable_rounds_still_counts_for_the_record_and_cards(tmp_path):
    games = tmp_path / "games"
    local_copy(games)
    feed = games / "val/practice.json"
    feed.write_text(feed.read_text().replace('"x": 20', '"x": "not a number"', 1))

    team = signed_in_client(games, tmp_path / "work").get(
        "/teams/overview", params={"team_id": "blue", "source": "local"}
    )
    assert team.status_code == 200
    overview = team.json()
    assert overview["record"] == {"wins": 0, "losses": 0, "draws": 1, "scored_games": 1, "missing": {}}
    assert [item["game"]["id"] for item in overview["game_list"]["games"]] == [PRACTICE_ID]
    assert (overview["players"], overview["games_with_players"]) == (None, 0)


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

    def read_entry(entry):
        nonlocal fail_next_read
        reads.append(entry.game.id)
        if fail_next_read:
            fail_next_read = False
            raise OSError("Invented temporary read error")
        return read_game(entry)

    monkeypatch.setattr("scouter.app.read_game", read_entry)
    api = signed_in_client(games, tmp_path / "work")

    def overview():
        response = api.get("/teams/overview", params={"team_id": "blue", "source": "local"})
        assert response.status_code == 200
        result = response.json()
        assert result["game_list"]["total_games"] == 1
        assert result["record"]["draws"] == 1
        return result

    for _ in range(2):
        result = overview()
        assert (result["players"], result["games_with_players"]) == (None, 0)
    assert reads == [PRACTICE_ID]

    feed.write_text(healthy)
    fail_next_read = True
    result = overview()
    assert (result["players"], result["games_with_players"]) == (None, 0)
    for _ in range(2):
        result = overview()
        assert result["games_with_players"] == 1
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
    assert overview["record"]["draws"] == (2 if name else 1)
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
