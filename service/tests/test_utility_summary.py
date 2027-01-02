"""The Utility screen's summaries: the usual time, the nearest named place and the count the screen shows.

Only the bundled invented drill, variations of it and invented points are used.
"""

import json

import pytest
from auth_helpers import signed_in_client
from test_service import starter as starter
from test_service import write_feed
from test_utility import PATH, ability_of, cast, get_stats, insert_before, ref, with_casts, without_freezetime_end

from scouter.catalog import SAMPLE
from scouter.models import Position
from scouter.places import NAME_FIXES, PLACE_RADIUS, MapPlace, nearest_place, place_name, places_for_map
from scouter.utility import usual_time

# --- The usual time -------------------------------------------------------------------------------------------------


def test_no_timed_use_has_no_usual_time():
    assert usual_time([]) is None
    assert usual_time([None, None]) is None


def test_a_few_uses_give_the_range_of_all_of_them_on_five_second_steps():
    summary = usual_time([4.0, None])
    assert summary.model_dump() == {
        "from_seconds": 0,
        "to_seconds": 5,
        "covers": "all",
        "uses_timed": 1,
        "uses_in_range": 1,
    }
    three = usual_time([2.0, 9.5, 12.0])
    assert (three.from_seconds, three.to_seconds, three.covers, three.uses_in_range) == (0, 15, "all", 3)


def test_four_or_more_uses_give_the_middle_half():
    # Nearest rank: the 25th percentile of eight uses is the 2nd (7), the 75th is the 6th (41).
    summary = usual_time([95, 3, 12, 41, 7, 18, 40, 90])
    assert (summary.from_seconds, summary.to_seconds, summary.covers) == (5, 45, "middle_half")
    assert (summary.uses_timed, summary.uses_in_range) == (8, 5)


def test_a_bound_on_a_five_second_step_stays_on_it():
    summary = usual_time([5.0, 5.0])
    assert (summary.from_seconds, summary.to_seconds) == (5, 5)


def test_uses_before_the_barriers_drop_keep_their_negative_time():
    summary = usual_time([-3.0, -0.5])
    assert (summary.from_seconds, summary.to_seconds) == (-5, 0)


def test_the_usual_time_is_read_from_unrounded_times():
    # 4.9996 rounds to 5.0 in the response; the bound must come from the recorded time, which is below 5.
    assert usual_time([4.9996]).to_seconds == 5
    assert usual_time([5.0004]).to_seconds == 10


# --- The nearest named place ----------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("region", "super_region", "name"),
    [
        ("Site", "A", "A Site"),
        ("Spawn", "Attacker Side", "Attacker Side Spawn"),
        ("Mid", "Mid", "Mid"),
        ("Top", "", "Top"),
        ("", "Mid", "Mid"),
    ],
)
def test_a_place_is_named_as_the_map_names_it(region, super_region, name):
    # The same rule as the map's own labels (web/src/map/callouts.ts).
    assert place_name(region, super_region) == name


PLACES = [MapPlace(name="A Site", x=0, y=0), MapPlace(name="B Site", x=4000, y=0)]


def test_a_use_is_named_by_the_nearest_named_place():
    assert nearest_place(PLACES, Position(x=100, y=50)) == ("A Site", "named")
    assert nearest_place(PLACES, Position(x=3000, y=0)) == ("B Site", "named")


def test_a_use_far_from_every_named_place_is_elsewhere():
    assert nearest_place(PLACES, Position(x=0, y=PLACE_RADIUS)) == ("A Site", "named")
    assert nearest_place(PLACES, Position(x=0, y=PLACE_RADIUS + 0.1)) == (None, "elsewhere")


def test_a_use_with_no_position_or_on_a_map_with_no_named_places_says_which():
    assert nearest_place(PLACES, None) == (None, "no_position")
    assert nearest_place([], Position(x=0, y=0)) == (None, "no_named_places")
    # With neither, the use is not on the map at all, so the missing position is what a screen says.
    assert nearest_place([], None) == (None, "no_position")


def test_the_named_places_come_from_the_maps_own_data():
    ascent = places_for_map("Ascent")
    assert {"A Site", "B Site", "Attacker Side Spawn", "Mid Top"} <= {place.name for place in ascent}
    assert places_for_map(" ascent ") == ascent
    assert places_for_map("Nowhere") == [] and places_for_map(None) == []


# --- The response ---------------------------------------------------------------------------------------------------


def test_each_sample_use_names_its_nearest_place_and_how_it_was_found():
    stats = get_stats(signed_in_client(SAMPLE))
    (use,) = ability_of(stats, "kite", "cloudburst")["uses"]
    assert (use["place"], use["place_status"]) == ("Attacker Side Spawn", "named")
    assert set(use["missing"]) == {"cast_direction"}
    assert stats["place_rule"]["radius"] == PLACE_RADIUS
    assert "nearest named place" in stats["place_rule"]["summary"]
    assert "not where it landed" in stats["place_rule"]["summary"]


def test_a_place_that_is_not_named_says_why(starter):
    root, envelopes = starter
    (root / "val/casts.json").unlink()
    insert_before(
        envelopes,
        "player-killed-player",
        [
            cast("2026-01-01T12:01:40Z", "far", at_point={"x": 90000, "y": 90000}),
            cast("2026-01-01T12:01:41Z", "nowhere"),
        ],
    )
    write_feed(root, envelopes)
    uses = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")["uses"]
    assert [(u["place"], u["place_status"]) for u in uses] == [
        ("Attacker Side Spawn", "named"),
        (None, "elsewhere"),
        (None, "no_position"),
    ]
    assert "place" in uses[1]["missing"] and "place" in uses[2]["missing"]


def test_overall_counts_every_side_over_every_round_played(starter):
    root, envelopes = starter
    write_feed(root, with_casts(envelopes))
    smoke = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")
    overall = smoke["overall"]
    assert (overall["rounds_played"], overall["rounds_used"], overall["use_count"]) == (
        [ref(1), ref(2)],
        [ref(1), ref(2)],
        3,
    )
    # Times after the barriers dropped: 4, 20 and 5 seconds. Three uses give the range of all of them.
    assert overall["usual_time"] == {
        "from_seconds": 0,
        "to_seconds": 20,
        "covers": "all",
        "uses_timed": 3,
        "uses_in_range": 3,
    }
    assert overall["uses_untimed"] == 0
    assert overall["places"] == [
        {"place": "Attacker Side Spawn", "status": "named", "use_count": 3, "rounds_used": [ref(1), ref(2)]}
    ]
    assert [(p["part"], p["rounds_played"], p["use_count"]) for p in overall["parts"]] == [
        ("before_plant", [ref(1), ref(2)], 2),
        ("after_plant", [ref(1)], 1),
    ]


def test_overall_follows_the_side_and_part_filters(starter):
    root, envelopes = starter
    write_feed(root, with_casts(envelopes))
    client = signed_in_client(root)

    defence = ability_of(get_stats(client, params={"side": "defender"}), "kite", "cloudburst")["overall"]
    assert (defence["rounds_played"], defence["rounds_used"], defence["use_count"]) == ([ref(2)], [ref(2)], 1)

    # After the plant is counted over the rounds with a plant (D-033): round 1 only.
    after = ability_of(get_stats(client, params={"part": "after_plant"}), "kite", "cloudburst")["overall"]
    assert (after["rounds_played"], after["rounds_used"], after["use_count"]) == ([ref(1)], [ref(1)], 1)
    assert [p["part"] for p in after["parts"]] == ["after_plant"]
    assert after["usual_time"]["from_seconds"] == 20

    # An ability held and never cast has a real zero over the rounds it was held, and no time or place.
    orb = ability_of(get_stats(client, params={"side": "defender"}), "fern", "slow-orb")["overall"]
    assert (orb["rounds_played"], orb["rounds_used"], orb["use_count"]) == ([ref(1)], [], 0)
    assert orb["usual_time"] is None and orb["places"] == [] and orb["uses_untimed"] == 0


def test_overall_counts_the_uses_with_no_time_even_when_none_has_one(starter):
    root, envelopes = starter
    # No round recorded when the barriers dropped, so no use has a time after them.
    write_feed(root, without_freezetime_end(with_casts(envelopes)))
    overall = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")["overall"]
    assert overall["usual_time"] is None
    assert (overall["use_count"], overall["uses_untimed"]) == (3, 3)


def test_places_are_ordered_by_rounds_with_elsewhere_and_unknown_last(starter):
    root, envelopes = starter
    (root / "val/casts.json").unlink()
    insert_before(
        envelopes,
        "player-killed-player",
        [
            cast("2026-01-01T12:01:39Z", "nowhere"),
            cast("2026-01-01T12:01:40Z", "far", at_point={"x": 90000, "y": 90000}),
        ],
    )
    write_feed(root, envelopes)
    overall = ability_of(get_stats(signed_in_client(root)), "kite", "cloudburst")["overall"]
    assert [(p["place"], p["status"], p["rounds_used"]) for p in overall["places"]] == [
        ("Attacker Side Spawn", "named", [ref(1)]),
        (None, "elsewhere", [ref(2)]),
        (None, "no_position", [ref(2)]),
    ]


def test_the_contract_has_the_new_fields():
    schemas = signed_in_client(SAMPLE).app.openapi()["components"]["schemas"]
    assert {"place", "place_status"} <= schemas["AbilityUse"]["properties"].keys()
    assert "overall" in schemas["UtilityAbility"]["required"]
    assert {"usual_time", "uses_untimed", "places"} <= set(schemas["UtilityCount"]["required"])
    assert "excluded_use_rounds" in schemas["UtilityStats"]["required"]
    assert set(schemas["PlaceStatus"]["enum"]) == {"named", "elsewhere", "no_position", "no_named_places"}
    assert PATH.endswith("/stats/utility")


def test_the_names_the_public_data_has_off_the_map_are_in_their_rooms():
    fixes = json.loads(NAME_FIXES.read_text())
    assert fixes
    for fix in fixes:
        name = place_name(fix["region"], fix["superRegion"])
        (place,) = [place for place in places_for_map(fix["map"]) if place.name == name]
        assert {"x": place.x, "y": place.y} == fix["to"], (fix["map"], name)
    # So a use in Summit's attacker spawn is there, not elsewhere.
    assert nearest_place(places_for_map("Summit"), Position(x=1100, y=5600)) == ("Attacker Side Spawn", "named")
