"""Utility uses only the bundled invented drill and variations of that drill."""

import json
from copy import deepcopy

import pytest
from auth_helpers import signed_in_client
from test_library import ADDED, start
from test_library import pick as pick
from test_service import observation, write_feed
from test_service import starter as starter

from scouter import app as scouter_app
from scouter import library as scouter_library
from scouter.catalog import SAMPLE
from scouter.models import UsualTime
from scouter.round_parts import round_part
from scouter.utility import usual_time

GAME = "practice.1.ascent"
SECOND_GAME = "practice.2.ascent"
PATH = f"/games/{GAME}/stats/utility"
MULTI_PATH = "/stats/utility"


def get_stats(client, path=PATH, **kwargs):
    response = client.get(path, **kwargs)
    assert response.status_code == 200
    return response.json()


def event(envelope):
    return envelope["events"][0]


def find_event(envelopes, kind, *, last=False):
    matches = [index for index, envelope in enumerate(envelopes) if event(envelope)["type"] == kind]
    return matches[-1 if last else 0]


def cast(at, event_id, *, player="kite", ability="cloudburst", at_point=None, charges=0):
    """An invented cast. Without a supplement entry its position can only come from the feed."""
    state = {"game": {"position": at_point}} if at_point else {}
    return {
        "occurredAt": at,
        "events": [
            {
                "id": event_id,
                "type": "player-used-ability",
                "actor": {"type": "player", "id": player, "state": state},
                "target": {"type": "ability", "id": ability, "state": {"charges": charges}},
            }
        ],
    }


def insert_before(envelopes, kind, new, *, last=False):
    index = find_event(envelopes, kind, last=last)
    envelopes[index:index] = new


def with_casts(envelopes):
    """Kite throws a second smoke after the plant in round 1 and a third while defending in round 2.
    Fern throws her orb while attacking in round 2. Round 2 has no plant."""
    insert_before(
        envelopes,
        "player-completed-explodeBomb",
        [cast("2026-01-01T12:00:30Z", "extra-1", at_point={"x": 30, "y": 50})],
    )
    insert_before(
        envelopes,
        "player-killed-player",
        [
            cast("2026-01-01T12:01:40Z", "extra-2", at_point={"x": 21, "y": 41}),
            cast("2026-01-01T12:01:41Z", "extra-3", player="fern", ability="slow-orb", at_point={"x": 81, "y": 36}),
        ],
    )
    return envelopes


def add_second_game(root, envelopes, alternate):
    # A second invented feed session gives the copied drill a different game ID.
    index = root / "meta/games.csv"
    header, game = index.read_text().splitlines()
    index.write_text(f"{header}\n{game}\n{game.replace('ascent,1,', 'ascent,2,')}\n")
    write_feed(root, envelopes + alternate)


def ref(round_number, game_id=GAME):
    return {"game_id": game_id, "round_number": round_number}


def ability_of(stats, player, ability):
    (found,) = [a for a in stats["abilities"] if (a["player_id"], a["ability_id"]) == (player, ability)]
    return found


def side_of(entry, side):
    (found,) = [s for s in entry["sides"] if s["side"] == side]
    return found


def part_of(side, part):
    (found,) = [p for p in side["parts"] if p["part"] == part]
    return found


@pytest.mark.parametrize(
    ("seconds", "plant", "part"),
    [
        (0, None, "before_plant"),
        (999, None, "before_plant"),
        (16.999, 17, "before_plant"),
        (17, 17, "after_plant"),
        (40, 17, "after_plant"),
    ],
)
def test_a_moment_is_before_or_after_the_plant(seconds, plant, part):
    assert round_part(seconds, plant) == part


def test_the_sample_use_says_when_where_and_over_which_rounds():
    client = signed_in_client(SAMPLE)
    stats = get_stats(client)
    assert stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}
    assert stats["excluded_rounds"] == [] and stats["excluded_uses"] == [] and stats["excluded_use_rounds"] == []
    assert stats["filters"] == {"side": None, "part": None, "team_id": None, "player_id": None, "ability": None}
    assert [(p["team_id"], p["player_id"], p["name"], p["agent"]) for p in stats["players"]] == [
        ("blue", "kite", "Kite", "Jett"),
        ("red", "fern", "Fern", "Sage"),
    ]

    assert [p["rounds_without_inventory"] for p in stats["players"]] == [[], []]

    smoke = ability_of(stats, "kite", "cloudburst")
    assert (smoke["team_id"], smoke["agent"]) == ("blue", "Jett")
    # Round 1 began at 12:00:05, the cast was at 12:00:14 and the plant at 12:00:22. The position is the one the
    # Replay shows for the cast, where Kite stood.
    (use,) = smoke["uses"]
    assert use == {
        "game_id": GAME,
        "round_number": 1,
        "at": "2026-01-01T12:00:14Z",
        "seconds": 9.0,
        "seconds_after_buy_phase": 4.0,
        "team_id": "blue",
        "player_id": "kite",
        "agent": "Jett",
        "ability_id": "cloudburst",
        "side": "attacker",
        "part": "before_plant",
        "cast_position": {"x": 25.0, "y": 46.0},
        "position_source": "supplement",
        "cast_direction": None,
        "screen_deploy": False,
        "place": "Attacker Side Spawn",
        "place_status": "named",
        "missing": {"cast_direction": "No reliable horizontal cast direction."},
    }
    replay_cast = client.get(f"/games/{GAME}/rounds/1").json()["events"][0]
    assert (use["at"], use["cast_position"]) == (replay_cast["at"], replay_cast["cast_position"])

    attack, defence = smoke["sides"]
    assert attack == {
        "side": "attacker",
        "rounds_played": [ref(1)],
        "rounds_used": [ref(1)],
        "use_count": 1,
        "parts": [
            {"part": "before_plant", "rounds_played": [ref(1)], "use_count": 1, "rounds_used": [ref(1)]},
            # Round 1 had a plant, so this is a real zero over that one round.
            {"part": "after_plant", "rounds_played": [ref(1)], "use_count": 0, "rounds_used": []},
        ],
    }
    # Played on defence in round 2 and never used there: a real zero, over the rounds it was counted over.
    assert defence["side"] == "defender" and defence["rounds_played"] == [ref(2)]
    assert defence["rounds_used"] == [] and defence["use_count"] == 0

    orb = ability_of(stats, "fern", "slow-orb")
    assert orb["uses"] == [] and [(s["side"], s["rounds_played"], s["use_count"]) for s in orb["sides"]] == [
        ("attacker", [ref(2)], 0),
        ("defender", [ref(1)], 0),
    ]
    assert get_stats(client, MULTI_PATH, params={"game_id": GAME}) == stats


def test_a_use_has_a_cast_position_and_never_a_landing_position():
    client = signed_in_client(SAMPLE)
    stats = get_stats(client)
    keys = {key for entry in stats["abilities"] for use in entry["uses"] for key in use}
    assert "cast_position" in keys and not [key for key in keys if "land" in key]

    # The published contract says the same: no field is a landing point and the use says where the player stood.
    schemas = client.app.openapi()["components"]["schemas"]
    utility = {
        name: schema
        for name, schema in schemas.items()
        if name.startswith("Utility") or name in {"AbilityUse", "SideUsage", "PartUsage", "PartRule"}
    }
    assert {"AbilityUse", "UtilityStats", "UtilityAbility"} <= utility.keys()
    for name, schema in utility.items():
        for field_name, field in schema.get("properties", {}).items():
            text = f"{field_name} {field.get('description', '')}".lower()
            assert "land" not in text and "impact" not in text, f"{name}.{field_name}"
    assert "cast_position" in utility["AbilityUse"]["properties"]
    assert "where the player stood when casting, never where the ability landed" in utility["AbilityUse"]["description"]


def test_utility_placed_from_afar_is_where_the_caster_stood_and_each_activation_is_a_use(starter):
    """Invented Astra-style casts: she places stars from Astral Form and later turns them into two smokes and a pull,
    all from where her body stands. The feed records only that spot, so that is the use's position, never the star's,
    and each activation is its own use."""
    root, envelopes = starter
    body = {"x": 81, "y": 36}
    insert_before(
        envelopes,
        "player-completed-plantBomb",
        [
            cast("2026-01-01T12:00:15Z", "astra-0", player="fern", ability="astral-form", at_point=body),
            cast("2026-01-01T12:00:16Z", "astra-1", player="fern", ability="nebula", at_point=body, charges=1),
            cast("2026-01-01T12:00:16.200Z", "astra-2", player="fern", ability="nebula", at_point=body),
            cast("2026-01-01T12:00:16.400Z", "astra-3", player="fern", ability="gravity-well", at_point=body),
        ],
    )
    write_feed(root, envelopes)
    client = signed_in_client(root)
    stats = get_stats(client)

    smoke = ability_of(stats, "fern", "nebula")
    assert [(u["cast_position"], u["position_source"]) for u in smoke["uses"]] == [(body, "feed"), (body, "feed")]
    assert (smoke["overall"]["use_count"], smoke["overall"]["rounds_used"]) == (2, [ref(1)])
    assert [u["cast_position"] for u in ability_of(stats, "fern", "gravity-well")["uses"]] == [body]
    assert [u["cast_position"] for u in ability_of(stats, "fern", "astral-form")["uses"]] == [body]
    # The Replay draws the same spot for each, with no landing field and no aim to project one from.
    replayed = [e for e in client.get(f"/games/{GAME}/rounds/1").json()["events"] if e["kind"] == "cast"]
    astra = [e for e in replayed if e["player_id"] == "fern"]
    assert [(e["ability_id"], e["cast_position"], e["cast_direction"]) for e in astra] == [
        ("astral-form", body, None),
        ("nebula", body, None),
        ("nebula", body, None),
        ("gravity-well", body, None),
    ]
    assert not [key for e in astra for key in e if "land" in key]


def test_counts_by_side_and_part_follow_the_round_replay(starter):
    root, envelopes = starter
    write_feed(root, with_casts(envelopes))
    client = signed_in_client(root)
    stats = get_stats(client)

    smoke = ability_of(stats, "kite", "cloudburst")
    assert [(u["round_number"], u["seconds"], u["side"], u["part"], u["position_source"]) for u in smoke["uses"]] == [
        (1, 9.0, "attacker", "before_plant", "supplement"),
        (1, 25.0, "attacker", "after_plant", "feed"),
        (2, 10.0, "defender", "before_plant", "feed"),
    ]
    assert [u["cast_position"] for u in smoke["uses"]] == [{"x": 25, "y": 46}, {"x": 30, "y": 50}, {"x": 21, "y": 41}]
    attack, defence = smoke["sides"]
    assert (attack["use_count"], attack["rounds_played"], attack["rounds_used"]) == (2, [ref(1)], [ref(1)])
    assert [(p["part"], p["use_count"], p["rounds_used"]) for p in attack["parts"]] == [
        ("before_plant", 1, [ref(1)]),
        ("after_plant", 1, [ref(1)]),
    ]
    assert (defence["use_count"], defence["rounds_played"], defence["rounds_used"]) == (1, [ref(2)], [ref(2)])
    # Round 2 has no plant, so all of it is before the plant.
    assert [(p["part"], p["use_count"]) for p in defence["parts"]] == [("before_plant", 1), ("after_plant", 0)]
    # ... and so it has no round to count the after-plant part over.
    assert [(p["part"], p["rounds_played"]) for p in defence["parts"]] == [
        ("before_plant", [ref(2)]),
        ("after_plant", []),
    ]

    orb = ability_of(stats, "fern", "slow-orb")
    assert [(u["round_number"], u["side"], u["part"]) for u in orb["uses"]] == [(2, "attacker", "before_plant")]
    assert [(s["side"], s["use_count"], s["rounds_played"]) for s in orb["sides"]] == [
        ("attacker", 1, [ref(2)]),
        ("defender", 0, [ref(1)]),
    ]
    # The Replay and Utility agree on every use.
    replayed = [e for number in (1, 2) for e in client.get(f"/games/{GAME}/rounds/{number}").json()["events"]]
    assert sorted((e["at"], e["ability_id"]) for e in replayed if e["kind"] == "cast") == sorted(
        (u["at"], u["ability_id"]) for entry in stats["abilities"] for u in entry["uses"]
    )


def test_filters_narrow_every_count_and_say_what_they_were(starter):
    root, envelopes = starter
    write_feed(root, with_casts(envelopes))
    client = signed_in_client(root)

    attack = get_stats(client, params={"side": "attacker"})
    assert attack["filters"]["side"] == "attacker"
    smoke = ability_of(attack, "kite", "cloudburst")
    assert [s["side"] for s in smoke["sides"]] == ["attacker"] and len(smoke["uses"]) == 2
    assert [(a["player_id"], a["ability_id"]) for a in attack["abilities"]] == [
        ("kite", "cloudburst"),
        ("fern", "slow-orb"),
    ]

    after = get_stats(client, params={"part": "after_plant"})
    smoke = ability_of(after, "kite", "cloudburst")
    assert [(u["round_number"], u["part"]) for u in smoke["uses"]] == [(1, "after_plant")]
    attack_row, defence_row = smoke["sides"]
    # Only the asked part is counted, over the rounds that have it. Round 2 had no plant, so defence has none.
    assert [p["part"] for p in attack_row["parts"]] == ["after_plant"] and attack_row["use_count"] == 1
    assert attack_row["rounds_played"] == [ref(1)]
    assert defence_row["use_count"] == 0 and defence_row["rounds_played"] == []
    assert [(a["player_id"], s["use_count"]) for a in after["abilities"] for s in a["sides"]] == [
        ("kite", 1),
        ("kite", 0),
        ("fern", 0),
        ("fern", 0),
    ]

    assert [a["player_id"] for a in get_stats(client, params={"team_id": "red"})["abilities"]] == ["fern"]
    assert [p["player_id"] for p in get_stats(client, params={"team_id": "red"})["players"]] == ["fern"]
    only = get_stats(
        client, params={"player_id": "kite", "ability": "cloudburst", "side": "defender", "part": "before_plant"}
    )
    assert [(a["player_id"], a["ability_id"], [s["side"] for s in a["sides"]]) for a in only["abilities"]] == [
        ("kite", "cloudburst", ["defender"])
    ]
    assert only["filters"] == {
        "side": "defender",
        "part": "before_plant",
        "team_id": None,
        "player_id": "kite",
        "ability": "cloudburst",
    }
    assert get_stats(client, params={"ability": "nothing"})["abilities"] == []
    assert get_stats(client, params={"team_id": "nobody"})["abilities"] == []
    assert client.get(PATH, params={"side": "left"}).status_code == 422
    assert client.get(PATH, params={"part": "during"}).status_code == 422


def test_a_use_with_no_recorded_position_is_missing_not_zero(starter):
    root, envelopes = starter
    (root / "val/casts.json").unlink()
    for envelope in envelopes:
        if event(envelope)["type"] == "player-used-ability":
            event(envelope)["actor"]["state"] = {}
            event(envelope).pop("seriesState")
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    (use,) = ability_of(stats, "kite", "cloudburst")["uses"]
    assert use["cast_position"] is None and use["position_source"] is None
    # With no position there is no place either, and the place says why.
    assert (use["place"], use["place_status"]) == (None, "no_position")
    assert set(use["missing"]) == {"cast_position", "position_source", "cast_direction", "place"}
    assert use["seconds"] == 9.0 and use["side"] == "attacker"


def test_a_side_the_round_did_not_record_is_missing_and_not_counted_as_a_side(starter):
    root, envelopes = starter

    def forget_blue_side(node):
        if isinstance(node, list):
            for item in node:
                forget_blue_side(item)
        elif isinstance(node, dict):
            if node.get("id") == "blue":
                node.pop("side", None)
            for value in node.values():
                forget_blue_side(value)

    forget_blue_side(envelopes)
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    smoke = ability_of(stats, "kite", "cloudburst")
    (use,) = smoke["uses"]
    assert use["side"] is None and "side" in use["missing"] and use["part"] == "before_plant"
    assert smoke["sides"] == []
    # No use or round can be shown as an attacker one for a team whose side was never recorded.
    unrecorded = ability_of(get_stats(signed_in_client(root), params={"side": "attacker"}), "kite", "cloudburst")
    assert unrecorded["uses"] == [] and unrecorded["sides"] == []


def test_a_reversed_use_is_not_counted(starter):
    root, envelopes = starter
    kite = {"id": "kite", "type": "player"}
    reverse = observation(
        "2026-01-01T12:00:15Z", "player-!used-ability", actor=kite, target={"id": "cloudburst", "type": "ability"}
    )
    index = find_event(envelopes, "player-completed-plantBomb")
    envelopes.insert(index, reverse)
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    smoke = ability_of(stats, "kite", "cloudburst")
    assert smoke["uses"] == [] and smoke["sides"][0]["use_count"] == 0 and smoke["sides"][0]["rounds_used"] == []


def test_a_round_without_a_timeline_is_left_out_and_named(starter):
    root, envelopes = starter
    first = find_event(envelopes, "game-started-round")
    second = find_event(envelopes, "game-started-round", last=True)
    write_feed(root, envelopes[:first] + envelopes[second:])

    stats = get_stats(signed_in_client(root))
    assert stats["excluded_rounds"] == [{"game_id": GAME, "round_number": 1, "reason": "no_timeline", "team_id": None}]
    assert stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [2]}]}
    assert ability_of(stats, "kite", "cloudburst")["sides"][0]["rounds_played"] == [ref(2)]


@pytest.mark.parametrize("membership", ["unknown", "ambiguous"])
def test_a_use_whose_team_cannot_be_verified_is_reported_not_dropped(starter, membership):
    root, envelopes = starter
    if membership == "unknown":
        # Kite never appears in a roster, yet the feed reports the cast.
        for envelope in envelopes:
            for game in event(envelope).get("seriesState", {}).get("games", []):
                for team in game.get("teams", []):
                    if team["id"] == "blue":
                        team.pop("players", None)
    else:
        started = find_event(envelopes, "game-started-round")
        blue, red = event(envelopes[started])["seriesState"]["games"][0]["teams"]
        red["players"].append(deepcopy(blue["players"][0]))
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    assert [e for e in stats["abilities"] if e["uses"]] == []
    assert stats["excluded_uses"] == [
        {
            "game_id": GAME,
            "round_number": 1,
            "at": "2026-01-01T12:00:14Z",
            "player_id": "kite",
            "ability_id": "cloudburst",
            "reason": f"{membership}_team",
        }
    ]
    # The rounds they were in, each once, so a screen can say where the left-out uses were without counting.
    assert stats["excluded_use_rounds"] == [ref(1)]
    fern = get_stats(signed_in_client(root), params={"player_id": "fern"})
    assert fern["excluded_uses"] == [] and fern["excluded_use_rounds"] == []


def test_two_games_are_counted_together_over_both_games_rounds(starter):
    root, envelopes = starter
    alternate = with_casts(deepcopy(envelopes))
    add_second_game(root, envelopes, alternate)
    client = signed_in_client(root)

    params = [("game_id", GAME), ("game_id", SECOND_GAME), ("game_id", GAME)]
    both = get_stats(client, MULTI_PATH, params=params)
    assert both["counted_over"] == {
        "games": [{"game_id": game, "round_numbers": [1, 2]} for game in (GAME, SECOND_GAME)]
    }
    smoke = ability_of(both, "kite", "cloudburst")
    attack = side_of(smoke, "attacker")
    assert attack["rounds_played"] == [ref(1), ref(1, SECOND_GAME)]
    assert attack["rounds_used"] == [ref(1), ref(1, SECOND_GAME)]
    assert attack["use_count"] == 3
    assert [(u["game_id"], u["round_number"]) for u in smoke["uses"]] == [
        (GAME, 1),
        (SECOND_GAME, 1),
        (SECOND_GAME, 1),
        (SECOND_GAME, 2),
    ]
    assert part_of(attack, "after_plant")["rounds_used"] == [ref(1, SECOND_GAME)]
    # One game on its own keeps to its own rounds.
    alone = get_stats(client, f"/games/{SECOND_GAME}/stats/utility")
    assert ability_of(alone, "kite", "cloudburst")["sides"][0]["rounds_played"] == [ref(1, SECOND_GAME)]
    assert [(p["player_id"], p["name"]) for p in both["players"]] == [("kite", "Kite"), ("fern", "Fern")]

    assert client.get(MULTI_PATH).status_code == 422
    assert client.get(MULTI_PATH, params=[*params, ("game_id", "unknown")]).status_code == 404
    assert client.get("/games/unknown/stats/utility").status_code == 404


def test_malformed_player_observations_return_feed_error(starter):
    root, envelopes = starter
    first = event(envelopes[find_event(envelopes, "game-started-round")])
    first["seriesState"]["games"][0]["teams"][0]["players"] = [None]
    write_feed(root, envelopes)

    client = signed_in_client(root)
    for path, params in [(PATH, {}), (MULTI_PATH, {"game_id": GAME})]:
        response = client.get(path, params=params)
        assert response.status_code == 503, path
        assert response.json() == {"detail": "The local match feed could not be read."}


def test_reads_each_game_once_and_combines_outside_the_library_lock(starter, monkeypatch, tmp_path):
    root, envelopes = starter
    add_second_game(root, envelopes, deepcopy(envelopes))
    library = scouter_app.Library(root, tmp_path / "library")
    monkeypatch.setattr(scouter_app, "Library", lambda *_args: library)
    read_ids = []
    # Saved and original games are read through the Library's replay reader.
    read_game = scouter_library.read_game
    count_utility = scouter_app.count_utility

    def tracked_read(entry, **options):
        read_ids.append(entry.game.id)
        return read_game(entry, **options)

    def combine_unlocked(*args, **kwargs):
        assert library.lock.acquire(blocking=False), "the Library lock was held while counting"
        library.lock.release()
        return count_utility(*args, **kwargs)

    monkeypatch.setattr(scouter_library, "read_game", tracked_read)
    monkeypatch.setattr(scouter_app, "count_utility", combine_unlocked)
    client = signed_in_client(root)
    get_stats(client, MULTI_PATH, params={"game_id": [GAME, SECOND_GAME]})
    get_stats(client, MULTI_PATH, params={"game_id": [SECOND_GAME, GAME], "side": "attacker"})
    get_stats(client)
    assert read_ids == [GAME, SECOND_GAME]


def test_removing_and_reimporting_a_game_invalidates_its_uses(pick, tmp_path):
    client = signed_in_client(SAMPLE, library_dir=tmp_path / "added-games")
    assert start(client, pick)["status"] == "done"
    params = {"game_id": [GAME, ADDED]}
    smoke = ability_of(get_stats(client, MULTI_PATH, params=params), "kite", "cloudburst")
    assert len(smoke["uses"]) == 2
    assert client.delete(f"/library/games/{ADDED}").status_code == 204
    assert client.get(MULTI_PATH, params=params).status_code == 404

    feed = pick / "val/practice.json"
    envelopes = json.loads(feed.read_text())
    del envelopes[find_event(envelopes, "player-used-ability")]
    feed.write_text(json.dumps(envelopes))
    assert start(client, pick)["status"] == "done"
    smoke = ability_of(get_stats(client, MULTI_PATH, params=params), "kite", "cloudburst")
    assert [use["game_id"] for use in smoke["uses"]] == [GAME]


# --- Review fixes (C9-65) ---


def round_start_index(envelopes, number):
    starts = [i for i, e in enumerate(envelopes) if event(e)["type"] == "game-started-round"]
    return starts[number - 1]


def strip_players(envelopes, player_id, number, *, drop=None):
    """Remove one player's observations from one round's events. `drop` is a field to remove instead of the player."""
    start = round_start_index(envelopes, number)
    end = round_start_index(envelopes, number + 1) if number < 2 else len(envelopes)

    def walk(node):
        if isinstance(node, dict):
            for key in ("seriesState", "seriesStateDelta"):
                for game in (node.get(key) or {}).get("games", []):
                    for team in game.get("teams", []):
                        if drop:
                            for player in team.get("players", []):
                                if player.get("id") == player_id:
                                    player.pop(drop, None)
                        else:
                            team["players"] = [p for p in team.get("players", []) if p.get("id") != player_id]

    for envelope in envelopes[start:end]:
        walk(event(envelope))


def forget_side_in_round(envelopes, team_id, number):
    """Remove one team's side from one round's events and from that round's result."""
    start = round_start_index(envelopes, number)

    def strip(node, in_round):
        if isinstance(node, list):
            for item in node:
                strip(item, in_round)
        elif isinstance(node, dict):
            if node.get("type") == "round" and "sequenceNumber" in node:
                in_round = node["sequenceNumber"] == number
            if node.get("id") == team_id and in_round:
                node.pop("side", None)
            for value in node.values():
                strip(value, in_round)

    for index, envelope in enumerate(envelopes):
        strip(envelope, index >= start)  # A round result names its own round, whichever event carries it.


def test_an_agent_change_between_games_is_counted_per_agent(starter):
    root, envelopes = starter
    first = with_casts(deepcopy(envelopes))
    second = json.loads(
        json.dumps(with_casts(deepcopy(envelopes))).replace('"Jett"', '"Omen"').replace("cloudburst", "dark-cover")
    )
    index = root / "meta/games.csv"
    header, game = index.read_text().splitlines()
    index.write_text(f"{header}\n{game}\n{game.replace('ascent,1,', 'ascent,2,')}\n")
    write_feed(root, first + second)

    stats = get_stats(signed_in_client(root), MULTI_PATH, params=[("game_id", GAME), ("game_id", SECOND_GAME)])
    assert [(p["player_id"], p["agent"]) for p in stats["players"]] == [
        ("kite", "Jett"),
        ("kite", "Omen"),
        ("fern", "Sage"),
    ]
    assert [(a["player_id"], a["agent"], a["ability_id"]) for a in stats["abilities"]] == [
        ("kite", "Jett", "cloudburst"),
        ("kite", "Omen", "dark-cover"),
        ("fern", "Sage", "slow-orb"),
    ]
    jett, omen = stats["abilities"][:2]
    # Each ability is counted only over the rounds the player had that agent.
    assert [(s["side"], s["rounds_played"]) for s in jett["sides"]] == [
        ("attacker", [ref(1)]),
        ("defender", [ref(2)]),
    ]
    assert [(s["side"], s["rounds_played"]) for s in omen["sides"]] == [
        ("attacker", [ref(1, SECOND_GAME)]),
        ("defender", [ref(2, SECOND_GAME)]),
    ]
    assert {u["game_id"] for u in jett["uses"]} == {GAME} and {u["game_id"] for u in omen["uses"]} == {SECOND_GAME}
    assert {u["agent"] for u in jett["uses"]} == {"Jett"} and {u["agent"] for u in omen["uses"]} == {"Omen"}


def without_plant(envelopes):
    return [e for e in envelopes if event(e)["type"] != "player-completed-plantBomb"]


def test_the_after_plant_count_is_over_the_rounds_that_had_a_plant(starter):
    root, envelopes = starter
    add_second_game(root, with_casts(deepcopy(envelopes)), without_plant(with_casts(deepcopy(envelopes))))
    both = get_stats(signed_in_client(root), MULTI_PATH, params=[("game_id", GAME), ("game_id", SECOND_GAME)])
    attack = side_of(ability_of(both, "kite", "cloudburst"), "attacker")
    # Kite attacked in round 1 of both games; only the first game's round had a plant.
    assert attack["rounds_played"] == [ref(1), ref(1, SECOND_GAME)]
    assert part_of(attack, "before_plant")["rounds_played"] == [ref(1), ref(1, SECOND_GAME)]
    after = part_of(attack, "after_plant")
    assert after["rounds_played"] == [ref(1)] and after["rounds_used"] == [ref(1)]
    defence = side_of(ability_of(both, "kite", "cloudburst"), "defender")
    assert part_of(defence, "after_plant")["rounds_played"] == []
    assert part_of(defence, "before_plant")["rounds_played"] == [ref(2), ref(2, SECOND_GAME)]


def without_freezetime_end(envelopes):
    return [e for e in envelopes if event(e)["type"] != "round-ended-freezetime"]


def test_a_use_says_how_long_after_the_buy_phase_it_happened(starter):
    root, envelopes = starter
    early = cast("2026-01-01T12:00:07Z", "early", at_point={"x": 22, "y": 42})
    insert_before(envelopes, "round-ended-freezetime", [early])
    write_feed(root, envelopes)
    smoke = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")
    # Round 1 began at 12:00:05 and the barriers dropped at 12:00:10. `seconds` keeps the Replay's clock.
    assert [(u["seconds"], u["seconds_after_buy_phase"]) for u in smoke["uses"]] == [(2.0, -3.0), (9.0, 4.0)]
    assert all("seconds_after_buy_phase" not in u["missing"] for u in smoke["uses"])


@pytest.mark.parametrize("how", ["never recorded", "reversed"])
def test_a_buy_phase_end_that_was_not_recorded_is_missing_not_zero(starter, how):
    root, envelopes = starter
    if how == "never recorded":
        envelopes = without_freezetime_end(envelopes)
    else:
        undo = deepcopy(envelopes[find_event(envelopes, "round-ended-freezetime")])
        event(undo)["type"] = "round-!ended-freezetime"
        undo["occurredAt"] = "2026-01-01T12:00:11Z"
        envelopes.insert(find_event(envelopes, "player-used-ability"), undo)
    write_feed(root, envelopes)
    smoke = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")
    (use,) = smoke["uses"]
    assert use["seconds"] == 9.0 and use["seconds_after_buy_phase"] is None
    assert "seconds_after_buy_phase" in use["missing"]


def test_a_round_with_an_unrecorded_side_is_named_and_its_uses_are_filtered_by_side(starter):
    root, envelopes = starter
    forget_side_in_round(with_casts(envelopes), "blue", 2)
    write_feed(root, envelopes)
    client = signed_in_client(root)

    stats = get_stats(client)
    assert stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}
    assert stats["excluded_rounds"] == [{"game_id": GAME, "round_number": 2, "reason": "no_side", "team_id": "blue"}]
    smoke = ability_of(stats, "kite", "cloudburst")
    assert [(u["round_number"], u["side"]) for u in smoke["uses"]] == [(1, "attacker"), (1, "attacker"), (2, None)]
    assert "side" in smoke["uses"][2]["missing"]
    assert [(s["side"], s["rounds_played"]) for s in smoke["sides"]] == [("attacker", [ref(1)])]

    # A use with no side is in no side's count, so a side filter never picks it up.
    defence = ability_of(get_stats(client, params={"side": "defender"}), "kite", "cloudburst")
    assert defence["uses"] == [] and defence["sides"] == []
    attack = ability_of(get_stats(client, params={"side": "attacker"}), "kite", "cloudburst")
    assert [(u["round_number"], u["side"]) for u in attack["uses"]] == [(1, "attacker"), (1, "attacker")]
    assert [s["use_count"] for s in attack["sides"]] == [2]
    # The other team's rounds are not affected, and the exclusion follows the team filter.
    assert [(s["side"], s["rounds_played"]) for s in ability_of(stats, "fern", "slow-orb")["sides"]] == [
        ("attacker", [ref(2)]),
        ("defender", [ref(1)]),
    ]
    assert get_stats(client, params={"team_id": "red"})["excluded_rounds"] == []
    assert get_stats(client, params={"team_id": "blue"})["excluded_rounds"] == stats["excluded_rounds"]


@pytest.mark.parametrize("unrecorded", [[1], [1, 2]])
def test_a_round_with_no_inventory_is_named_so_a_missing_ability_is_unknown_not_zero(starter, unrecorded):
    root, envelopes = starter
    for number in unrecorded:
        strip_players(envelopes, "fern", number, drop="abilities")
    write_feed(root, envelopes)
    client = signed_in_client(root)
    stats = get_stats(client)

    fern = [p for p in stats["players"] if p["player_id"] == "fern"]
    assert [p["rounds_without_inventory"] for p in fern] == [[ref(n) for n in unrecorded]]
    assert [p["rounds_without_inventory"] for p in stats["players"] if p["player_id"] == "kite"] == [[]]
    rows = [a for a in stats["abilities"] if a["player_id"] == "fern"]
    # Held in a recorded round: there is a row. Never recorded in any round: no row, and the player lists why.
    assert len(rows) == (1 if unrecorded == [1] else 0)
    attack = get_stats(client, params={"side": "attacker"})
    assert [p["rounds_without_inventory"] for p in attack["players"] if p["player_id"] == "fern"] == [
        [ref(2)] if 2 in unrecorded else []
    ]


def test_a_player_on_two_teams_in_a_game_is_ambiguous_for_the_whole_game(starter):
    root, envelopes = starter
    with_casts(envelopes)
    # Kite is also listed for red, but only in round 1. As in Duels, that makes Kite ambiguous for the whole game.
    started = find_event(envelopes, "game-started-round")
    blue, red = event(envelopes[started])["seriesState"]["games"][0]["teams"]
    red["players"].append(deepcopy(blue["players"][0]))
    write_feed(root, envelopes)

    stats = get_stats(signed_in_client(root))
    assert [e for e in stats["abilities"] if e["player_id"] == "kite"] == []
    assert [p["player_id"] for p in stats["players"]] == ["fern"]
    assert [(u["round_number"], u["reason"]) for u in stats["excluded_uses"]] == [
        (1, "ambiguous_team"),
        (1, "ambiguous_team"),
        (2, "ambiguous_team"),
    ]
    assert stats["excluded_use_rounds"] == [ref(1), ref(2)]


def test_a_cast_is_before_or_after_the_plant_by_its_exact_time(starter):
    root, envelopes = starter
    # Round 1 began at 12:00:05 and the plant completed at 12:00:22, which is 17 s. 16.9996 s rounds to 17.0 in the
    # response, but it is still before the plant.
    just_before = cast("2026-01-01T12:00:21.9996Z", "just-before", at_point={"x": 22, "y": 42})
    exactly = cast("2026-01-01T12:00:22Z", "exactly", at_point={"x": 23, "y": 43})
    insert_before(envelopes, "player-completed-plantBomb", [just_before, exactly])
    write_feed(root, envelopes)

    smoke = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")
    assert [(u["seconds"], u["part"]) for u in smoke["uses"]] == [
        (9.0, "before_plant"),
        (17.0, "before_plant"),
        (17.0, "after_plant"),
    ]


# --- Junie round 1 fixes (C9-65) ---


def test_a_cast_is_not_an_inventory_so_the_round_stays_without_one(starter):
    root, envelopes = starter
    # Fern's inventory is not recorded in round 2, where she casts an ability she was not seen holding in round 1.
    barrier = cast("2026-01-01T12:01:41Z", "barrier", player="fern", ability="barrier", at_point={"x": 81, "y": 36})
    insert_before(envelopes, "player-killed-player", [barrier])
    strip_players(envelopes, "fern", 2, drop="abilities")
    write_feed(root, envelopes)
    client = signed_in_client(root)
    stats = get_stats(client)

    # The charges the cast reports are not her inventory, so the slow orb's "0 on attack" must come with a warning.
    assert [p["rounds_without_inventory"] for p in stats["players"] if p["player_id"] == "fern"] == [[ref(2)]]
    orb = ability_of(stats, "fern", "slow-orb")
    assert [(s["side"], s["rounds_played"], s["use_count"]) for s in orb["sides"]] == [
        ("attacker", [ref(2)], 0),
        ("defender", [ref(1)], 0),
    ]
    assert [(u["round_number"], u["side"]) for u in ability_of(stats, "fern", "barrier")["uses"]] == [(2, "attacker")]
    # Round 2 had no plant, so it is not one of the rounds an after-plant count is over.
    after = get_stats(client, params={"part": "after_plant"})
    assert [p["rounds_without_inventory"] for p in after["players"] if p["player_id"] == "fern"] == [[]]


def test_with_a_part_filter_the_side_is_counted_over_the_rounds_that_have_that_part(starter):
    root, envelopes = starter
    add_second_game(root, with_casts(deepcopy(envelopes)), without_plant(with_casts(deepcopy(envelopes))))
    params = [("game_id", GAME), ("game_id", SECOND_GAME), ("part", "after_plant")]
    smoke = ability_of(get_stats(signed_in_client(root), MULTI_PATH, params=params), "kite", "cloudburst")
    # Kite attacked in round 1 of both games and used it after the plant in the first. Only that round had a plant,
    # so the side says "1 of 1", as the after-plant part does, and not "1 of 2".
    attack = side_of(smoke, "attacker")
    assert (attack["rounds_played"], attack["rounds_used"], attack["use_count"]) == ([ref(1)], [ref(1)], 1)
    assert attack["parts"] == [
        {"part": "after_plant", "rounds_played": [ref(1)], "use_count": 1, "rounds_used": [ref(1)]}
    ]
    # Kite played defence, but neither defence round had a plant: there is no round to count over, which is not zero.
    defence = side_of(smoke, "defender")
    assert (defence["rounds_played"], defence["rounds_used"], defence["use_count"]) == ([], [], 0)


def test_a_cast_in_a_round_the_player_was_not_seen_in_uses_their_team_for_the_game(starter):
    root, envelopes = starter
    with_casts(envelopes)
    # Kite has no player observation in round 2 and the cast names no team, but Kite played for blue in round 1.
    strip_players(envelopes, "kite", 2)
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))

    assert stats["excluded_uses"] == []
    smoke = ability_of(stats, "kite", "cloudburst")
    assert [(u["round_number"], u["team_id"], u["agent"], u["side"]) for u in smoke["uses"]][-1] == (
        2,
        "blue",
        "Jett",
        "defender",
    )
    # The cast shows Kite played round 2, with no inventory recorded there.
    defence = side_of(smoke, "defender")
    assert (defence["rounds_played"], defence["rounds_used"], defence["use_count"]) == ([ref(2)], [ref(2)], 1)
    assert [(p["player_id"], p["agent"], p["rounds_without_inventory"]) for p in stats["players"]] == [
        ("kite", "Jett", [ref(2)]),
        ("fern", "Sage", []),
    ]


# --- Junie round 2 fixes (C9-65) ---


def fern_report(report):
    return {"games": [{"id": "ascent", "teams": [{"id": "red", "players": [{"id": "fern", **report}]}]}]}


@pytest.mark.parametrize("carried_in", ["seriesStateDelta", "seriesState"])
def test_a_charge_change_is_not_an_inventory(starter, carried_in):
    root, envelopes = starter
    # Fern's full inventory is not recorded in round 2. Her cast reports only the cast ability's charges, as a
    # one-charge decrease or as the new count of a partial state.
    strip_players(envelopes, "fern", 2, drop="abilities")
    barrier = cast("2026-01-01T12:01:41Z", "barrier", player="fern", ability="barrier", at_point={"x": 81, "y": 36})
    charges = -1 if carried_in == "seriesStateDelta" else 0
    event(barrier)[carried_in] = fern_report({"abilities": [{"id": "barrier", "charges": charges}]})
    insert_before(envelopes, "player-killed-player", [barrier])
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))

    # The slow orb, known from round 1, has no use on attack. That zero must come with the missing inventory.
    assert [p["rounds_without_inventory"] for p in stats["players"] if p["player_id"] == "fern"] == [[ref(2)]]
    assert [(u["round_number"], u["side"]) for u in ability_of(stats, "fern", "barrier")["uses"]] == [(2, "attacker")]


def remove_events(envelopes, kind, number):
    start = round_start_index(envelopes, number)
    end = round_start_index(envelopes, number + 1) if number < 2 else len(envelopes)
    envelopes[start:end] = [e for e in envelopes[start:end] if event(e)["type"] != kind]


@pytest.mark.parametrize(
    ("player", "number", "removed", "side"),
    [
        ("fern", 2, None, "attacker"),  # Fern's kill of Kite.
        ("kite", 2, None, "defender"),  # Kite is the one killed.
        ("kite", 1, "player-used-ability", "attacker"),  # Kite plants the spike.
    ],
)
def test_any_action_by_a_player_shows_they_played_the_round(starter, player, number, removed, side):
    root, envelopes = starter
    strip_players(envelopes, player, number)
    if removed:
        remove_events(envelopes, removed, number)
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))

    (entry,) = [p for p in stats["players"] if p["player_id"] == player]
    assert entry["rounds_without_inventory"] == [ref(number)]
    ability = ability_of(stats, player, {"kite": "cloudburst", "fern": "slow-orb"}[player])
    assert ref(number) in side_of(ability, side)["rounds_played"]


def test_a_player_with_no_observation_and_no_action_did_not_play_the_round(starter):
    root, envelopes = starter
    strip_players(envelopes, "fern", 2)
    remove_events(envelopes, "player-killed-player", 2)
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))
    orb = ability_of(stats, "fern", "slow-orb")
    # Nothing shows Fern in round 2, so she did not play it and the attack side has no row for her.
    assert [(s["side"], s["rounds_played"]) for s in orb["sides"]] == [("defender", [ref(1)])]
    assert [p["rounds_without_inventory"] for p in stats["players"] if p["player_id"] == "fern"] == [[]]
    smoke = ability_of(stats, "kite", "cloudburst")
    assert [(s["side"], s["rounds_played"]) for s in smoke["sides"]] == [("attacker", [ref(1)]), ("defender", [ref(2)])]
    assert stats["counted_over"] == {"games": [{"game_id": GAME, "round_numbers": [1, 2]}]}


def test_a_round_whose_observations_do_not_name_the_agent_uses_the_agent_of_the_game(starter):
    root, envelopes = starter
    with_casts(envelopes)
    # Round 2 records Kite's team and inventory, but neither the agent nor the name.
    strip_players(envelopes, "kite", 2, drop="character")
    strip_players(envelopes, "kite", 2, drop="name")
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))

    assert [(p["player_id"], p["name"], p["agent"]) for p in stats["players"]] == [
        ("kite", "Kite", "Jett"),
        ("fern", "Fern", "Sage"),
    ]
    smoke = ability_of(stats, "kite", "cloudburst")
    assert [(u["round_number"], u["agent"]) for u in smoke["uses"]] == [(1, "Jett"), (1, "Jett"), (2, "Jett")]
    assert [(s["side"], s["rounds_played"]) for s in smoke["sides"]] == [("attacker", [ref(1)]), ("defender", [ref(2)])]


def fern_only_on_both_teams(envelopes):
    """Fern appears in one snapshot only, the start of round 2, listed for blue and for red."""
    for number in (1, 2):
        strip_players(envelopes, "fern", number)
    orb = {"id": "slow-orb", "charges": 1}
    fern = {"id": "fern", "name": "Fern", "character": {"name": "Sage"}, "abilities": [orb]}
    for team in event(envelopes[round_start_index(envelopes, 2)])["seriesState"]["games"][0]["teams"]:
        team["players"].append(deepcopy(fern))


def test_a_player_on_both_teams_in_one_snapshot_is_ambiguous(starter):
    root, envelopes = starter
    with_casts(envelopes)
    fern_only_on_both_teams(envelopes)
    write_feed(root, envelopes)
    stats = get_stats(signed_in_client(root))

    assert [p["player_id"] for p in stats["players"]] == ["kite"]
    assert [a for a in stats["abilities"] if a["player_id"] == "fern"] == []
    assert [(u["player_id"], u["round_number"], u["reason"]) for u in stats["excluded_uses"]] == [
        ("fern", 2, "ambiguous_team")
    ]


# --- Junie round 1 fixes (C9-49) ---


def test_a_round_with_no_inventory_and_no_use_is_not_known_not_unused(starter):
    root, envelopes = starter
    # Fern held the slow orb in round 1 and did not use it. Her inventory is not recorded in round 2, where she casts
    # only her barrier, so whether she used the orb in round 2 is not known.
    barrier = cast("2026-01-01T12:01:41Z", "barrier", player="fern", ability="barrier", at_point={"x": 81, "y": 36})
    insert_before(envelopes, "player-killed-player", [barrier])
    strip_players(envelopes, "fern", 2, drop="abilities")
    write_feed(root, envelopes)
    client = signed_in_client(root)
    stats = get_stats(client)

    orb = ability_of(stats, "fern", "slow-orb")["overall"]
    assert (orb["rounds_played"], orb["rounds_used"], orb["rounds_unknown"]) == ([ref(1), ref(2)], [], [ref(2)])
    # A round with a use is known even without an inventory.
    used = ability_of(stats, "fern", "barrier")["overall"]
    assert (used["rounds_used"], used["rounds_unknown"]) == ([ref(2)], [])
    # Kite's inventory is recorded in every round.
    assert ability_of(stats, "kite", "cloudburst")["overall"]["rounds_unknown"] == []
    # The rounds not known follow the side filter, as the rounds played do.
    defence = ability_of(get_stats(client, params={"side": "defender"}), "fern", "slow-orb")["overall"]
    assert (defence["rounds_played"], defence["rounds_unknown"]) == ([ref(1)], [])


def test_the_usual_time_of_uses_before_the_barriers_drop_keeps_its_bounds():
    # Four casts in the buy phase: the middle half is the 1st to the 3rd, widened to whole five-second steps.
    assert usual_time([-20.0, -15.0, -10.0, -5.0]) == UsualTime(
        from_seconds=-20, to_seconds=-10, covers="middle_half", uses_timed=4, uses_in_range=3
    )
    assert usual_time([-12.0, 3.0, None]) == UsualTime(
        from_seconds=-15, to_seconds=5, covers="all", uses_timed=2, uses_in_range=2
    )


@pytest.mark.parametrize(
    "quality,view,expected",
    [
        ("ok", {"x": 0.6, "y": -0.8, "z": 0}, {"x": 0.6, "y": -0.8}),
        ("gap_exceeded", {"x": 0, "y": 1}, None),
        ("missing_after", {"x": 1, "y": 0}, None),
        ("ok", {"x": 0, "y": 0, "z": 1}, None),
        ("ok", {"x": "NaN", "y": 1}, None),
        ("ok", None, None),
    ],
)
def test_utility_and_replay_share_only_reliable_cast_aim(starter, quality, view, expected):
    root, envelopes = starter
    write_feed(root, envelopes)
    path = root / "val/casts.json"
    casts = json.loads(path.read_text())
    casts[0]["quality"] = quality
    casts[0]["interpolated"].update(view=view, velocity={"x": 1, "y": 0})
    path.write_text(json.dumps(casts))
    client = signed_in_client(root)
    replay = client.get(f"/games/{GAME}/rounds/1").json()["events"][0]
    use = ability_of(get_stats(client), "kite", "cloudburst")["uses"][0]
    assert replay["cast_direction"] == use["cast_direction"] == expected
    assert ("cast_direction" in use["missing"]) is (expected is None)


@pytest.mark.parametrize("position", [{"x": 31, "y": 42}, None])
def test_plant_filter_never_turns_a_screen_activation_into_a_deployment(starter, position):
    root, envelopes = starter
    insert_before(
        envelopes,
        "player-completed-plantBomb",
        [cast("2026-01-01T12:00:16Z", "deploy", ability="toxic-screen", at_point=position)],
    )
    insert_before(
        envelopes,
        "player-completed-explodeBomb",
        [cast("2026-01-01T12:00:30Z", "activate", ability="toxic-screen", at_point={"x": 50, "y": 80})],
    )
    write_feed(root, envelopes)
    client = signed_in_client(root)
    uses = ability_of(get_stats(client), "kite", "toxic-screen")["uses"]
    assert [use["screen_deploy"] for use in uses] == [position is not None, False]
    after = get_stats(client, params={"part": "after_plant"})
    assert ability_of(after, "kite", "toxic-screen")["uses"] == [uses[1]]


def test_a_screen_already_spent_before_the_first_recorded_use_has_no_deployment(starter):
    root, envelopes = starter
    insert_before(
        envelopes,
        "player-completed-plantBomb",
        [
            observation(
                "2026-01-01T12:00:15Z",
                "player-updated-player",
                state={"abilities": [{"id": "toxic-screen", "charges": 0}]},
            ),
            cast("2026-01-01T12:00:16Z", "activate", ability="toxic-screen", at_point={"x": 31, "y": 42}),
        ],
    )
    write_feed(root, envelopes)
    (use,) = ability_of(get_stats(signed_in_client(root)), "kite", "toxic-screen")["uses"]
    assert not use["screen_deploy"]


@pytest.mark.parametrize(
    "order, expected",
    [
        (["spent", "cast"], False),
        (["ready", "cast", "spent"], True),
        (["cast", "spent"], True),
        (["cast", "undo", "cast"], True),
        (["cast", "undo", "spent", "cast"], False),
    ],
)
def test_replay_and_utility_read_screen_inventory_in_feed_order_at_one_timestamp(starter, order, expected):
    root, envelopes = starter
    at = "2026-01-01T12:00:16Z"
    events = []
    for index, kind in enumerate(order):
        if kind in ("ready", "spent"):
            state = {"abilities": [{"id": "toxic-screen", "charges": int(kind == "ready")}]}
            events.append(event(observation(at, "player-updated-player", state=state)))
        elif kind == "undo":
            events.append(
                {
                    "type": "player-!used-ability",
                    "actor": {"id": "kite", "type": "player"},
                    "target": {"id": "toxic-screen", "type": "ability"},
                }
            )
        else:
            events.append(event(cast(at, f"use-{index}", ability="toxic-screen", at_point={"x": 31, "y": 42})))
    insert_before(envelopes, "player-completed-plantBomb", [{"occurredAt": at, "events": events}])
    write_feed(root, envelopes)
    client = signed_in_client(root)
    (use,) = ability_of(get_stats(client), "kite", "toxic-screen")["uses"]
    assert use["screen_deploy"] is expected
    timeline = client.get(f"/games/{GAME}/rounds/1").json()
    (screen,) = [e for e in timeline["events"] if e.get("ability_id") == "toxic-screen"]
    assert screen["screen_deploy"] is expected


def test_agent_and_ability_spellings_share_one_count(starter):
    root, feed = starter
    for envelope in feed[8:10]:
        kite = event(envelope)["seriesState"]["games"][0]["teams"][0]["players"][0]
        kite["character"] = {"id": "add6443a-41bd-e414-f6ad-e58d267f4e95"}
    event(feed[4])["target"]["id"] = "Cloudburst"
    write_feed(root, feed)
    client = signed_in_client(root)
    for params in ({"player_id": "kite"}, {"ability": "CLOUD_BURST"}):
        stats = get_stats(client, params=params)
        (smoke,) = [row for row in stats["abilities"] if row["ability_id"].lower() == "cloudburst"]
        assert smoke["agent"] == "Jett"
        assert smoke["overall"]["rounds_played"] == [ref(1), ref(2)]
        assert smoke["overall"]["rounds_used"] == [ref(1)]


@pytest.mark.parametrize("bad", [{}, {"bad": True}, [{}]])
def test_unreadable_inventory_does_not_prove_an_unused_ability(starter, bad):
    root, feed = starter
    for envelope in feed[8:10]:
        event(envelope)["seriesState"]["games"][0]["teams"][0]["players"][0]["abilities"] = bad
    write_feed(root, feed)
    stats = get_stats(signed_in_client(root), params={"side": "defender"})
    assert ability_of(stats, "kite", "cloudburst")["overall"]["rounds_unknown"] == [ref(2)]


def test_five_seconds_after_drop_stays_on_the_boundary(starter):
    root, feed = starter
    feed[3]["occurredAt"] = "2026-01-01T12:00:10.001Z"
    feed[4]["occurredAt"] = "2026-01-01T12:00:15.001Z"
    write_feed(root, feed)
    smoke = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")
    time = smoke["overall"]["usual_time"]
    assert time["from_seconds"] == time["to_seconds"] == 5
