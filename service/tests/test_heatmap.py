"""Heatmap numbers use only the invented sample and an invented three-round drill built in this file."""

import itertools
import time
from collections import Counter
from datetime import UTC, datetime, timedelta

import pytest
from auth_helpers import signed_in_client
from test_service import starter as starter
from test_service import write_feed

from scouter import app as scouter_app
from scouter import models as scouter_models
from scouter.catalog import SAMPLE
from scouter.heatmap import CELL_SIZE, GameHeat, HeatQuery, Reading, RoundHeat, cell_of, count_heat
from scouter.models import Position
from scouter.round_parts import round_part

GAME = "practice.1.ascent"
SECOND_GAME = "practice.2.ascent"
PATH = f"/games/{GAME}/stats/heatmap"
MULTI_PATH = "/stats/heatmap"
START = datetime(2026, 1, 1, 12, 0, 0, tzinfo=UTC)
ids = itertools.count(1)

BLUE, RED = "blue", "red"
PLAYERS = {"kite": BLUE, "wren": BLUE, "fern": RED, "moth": RED}
SPAWN = {"kite": (1000, 1000), "wren": (1100, 1000), "fern": (-3000, 5000), "moth": (-3100, 5000)}


def stamp(seconds):
    return (START + timedelta(seconds=seconds)).isoformat().replace("+00:00", "Z")


def frame(at, kind, *, actor=None, target=None, patches=(), full=False, sides=None):
    """One invented feed record. `patches` are (player, changes) pairs placed under each player's team."""
    teams = {team: [] for team in (sides or {})}
    for player, changes in patches:
        teams.setdefault(PLAYERS[player], []).append({"id": player, **changes})
    event = {"id": f"invented-{next(ids)}", "type": kind, "actor": actor or {}, "target": target or {}}
    event["includesFullState"] = full
    if teams:
        rows = [{"id": team, **({"side": sides[team]} if sides else {}), "players": p} for team, p in teams.items()]
        event["seriesState"] = {"games": [{"id": "ascent", "teams": rows}]}
    return {"occurredAt": stamp(at), "events": [event]}


def player(name, x, y):
    return {"type": "player", "id": name, "state": {"game": {"position": {"x": x, "y": y}}}}


def move(at, name, x, y):
    return frame(at, "player-updated-player", patches=[(name, {"position": {"x": x, "y": y}})])


def kill(at, killer, victim, kind="player-killed-player"):
    return frame(
        at,
        kind,
        actor={"type": "player", "id": killer, "state": {}},
        target={"type": "player", "id": victim, "state": {}},
        patches=[(victim, {"alive": False})],
    )


def open_round(base, number, sides, *, drop=True):
    spawn = [
        (
            name,
            {
                "name": name.title(),
                "alive": True,
                "position": {"x": x, "y": y},
                "abilities": [{"id": "dash", "charges": 2}],
            },
        )
        for name, (x, y) in SPAWN.items()
    ]
    target = {"type": "round", "id": f"drill-{number}", "state": {"sequenceNumber": number}}
    opening = [
        frame(
            base,
            "game-started-round",
            actor={"type": "game", "id": "ascent"},
            target=target,
            patches=spawn,
            full=True,
            sides=sides,
        )
    ]
    if drop:
        opening.append(frame(base + 10, "round-ended-freezetime", actor=target, patches=spawn, full=True, sides=sides))
    return opening, target


def close_round(at, target):
    return frame(at, "game-ended-round", actor={"type": "game", "id": "ascent"}, target=target)


def plant(at, name="kite"):
    return frame(at, "player-completed-plantBomb", actor={"type": "player", "id": name, "state": {}})


def cast(at, name):
    # An ability charge changes, so the player is sampled again, but no new position is reported.
    return frame(
        at,
        "player-used-ability",
        actor={"type": "player", "id": name, "state": {}},
        target={"type": "ability", "id": "dash", "state": {"charges": 1}},
        patches=[(name, {"abilities": [{"id": "dash", "charges": 1}]})],
    )


ATTACK_BLUE = {BLUE: "attacker", RED: "defender"}
ATTACK_RED = {BLUE: "defender", RED: "attacker"}


def drill():
    """Three rounds. Blue attacks in 1 and 3 and plants. Red attacks in round 2, which has no plant.

    Cells are 400 wide: (4100, -3000) is cell (10, -8), (6000, 2000) is (15, 5), (-500, 900) is (-2, 2),
    (-3000, 4000) is (-8, 10)."""
    one, end = open_round(0, 1, ATTACK_BLUE)
    one += [
        move(12, "kite", 4100, -3000),
        move(12.5, "wren", 4150, -2950),
        move(20, "fern", -500, 900),
        cast(30, "kite"),  # same place again: the position is carried over, not read again
        move(39, "kite", 6000, 2000),
        plant(40),
        move(41, "kite", 6000, 2100),
        move(41.5, "moth", -3000, 4000),
        kill(50, "moth", "wren"),
        close_round(60, end),
    ]
    two, end = open_round(100, 2, ATTACK_RED)
    two += [
        move(115, "kite", -500, 900),
        move(115.5, "fern", 4100, -3000),
        kill(125, "fern", "kite"),
        close_round(130, end),
    ]
    three, end = open_round(200, 3, ATTACK_BLUE)
    three += [move(214, "kite", 4100, -3000), plant(230), move(235, "kite", 6000, 2000), close_round(250, end)]
    series = [
        {
            "occurredAt": stamp(-2),
            "events": [{"id": "invented-feed", "type": "grid-started-feed", "actor": {}, "target": {}}],
        },
        {
            "occurredAt": stamp(-1),
            "events": [
                {
                    "id": "invented-game",
                    "type": "series-started-game",
                    "actor": {},
                    "target": {"type": "game", "id": "ascent"},
                }
            ],
        },
    ]
    return series + one + two + three


@pytest.fixture
def drill_root(starter):
    root, _ = starter
    write_feed(root, drill())
    return root


@pytest.fixture
def client(drill_root):
    return signed_in_client(drill_root)


def get(client, path=PATH, **params):
    response = client.get(path, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def cells(layer):
    return {(c["cell_x"], c["cell_y"]): c["count"] for c in layer["cells"]}


def team(body, team_id):
    return next(t for t in body["teams"] if t["team_id"] == team_id)


def who(team_body, name):
    return next(p for p in team_body["players"] if p["player_id"] == name)


def rounds(entity):
    return [r for g in entity["counted_over"]["games"] for r in g["round_numbers"]]


# The service says what it counts: moments, not seconds.


def test_the_unit_is_moments_and_the_response_says_so(client):
    body = get(client)
    assert body["rule"]["unit"] == "moments"
    assert "not seconds" in body["rule"]["summary"]
    assert body["rule"]["cell_size"] == CELL_SIZE == body["grid"]["cell_size"]
    assert body["rule"]["lead_seconds"] == 2
    assert team(body, BLUE)["positions"]["unit"] == "moments"
    assert team(body, BLUE)["kills"]["unit"] == "kills"
    assert team(body, BLUE)["deaths"]["unit"] == "deaths"


# The invented sample game, checked against what Replay shows for the same rounds.


def test_sample_game_agrees_with_replay():
    client = signed_in_client(SAMPLE)
    body = get(client)
    blue, red = body["teams"]
    assert (blue["team_id"], red["team_id"]) == ("blue", "red")
    replay = {n: client.get(f"/games/{GAME}/rounds/{n}").json() for n in (1, 2)}
    # Kite's only live reading in round 1 is the one Replay shows at the ability cast. The spawn readings come before
    # the barriers drop and Replay's later samples of the same spot are not new readings.
    cast_sample = next(p for p in replay[1]["players"] if p["player_id"] == "kite" and p["at"].endswith("12:00:14Z"))
    point = cast_sample["position"]
    kite = who(blue, "kite")
    assert cells(kite["positions"]) == {(int(point["x"] // CELL_SIZE), int(point["y"] // CELL_SIZE)): 1}
    assert kite["positions"]["total"] == 1 and kite["counted_over"]["games"] == [
        {"game_id": GAME, "round_numbers": [1, 2]}
    ]
    # Fern was only recorded at the spawn, before the barriers dropped: counted rounds, no moments (a real zero).
    fern = who(red, "fern")
    assert fern["positions"]["total"] == 0 and fern["positions"]["cells"] == []
    assert fern["counted_over"]["round_count"] == 2
    # Round 2: Replay shows Kite at the same spot before the barriers drop and again, dead, at the kill. The first is
    # before the counting window and the player is dead at the second, so neither is a moment.
    kite_round_two = [p for p in replay[2]["players"] if p["player_id"] == "kite"]
    assert [p["alive"] for p in kite_round_two] == [True, False]
    assert kite_round_two[0]["position"] == kite_round_two[1]["position"]
    # Replay's round 2 kill: Fern killed Kite, each drawn where Replay last showed them.
    (kill,) = replay[2]["events"]
    assert (kill["killer_id"], kill["victim_id"]) == ("fern", "kite")
    assert cells(fern["kills"]) == {(0, 0): 1}
    assert cells(kite["deaths"]) == {(0, 0): 1}
    assert body["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}], "round_count": 2}
    assert body["excluded_rounds"] == []
    assert get(client, MULTI_PATH, game_id=GAME) == body


# What is counted.


def test_team_and_player_moments_on_the_drill(client):
    body = get(client)
    assert body["game_ids"] == [GAME]
    blue, red = body["teams"]
    kite, wren = blue["players"]
    assert (kite["player_id"], kite["name"], kite["agent"], kite["team_id"]) == ("kite", "Kite", None, BLUE)
    assert cells(kite["positions"]) == {(10, -8): 2, (15, 5): 3, (-2, 2): 1}
    assert cells(wren["positions"]) == {(10, -8): 1}
    assert cells(blue["positions"]) == {(10, -8): 3, (15, 5): 3, (-2, 2): 1}
    assert blue["positions"]["total"] == 7 and blue["positions"]["unplaced"] == 0
    fern, moth = red["players"]
    assert cells(fern["positions"]) == {(-2, 2): 1, (10, -8): 1}
    assert cells(moth["positions"]) == {(-8, 10): 1}
    assert body["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2, 3]}], "round_count": 3}
    assert rounds(blue) == [1, 2, 3]
    assert [c for c in blue["positions"]["cells"]] == sorted(
        blue["positions"]["cells"], key=lambda c: (c["cell_x"], c["cell_y"])
    )
    # The frame is every recorded position, spawns included: x from -3100 to 6000, y from -3000 to 5000.
    assert body["grid"]["bounds"] == {"min_x": -3200, "max_x": 6400, "min_y": -3200, "max_y": 5200}
    assert body["excluded_rounds"] == [] and body["unassigned"] == 0


def replay_moments(client, rounds_wanted=(1, 2, 3)):
    """Count Replay's own player samples: from two seconds before the barriers drop, one moment per new place.

    Repeats are judged only among the samples inside that window, the first sample in it always counts, and a dead
    player's samples are not moments."""
    counts = {}
    for number in rounds_wanted:
        live_from = START + timedelta(seconds=(number - 1) * 100 + 10 - 2)
        last = {}
        for sample in client.get(f"/games/{GAME}/rounds/{number}").json()["players"]:
            point = (sample["position"]["x"], sample["position"]["y"]) if sample["position"] else None
            if datetime.fromisoformat(sample["at"]) < live_from or sample["alive"] is False:
                continue
            if last.get(sample["player_id"], "unseen") == point:
                continue
            last[sample["player_id"]] = point
            if point:
                cell = cell_of(Position(x=point[0], y=point[1]))
                counts.setdefault(sample["player_id"], {}).setdefault(cell, 0)
                counts[sample["player_id"]][cell] += 1
    return counts


def test_heat_agrees_with_the_places_replay_shows_the_same_players(client):
    expected = replay_moments(client)
    body = get(client)
    drawn = {p["player_id"]: cells(p["positions"]) for t in body["teams"] for p in t["players"]}
    assert drawn == expected
    # The spawn (1000, 1000) is shown by Replay before the barriers drop, so it is not a moment.
    assert (2, 2) not in drawn["kite"]
    # In round 1 Replay samples kite again at its ability cast, at the place it was already shown.
    cast = [s for s in client.get(f"/games/{GAME}/rounds/1").json()["players"] if s["at"] == stamp(30)]
    assert [(s["player_id"], s["position"]["x"], s["position"]["y"]) for s in cast] == [("kite", 4100.0, -3000.0)]
    # Each part and each side agrees with the same Replay samples.
    attack_rounds = replay_moments(client, (1, 3))
    attack = get(client, side="attacker")
    assert {p["player_id"]: cells(p["positions"]) for p in team(attack, BLUE)["players"]} == {
        k: v for k, v in attack_rounds.items() if k in ("kite", "wren")
    }


def test_kills_and_deaths_are_drawn_where_each_player_was_last_recorded(client):
    body = get(client)
    blue, red = body["teams"]
    assert cells(who(red, "moth")["kills"]) == {(-8, 10): 1}
    assert cells(who(blue, "wren")["deaths"]) == {(10, -8): 1}
    assert cells(who(red, "fern")["kills"]) == {(10, -8): 1}
    assert cells(who(blue, "kite")["deaths"]) == {(-2, 2): 1}
    assert cells(blue["deaths"]) == {(10, -8): 1, (-2, 2): 1}
    assert blue["kills"]["total"] == 0 and blue["kills"]["cells"] == []  # recorded rounds, no kill: a real zero
    assert red["kills"]["total"] == 2 and red["deaths"]["total"] == 0


def test_a_teamkill_is_a_death_but_not_a_kill(drill_root):
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["events"][0]["type"] == "player-killed-player")
    envelopes.insert(at, kill(45, "kite", "wren", "player-teamkilled-player"))
    write_feed(drill_root, envelopes)
    blue = team(get(signed_in_client(drill_root)), BLUE)
    assert blue["kills"]["total"] == 0
    assert who(blue, "wren")["deaths"]["total"] == 2  # the teamkill and then moth's kill, each a recorded death


def test_a_position_the_feed_reports_as_unknown_is_unplaced_not_zero(drill_root):
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["events"][0]["type"] == "player-killed-player")
    envelopes.insert(at, frame(45, "player-updated-player", patches=[("kite", {"position": None})]))
    write_feed(drill_root, envelopes)
    kite = who(team(get(signed_in_client(drill_root)), BLUE), "kite")
    assert kite["positions"]["unplaced"] == 1 and kite["positions"]["total"] == 6
    assert "unplaced" not in kite["positions"]["missing"]


def with_wren_moves(*extra):
    """The drill with extra wren readings placed just after the barriers drop in round 1."""
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["occurredAt"] == stamp(12))
    envelopes[at:at] = list(extra)
    return envelopes


def test_a_live_reading_at_the_spot_of_the_last_buy_phase_reading_is_a_moment(drill_root):
    # Wren's spawn reading is (1100, 1000). Casting an ability reads wren again at the same spot, then once more.
    write_feed(drill_root, with_wren_moves(cast(11, "wren"), cast(11.2, "wren")))
    client = signed_in_client(drill_root)
    wren = who(team(get(client), BLUE), "wren")
    assert cells(wren["positions"]) == {(2, 2): 1, (10, -8): 1}  # the first live reading counts, the repeat does not
    assert wren["positions"]["total"] == 2
    # Moving away and coming back is a new moment each time.
    write_feed(
        drill_root,
        with_wren_moves(cast(11, "wren"), move(11.2, "wren", 900, 400), move(11.4, "wren", 1100, 1000)),
    )
    wren = who(team(get(signed_in_client(drill_root)), BLUE), "wren")
    assert cells(wren["positions"]) == {(2, 2): 2, (2, 1): 1, (10, -8): 1}
    # A reading before the window starts is not a moment and is not the one the window's first is compared with.
    assert cells(who(team(get(client), BLUE), "kite")["positions"]).get((2, 2)) is None


def test_a_dead_players_readings_are_not_moments(drill_root):
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["occurredAt"] == stamp(60))
    envelopes.insert(at, move(55, "wren", -3000, 4000))  # wren was killed at 50 and is still being recorded
    write_feed(drill_root, envelopes)
    client = signed_in_client(drill_root)
    body = get(client)
    dead = next(
        s for s in client.get(f"/games/{GAME}/rounds/1").json()["players"] if s["at"] == stamp(55)
    )  # Replay does show this sample
    assert (dead["player_id"], dead["alive"]) == ("wren", False)
    wren = who(team(body, BLUE), "wren")
    assert cells(wren["positions"]) == {(10, -8): 1}
    assert cells(wren["deaths"]) == {(10, -8): 1}  # still drawn where wren was last recorded alive at the kill
    assert "dead" in body["rule"]["summary"]


def test_a_death_is_drawn_where_the_player_was_before_the_kill_not_after_it(drill_root):
    # One feed batch: moth kills wren, then both are read at new places in the same instant, after the kill.
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["events"][0]["type"] == "player-killed-player")
    after = move(50, "wren", -3000, 4000)["events"] + move(50, "moth", 6000, 2000)["events"]
    envelopes[at]["events"] += after
    write_feed(drill_root, envelopes)
    blue, red = get(signed_in_client(drill_root))["teams"]
    assert cells(who(blue, "wren")["deaths"]) == {(10, -8): 1}
    assert cells(who(red, "moth")["kills"]) == {(-8, 10): 1}


def test_coming_back_to_life_at_the_same_spot_is_not_a_new_moment(drill_root):
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["occurredAt"] == stamp(60))
    revive = frame(55, "player-revived-player", actor=player("wren", 4150, -2950), patches=[("wren", {"alive": True})])
    envelopes.insert(at, revive)  # wren was killed at 50 at this spot and is revived where it fell
    write_feed(drill_root, envelopes)
    client = signed_in_client(drill_root)
    wren = who(team(get(client), BLUE), "wren")
    assert cells(wren["positions"]) == {(10, -8): 1}
    assert {p["player_id"]: cells(p["positions"]) for t in get(client)["teams"] for p in t["players"]} == (
        replay_moments(client)
    )


# Filters.


def test_side_filter_uses_each_teams_side_in_that_round(client):
    attack = get(client, side="attacker")
    blue, red = attack["teams"]
    assert (rounds(blue), rounds(red)) == ([1, 3], [2])
    assert cells(who(blue, "kite")["positions"]) == {(10, -8): 2, (15, 5): 3}
    assert cells(who(red, "fern")["positions"]) == {(10, -8): 1}
    defence = get(client, side="defender")
    assert (rounds(defence["teams"][0]), rounds(defence["teams"][1])) == ([2], [1, 3])
    assert cells(who(defence["teams"][0], "kite")["positions"]) == {(-2, 2): 1}
    assert defence["filters"]["side"] == "defender"
    assert cells(who(defence["teams"][1], "fern")["positions"]) == {(-2, 2): 1}


def test_part_filter_splits_at_the_plant(client):
    before = get(client, part="before_plant")
    after = get(client, part="after_plant")
    kite_before = who(team(before, BLUE), "kite")
    kite_after = who(team(after, BLUE), "kite")
    assert cells(kite_before["positions"]) == {(10, -8): 2, (15, 5): 1, (-2, 2): 1}
    assert cells(kite_after["positions"]) == {(15, 5): 2}
    # The planted round counts in both parts, the round with no plant is all before the plant.
    assert rounds(kite_before) == [1, 2, 3] and rounds(kite_after) == [1, 3]
    assert after["excluded_rounds"] == [{"game_id": GAME, "round_number": 2, "team_id": None, "reason": "no_plant"}]
    assert before["excluded_rounds"] == []
    # Parts add up to the whole.
    whole = get(client)
    assert Counter(cells(team(before, BLUE)["positions"])) + Counter(cells(team(after, BLUE)["positions"])) == Counter(
        cells(team(whole, BLUE)["positions"])
    )
    # Kills and deaths follow the time of the kill, not the time of the readings.
    assert cells(team(after, RED)["kills"]) == {(-8, 10): 1}
    assert cells(team(before, RED)["kills"]) == {(10, -8): 1}


def test_a_moment_at_the_plant_is_after_the_plant():
    assert round_part(10.0, 10.0) == "after_plant"
    assert round_part(9.999, 10.0) == "before_plant"
    assert round_part(1e9, None) == "before_plant"


def test_round_filter_and_unknown_round(client):
    body = get(client, round=[2, 3, 3])
    assert body["filters"]["rounds"] == [2, 3]
    assert body["counted_over"]["round_count"] == 2
    assert cells(who(team(body, BLUE), "kite")["positions"]) == {(-2, 2): 1, (10, -8): 1, (15, 5): 1}
    assert client.get(PATH, params={"round": [9]}).status_code == 404
    assert client.get(PATH, params={"round": [0]}).status_code == 422
    assert client.get(PATH, params={"round": ["one"]}).status_code == 422


def test_team_and_player_filters(client):
    body = get(client, team_id=RED)
    assert [t["team_id"] for t in body["teams"]] == [RED]
    one = get(client, player_id=["kite", "moth"])
    assert [[p["player_id"] for p in t["players"]] for t in one["teams"]] == [["kite"], ["moth"]]
    # A team's layer adds up only the players that were asked for.
    assert cells(team(one, BLUE)["positions"]) == cells(who(team(one, BLUE), "kite")["positions"])
    assert client.get(PATH, params={"team_id": "green"}).status_code == 404
    assert client.get(PATH, params={"player_id": "ghost"}).status_code == 404


def test_a_player_of_the_other_team_is_not_found_in_this_team(client):
    response = client.get(PATH, params={"team_id": BLUE, "player_id": "moth"})
    assert response.status_code == 404 and response.json()["detail"] == "Player not found in this team."
    assert client.get(PATH, params={"team_id": BLUE, "player_id": ["kite", "moth"]}).status_code == 404
    assert client.get(PATH, params={"team_id": RED, "player_id": "moth"}).status_code == 200
    assert client.get(PATH, params={"player_id": "ghost"}).json()["detail"] == "Player not found."


def test_the_frame_is_the_same_whatever_the_filters_and_layers(client):
    whole = get(client)["grid"]
    assert whole["bounds"] == {"min_x": -3200, "max_x": 6400, "min_y": -3200, "max_y": 5200}
    for params in (
        {"side": "defender"},
        {"part": "after_plant"},
        {"round": [2]},
        {"team_id": RED},
        {"player_id": "wren"},
        {"show": "kills"},
        {"show": ["deaths", "positions"], "round": [3], "side": "attacker"},
    ):
        assert get(client, **params)["grid"] == whole, params


def test_the_frame_covers_the_selected_games_only(drill_root):
    second_game(drill_root, drill())
    envelopes = drill()
    envelopes.insert(-1, move(240, "kite", 9000, -9000))  # far off, in the second game only
    write_feed(drill_root, drill() + envelopes)
    client = signed_in_client(drill_root)
    one = get(client)["grid"]["bounds"]
    both = get(client, MULTI_PATH, game_id=[GAME, SECOND_GAME])["grid"]["bounds"]
    assert one["max_x"] == 6400 and both["max_x"] == 9200 and both["min_y"] == -9200


def test_show_limits_the_layers_and_the_rest_are_missing(client):
    body = get(client, show=["kills", "positions", "kills"])
    assert body["filters"]["show"] == ["positions", "kills"]
    blue = team(body, BLUE)
    assert blue["deaths"] is None and "deaths" in blue["missing"] and blue["positions"] and blue["kills"]
    assert who(blue, "kite")["deaths"] is None
    assert client.get(PATH, params={"show": "heat"}).status_code == 422
    everything = get(client)
    assert everything["filters"]["show"] == ["positions", "kills", "deaths"]


# Missing data is missing.


def test_a_player_in_no_counted_round_has_missing_layers_not_zeros(client):
    body = get(client, side="attacker", player_id="fern", round=[1])
    fern = who(team(body, RED), "fern")
    assert fern["counted_over"] == {"games": [], "round_count": 0}
    assert fern["positions"]["total"] is None and "total" in fern["positions"]["missing"]
    assert fern["kills"]["total"] is None and fern["deaths"]["total"] is None
    # Nothing was counted, so how many readings had no place is not known either: missing, never zero.
    for layer in ("positions", "kills", "deaths"):
        assert fern[layer]["unplaced"] is None and "unplaced" in fern[layer]["missing"]
    assert fern["positions"]["cells"] == []
    # The frame does not depend on the filters, so it is still there when nothing was counted.
    assert body["grid"]["bounds"] == get(client)["grid"]["bounds"] is not None
    counted = team(get(client), BLUE)["positions"]
    assert counted["unplaced"] == 0 and "unplaced" not in counted["missing"]
    assert body["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": []}], "round_count": 0}


def test_a_round_with_no_recorded_side_is_left_out_of_a_side_filter(drill_root):
    envelopes = drill()
    for envelope in envelopes:
        event = envelope["events"][0]
        full_state_of_round_two = (
            event.get("includesFullState")
            and 100 <= (datetime.fromisoformat(envelope["occurredAt"]) - START).total_seconds() < 200
        )
        if full_state_of_round_two:
            del event["seriesState"]["games"][0]["teams"][0]["side"]  # blue's side, in round 2 only
    write_feed(drill_root, envelopes)
    client = signed_in_client(drill_root)
    body = get(client, side="attacker")
    assert body["excluded_rounds"] == [
        {"game_id": GAME, "round_number": 2, "team_id": BLUE, "reason": "side_not_recorded"}
    ]
    blue, red = body["teams"]
    assert (rounds(blue), rounds(red)) == ([1, 3], [2])  # red's side is known, blue's is not
    assert rounds(team(get(client), BLUE)) == [1, 2, 3] and get(client)["excluded_rounds"] == []


def without_barrier_time_in_round_three():
    """The drill with a kill added late in round 3 and round 3's barrier drop not recorded."""
    envelopes = [
        e for e in drill() if not (e["events"][0]["type"] == "round-ended-freezetime" and e["occurredAt"] == stamp(210))
    ]
    at = next(i for i, e in enumerate(envelopes) if e["occurredAt"] == stamp(250))
    envelopes.insert(at, kill(240, "fern", "kite"))
    return envelopes


def test_a_round_without_a_barrier_time_keeps_its_kills_and_deaths_but_has_no_positions(drill_root):
    write_feed(drill_root, without_barrier_time_in_round_three())
    client = signed_in_client(drill_root)
    body = get(client)
    # Kills and deaths do not need the counting window, so round 3 counts for them. Only positions leave it out.
    assert body["excluded_rounds"] == [
        {"game_id": GAME, "round_number": 3, "team_id": None, "reason": "no_barrier_time_positions_only"}
    ]
    assert body["counted_over"]["games"] == [{"game_id": GAME, "round_numbers": [1, 2, 3]}]
    blue, red = body["teams"]
    kite = who(blue, "kite")
    assert rounds(kite) == [1, 2, 3]
    assert cells(kite["positions"]) == {(10, -8): 1, (15, 5): 2, (-2, 2): 1}  # round 3's moments are not counted
    assert cells(kite["deaths"]) == {(-2, 2): 1, (15, 5): 1} and kite["deaths"]["total"] == 2
    # Fern was only recorded at the spawn in round 3, so that is where the kill is drawn.
    assert red["kills"]["total"] == 3 and cells(who(red, "fern")["kills"]) == {(10, -8): 1, (-8, 12): 1}
    # The kill in round 3 is after the plant, so the part filter still finds it.
    assert cells(team(get(client, part="after_plant"), RED)["kills"]) == {(-8, 10): 1, (-8, 12): 1}
    # Asked for positions only, the round has nothing to give and is left out whole.
    only_positions = get(client, show="positions")
    assert only_positions["excluded_rounds"] == [
        {"game_id": GAME, "round_number": 3, "team_id": None, "reason": "no_barrier_time"}
    ]
    assert only_positions["counted_over"]["games"] == [{"game_id": GAME, "round_numbers": [1, 2]}]
    assert get(client, show="kills")["excluded_rounds"] == []


def test_a_round_with_no_barrier_time_alone_has_missing_positions_not_zero(drill_root):
    write_feed(drill_root, without_barrier_time_in_round_three())
    body = get(signed_in_client(drill_root), round=[3])
    assert body["excluded_rounds"] == [
        {"game_id": GAME, "round_number": 3, "team_id": None, "reason": "no_barrier_time_positions_only"}
    ]
    blue = team(body, BLUE)
    for entity in (blue, who(blue, "kite")):
        assert entity["positions"]["total"] is None and entity["positions"]["unplaced"] is None
        assert {"total", "unplaced"} <= set(entity["positions"]["missing"])
        assert entity["positions"]["cells"] == []
    # The round still counts for kills and deaths, so those are real numbers.
    assert who(blue, "kite")["deaths"]["total"] == 1 and blue["kills"]["total"] == 0


def test_a_round_with_no_player_records_is_excluded(drill_root):
    envelopes = drill()
    target = {"type": "round", "id": "drill-4", "state": {"sequenceNumber": 4}}
    envelopes += [
        frame(300, "game-started-round", actor={"type": "game", "id": "ascent"}, target=target, full=True),
        close_round(310, target),
    ]
    write_feed(drill_root, envelopes)
    body = get(signed_in_client(drill_root))
    assert body["excluded_rounds"] == [{"game_id": GAME, "round_number": 4, "team_id": None, "reason": "no_timeline"}]


def test_a_kill_by_a_player_with_no_team_in_the_round_is_reported_not_dropped(drill_root):
    envelopes = drill()
    at = next(i for i, e in enumerate(envelopes) if e["events"][0]["type"] == "player-killed-player")
    envelopes.insert(
        at,
        {
            "occurredAt": stamp(46),
            "events": [
                {
                    "id": "invented-ghost",
                    "type": "player-killed-player",
                    "actor": {"type": "player", "id": "ghost", "state": {}},
                    "target": {"type": "player", "id": "wren", "state": {}},
                }
            ],
        },
    )
    write_feed(drill_root, envelopes)
    client = signed_in_client(drill_root)
    body = get(client)
    assert body["unassigned"] == 1
    assert team(body, BLUE)["deaths"]["total"] == 3  # the victim is known, so its death still counts
    assert body["teams"][0]["kills"]["total"] == 0 and team(body, RED)["kills"]["total"] == 2
    # It is counted only for the layers that are shown, and not split by team or side.
    assert get(client, show="positions")["unassigned"] == 0
    assert get(client, show="deaths")["unassigned"] == 0  # the victim has a team, only the killer is unknown
    assert get(client, show="kills")["unassigned"] == 1
    assert get(client, team_id=BLUE, side="defender")["unassigned"] == 1  # whatever the team or side asked for


# Several games, errors and speed.


def second_game(root, envelopes, *, map_name="Ascent"):
    index = root / "meta/games.csv"
    header, game, *_ = index.read_text().splitlines()
    other = game.replace("ascent,1,", "ascent,2,").replace(",true,true,Ascent,", f",true,true,{map_name},")
    index.write_text(f"{header}\n{game}\n{other}\n")
    write_feed(root, envelopes + envelopes)


def test_several_games_add_up_and_repeated_games_count_once(drill_root):
    second_game(drill_root, drill())
    client = signed_in_client(drill_root)
    single = get(client)
    both = get(client, MULTI_PATH, game_id=[GAME, SECOND_GAME, GAME])
    assert both["game_ids"] == [GAME, SECOND_GAME]
    kite_one, kite_two = who(team(single, BLUE), "kite"), who(team(both, BLUE), "kite")
    assert cells(kite_two["positions"]) == {c: 2 * n for c, n in cells(kite_one["positions"]).items()}
    assert both["counted_over"] == {
        "games": [{"game_id": g, "round_numbers": [1, 2, 3]} for g in (GAME, SECOND_GAME)],
        "round_count": 6,
    }
    assert kite_two["counted_over"]["round_count"] == 6
    assert get(client, MULTI_PATH, game_id=GAME) == single
    narrowed = get(client, MULTI_PATH, game_id=[GAME, SECOND_GAME], round=[1], player_id="kite", side="attacker")
    assert narrowed["counted_over"]["round_count"] == 2
    assert client.get(MULTI_PATH).status_code == 422
    assert client.get(MULTI_PATH, params={"game_id": [GAME, "unknown"]}).status_code == 404
    assert client.get("/games/unknown/stats/heatmap").status_code == 404


def test_the_response_names_the_map_and_refuses_games_on_different_maps(drill_root):
    second_game(drill_root, drill(), map_name="Bind")
    client = signed_in_client(drill_root)
    assert get(client)["map"] == "Ascent"
    assert get(client, f"/games/{SECOND_GAME}/stats/heatmap")["map"] == "Bind"
    both = client.get(MULTI_PATH, params={"game_id": [GAME, SECOND_GAME]})
    assert both.status_code == 422 and both.json()["detail"] == "Selected games are on different maps"
    # Whatever the other filters are, one grid is never built from two maps.
    assert client.get(MULTI_PATH, params={"game_id": [SECOND_GAME, GAME], "round": [1]}).status_code == 422


def test_the_declared_422_matches_both_kinds_of_refusal(drill_root):
    # The web types are generated from the declared responses, so the 422 must describe what the service sends.
    second_game(drill_root, drill(), map_name="Bind")
    client = signed_in_client(drill_root)
    refused = [
        client.get(MULTI_PATH, params={"game_id": [GAME, SECOND_GAME]}),  # a sentence
        client.get(PATH, params={"round": [0]}),  # a list of query values that could not be read
    ]
    assert [r.status_code for r in refused] == [422, 422]
    paths = client.get("/openapi.json").json()["paths"]
    for path in ("/games/{game_id}/stats/heatmap", MULTI_PATH):
        schema = paths[path]["get"]["responses"]["422"]["content"]["application/json"]["schema"]
        model = getattr(scouter_models, schema["$ref"].rsplit("/", 1)[1], None)
        assert model is not None, schema
        for response in refused:
            model.model_validate(response.json())


def test_games_on_one_map_share_it_and_a_game_with_no_map_is_refused(drill_root):
    second_game(drill_root, drill())
    client = signed_in_client(drill_root)
    assert get(client, MULTI_PATH, game_id=[GAME, SECOND_GAME])["map"] == "Ascent"
    second_game(drill_root, drill(), map_name="")
    unknown = signed_in_client(drill_root)
    assert get(unknown)["map"] == "Ascent"
    for params in ({"game_id": [SECOND_GAME]}, {"game_id": [GAME, SECOND_GAME]}):
        response = unknown.get(MULTI_PATH, params=params)
        assert response.status_code == 422 and response.json()["detail"] == "Selected games are on different maps"
    assert unknown.get(f"/games/{SECOND_GAME}/stats/heatmap").status_code == 422


def test_an_unreadable_feed_is_a_503(drill_root):
    client = signed_in_client(drill_root)
    (drill_root / "val/replay.jsonl.zst").write_bytes(b"Invented broken feed")
    assert client.get(PATH).status_code == 503
    assert client.get(MULTI_PATH, params={"game_id": GAME}).status_code == 503


def test_changing_a_filter_does_not_read_the_game_again(drill_root, monkeypatch):
    reads = []
    original = scouter_app.read_game
    monkeypatch.setattr(scouter_app, "read_game", lambda *a, **k: reads.append(a) or original(*a, **k))
    client = signed_in_client(drill_root)
    get(client)
    for params in ({"side": "attacker"}, {"part": "after_plant"}, {"round": [2]}, {"player_id": "kite"}):
        get(client, **params)
    assert len(reads) == 1


def test_counting_a_large_game_is_fast_enough_for_filters_to_feel_instant():
    # Twenty-four rounds, ten players, six hundred readings each: far more than a real game records.
    rounds_ = {}
    for number in range(1, 25):
        moments = {f"p{i}": [Reading(float(t), (t // 7 % 40 - 20, i)) for t in range(600)] for i in range(10)}
        rounds_[number] = RoundHeat(
            number,
            plant_at=300.0,
            live_from=0.0,
            sides={"a": "attacker", "b": "defender"},
            teams={f"p{i}": "a" if i < 5 else "b" for i in range(10)},
            moments=moments,
        )
    game = GameHeat(
        "big",
        ["a", "b"],
        rounds_,
        {("a", f"p{i}"): (None, None) for i in range(5)} | {("b", f"p{i}"): (None, None) for i in range(5, 10)},
        "ascent",
    )
    started = time.perf_counter()
    for query in (HeatQuery(), HeatQuery(side="attacker"), HeatQuery(part="after_plant"), HeatQuery(rounds=(3, 4))):
        count_heat([game], query)
    per_request = (time.perf_counter() - started) / 4
    assert per_request < 0.25, f"{per_request:.3f}s for 144,000 readings"


def test_cells_are_floor_division_of_the_game_position():
    assert cell_of(None) is None
    assert cell_of(Position(x=0, y=0)) == (0, 0)
    assert cell_of(Position(x=399.9, y=400)) == (0, 1)
    assert cell_of(Position(x=-0.1, y=-400)) == (-1, -1)
