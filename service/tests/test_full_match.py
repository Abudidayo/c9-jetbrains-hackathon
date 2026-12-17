"""The invented full match (`service/sample/generate_full_match.py`) as the hosted sample site serves it."""

import importlib.util
import json
import sys
from collections import Counter

import pytest
from fastapi.testclient import TestClient

from scouter.app import create_app
from scouter.catalog import SAMPLE, SAMPLE_GAME_IDS

GAME_ID = "showmatch.1.ascent"
GAME = f"/games/{GAME_ID}"
ROUNDS = list(range(1, 23))
SCOPE = {"games": [{"game_id": GAME_ID, "round_numbers": ROUNDS}]}
MAP = next(
    m
    for m in json.loads((SAMPLE.parents[1] / "web/src/map/data/map-metadata.json").read_text())["maps"]
    if m["name"] == "Ascent"
)


@pytest.fixture(scope="module")
def hosted(tmp_path_factory):
    app = create_app(store_dir=tmp_path_factory.mktemp("coach-work"), hosted=True)
    return TestClient(app, base_url="http://127.0.0.1")


@pytest.fixture(scope="module")
def generator():
    spec = importlib.util.spec_from_file_location("generate_full_match", SAMPLE / "generate_full_match.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # Its dataclasses look their module up while the module loads.
    try:
        spec.loader.exec_module(module)
    finally:
        del sys.modules[spec.name]
    return module


def test_the_committed_files_are_what_the_generator_writes(generator):
    feed, score = generator.play_match()

    assert (generator.OUT / generator.FEED).read_text(encoding="utf-8") == generator.dump(feed.envelopes())
    assert (generator.OUT / generator.CASTS).read_text(encoding="utf-8") == generator.dump(feed.casts)
    assert score == {"blue": 13, "sentinels": 9}


def test_lists_next_to_the_drill_and_is_invented(hosted):
    games = {game["id"]: game for game in hosted.get("/games").json()["games"]}

    assert set(games) == {"practice.1.ascent", GAME_ID} == SAMPLE_GAME_IDS
    game = games[GAME_ID]
    assert game["source"] == "invented"
    assert [game[key] for key in ("map", "event", "stage", "started_at")] == [
        "Ascent",
        "Invented showmatch",
        "Full match",
        "2026-08-24T18:00:00Z",
    ]
    assert [(team["id"], team["name"], team["rounds_won"]) for team in game["teams"]] == [
        ("blue", "Cloud9", 13),
        ("sentinels", "Sentinels", 9),
    ]
    library = hosted.post("/library/games", json={"source": "invented"}).json()
    # Newest first, so the Library shows the full match before the drill.
    assert [item["game"]["id"] for item in library["games"]] == [GAME_ID, "practice.1.ascent"]
    assert all(item["game"]["source"] == "invented" for item in library["games"])


def test_rounds_swap_sides_at_round_13_and_add_up_to_the_score(hosted):
    rounds = hosted.get(GAME).json()["rounds"]

    assert [r["number"] for r in rounds] == ROUNDS
    assert all(r["missing"] == {} and r["winner_team_id"] and r["end_reason"] for r in rounds)
    sides = [{t["team_id"]: t["side"] for t in r["teams"]} for r in rounds]
    assert all(side == {"blue": "attacker", "sentinels": "defender"} for side in sides[:12])
    assert all(side == {"blue": "defender", "sentinels": "attacker"} for side in sides[12:])
    assert Counter(r["winner_team_id"] for r in rounds) == {"blue": 13, "sentinels": 9}
    assert rounds[-1]["score_after"] == [
        {"team_id": "blue", "rounds_won": 13},
        {"team_id": "sentinels", "rounds_won": 9},
    ]
    assert {r["end_reason"] for r in rounds} == {"elimination", "explosion", "defuse", "timeExpired"}


def test_every_round_replays_five_players_a_side_on_the_map(hosted):
    corners = [(0, 0), (1, 1)]
    for number in ROUNDS:
        timeline = hosted.get(f"{GAME}/rounds/{number}").json()
        assert timeline["missing"] == {}
        assert Counter(player["team_id"] for player in timeline["roster"]) == {"blue": 5, "sentinels": 5}
        kinds = Counter(event["kind"] for event in timeline["events"])
        assert kinds["kill"] >= 1 and kinds["cast"] >= 1
        for sample in timeline["players"]:
            assert sample["position"] is not None and sample["agent"] and sample["name"]
            # On the map picture: the same conversion as web/src/map/coordinates.ts.
            nx = sample["position"]["y"] * MAP["xMultiplier"] + MAP["xScalarToAdd"]
            ny = sample["position"]["x"] * MAP["yMultiplier"] + MAP["yScalarToAdd"]
            assert corners[0][0] < nx < corners[1][0] and corners[0][1] < ny < corners[1][1], (number, sample)


def test_whoever_plants_the_spike_is_the_last_to_have_picked_it_up(hosted):
    plants = 0
    for number in ROUNDS:
        timeline = hosted.get(f"{GAME}/rounds/{number}").json()
        carrier = None
        for event in timeline["events"]:
            if event["kind"] != "spike":
                continue
            if event["action"] == "player-pickedUp-item":
                carrier = event["player_id"]
            elif event["action"] == "player-completed-plantBomb":
                assert event["player_id"] == carrier is not None, number
                plants += 1
        # Picking the spike up or dropping it says nothing about a player's guns, so they stay known.
        assert all(sample["weapon"] for sample in timeline["players"] if sample["alive"]), number
    assert plants > 0


def test_duels_count_every_kill_over_every_round(hosted):
    stats = hosted.get(f"{GAME}/stats/duels").json()
    kills = sum(
        1
        for number in ROUNDS
        for event in hosted.get(f"{GAME}/rounds/{number}").json()["events"]
        if event["kind"] == "kill"
    )

    assert stats["counted_over"] == SCOPE
    assert stats["excluded_rounds"] == [] and stats["excluded_kills"] == []
    assert [len(roster["players"]) for roster in stats["rosters"]] == [5, 5]
    fights = [pair["fight_count"] for pair in stats["pairs"] if pair["fight_count"]]
    assert sum(fights) == kills > 22
    for pair in stats["pairs"]:
        if pair["fight_count"]:
            assert sum(pair["wins_by_player"].values()) == pair["fight_count"] == len(pair["fights"])
            assert pair["counted_over"]["games"][0]["game_id"] == GAME_ID


def test_economy_names_every_teams_buy_in_every_round(hosted):
    economy = hosted.get(f"{GAME}/stats/economy").json()
    buys = economy["buys"]

    assert len(buys) == 44
    assert {(buy["round_number"], buy["team_id"]) for buy in buys} == {
        (number, team) for number in ROUNDS for team in ("blue", "sentinels")
    }
    assert all(buy["loadout_value"] is not None and buy["credits"] is not None for buy in buys)
    assert {buy["kind"] for buy in buys if buy["round_number"] in (1, 13)} == {"pistol"}
    assert {"full buy", "half buy", "eco"} <= {buy["kind"] for buy in buys}
    for buy in buys:
        assert len(buy["players"]) == 5
        assert sum(player["loadout_value"] for player in buy["players"]) == buy["loadout_value"]
        assert all(player["guns"] and player["credits"] is not None for player in buy["players"])


def test_heatmap_draws_every_moment_kill_and_death(hosted):
    heat = hosted.get(f"{GAME}/stats/heatmap").json()

    assert heat["counted_over"]["round_count"] == 22
    assert heat["excluded_rounds"] == [] and heat["unassigned"] == 0
    kills = sum(team["kills"]["total"] for team in heat["teams"])
    deaths = sum(team["deaths"]["total"] for team in heat["teams"])
    assert kills == deaths > 22
    for team in heat["teams"]:
        for layer in ("positions", "kills", "deaths"):
            assert team[layer]["unplaced"] == 0
            assert team[layer]["counted_over"]["round_count"] == 22
        assert team["positions"]["total"] > 500
        assert len(team["players"]) == 5
        assert all(player["positions"]["total"] > 50 for player in team["players"])
        assert all(player["counted_over"]["round_count"] == 22 for player in team["players"])


def test_utility_places_each_use_and_says_what_it_was_counted_over(hosted):
    utility = hosted.get(f"{GAME}/stats/utility").json()
    uses = [use for ability in utility["abilities"] for use in ability["uses"]]

    assert utility["counted_over"] == SCOPE
    assert utility["excluded_rounds"] == [] and utility["excluded_uses"] == []
    assert len(utility["players"]) == 10 and all(not p["rounds_without_inventory"] for p in utility["players"])
    assert len(uses) > 200
    assert all(use["cast_position"] and use["position_source"] == "supplement" for use in uses)
    assert all(use["seconds_after_buy_phase"] is not None for use in uses)
    for use in uses:
        # A use aimed at the spot the player stands on has no direction, and one far from every named place has no
        # place. Each says so.
        expected = {"cast_direction"} if use["cast_direction"] is None else set()
        expected |= {"place"} if use["place_status"] != "named" else set()
        assert set(use["missing"]) == expected
    assert sum(use["cast_direction"] is not None for use in uses) > len(uses) * 0.9
    assert Counter(use["place_status"] for use in uses)["named"] > len(uses) * 0.8
    assert {use["part"] for use in uses} == {"before_plant", "after_plant"}
    assert {use["side"] for use in uses} == {"attacker", "defender"}


def test_my_team_reads_kd_from_the_final_report_over_the_full_match_only(hosted):
    kills = Counter()
    deaths = Counter()
    for number in ROUNDS:
        for event in hosted.get(f"{GAME}/rounds/{number}").json()["events"]:
            if event["kind"] == "kill":
                kills[event["killer_id"]] += 1
                deaths[event["victim_id"]] += 1
    for team_id in ("blue", "sentinels"):
        players = hosted.get("/teams/overview", params={"team_id": team_id, "source": "invented"}).json()["players"]
        for player in players:
            # The drill has no final totals, so Kite's K/D is over the full match alone, and says so.
            assert player["kd"]["games"] == 1
            assert (player["kd"]["kills"], player["kd"]["deaths"]) == (kills[player["id"]], deaths[player["id"]])
