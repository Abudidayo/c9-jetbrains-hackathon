"""What the app shows for a checked fact, on the invented sample."""

from functools import cache

import pytest
from test_harness_answer import CASES, scripted

from scouter.harness.ability_count import CastMention
from scouter.harness.count import DuelEvent, DuelRow
from scouter.harness.draft import Option
from scouter.harness.results import RoundSet, Sample
from scouter.harness.show import Mark, RoundTick, draw_on_map, jump_to_round, our_side, place_named, plan_marks, side_of
from scouter.models import Position, RoundRef
from scouter.places import places_for_map


@cache
def shown(case):
    answer, _ = scripted(CASES[case])
    return answer


@pytest.mark.parametrize(
    ("case", "fact", "kind", "picked"),
    [
        ("example-1", 0, "heat_map", {"side": "defender", "part": "before_plant", "kind": "positions", "rounds": None}),
        ("example-1", 1, "utility_map", {"player_id": "juno", "ability_id": "turret", "place": "named:B Site"}),
        ("defense-eco", 0, "heat_map", {"side": "defender", "rounds": [4, 9]}),
        ("one-player", 0, "heat_map", {"player_id": "pell", "kind": "kills"}),
        ("won-rounds", 0, "heat_map", {"team_id": "blue", "side": "attacker", "rounds": [3, 4, 6, 8, 11]}),
    ],
)
def test_open_view_sets_the_panels_filters(case, fact, kind, picked):
    view = shown(case).claims[fact].view
    assert view.kind == kind
    choice = view.heatmap if kind == "heat_map" else view.utility
    assert {key: getattr(choice, key) for key in picked} == picked


def test_open_view_for_duels_economy_replay_and_the_chat():
    duel = shown("matchup").claims[0].view
    assert (duel.kind, duel.row_player_id, duel.col_player_id) == ("duel", "kite", "juno")
    assert shown("gun-held-on-attack").claims[0].view.kind == "economy_chart"
    plant = shown("plants-by-site").claims[0]
    first = next(tick for tick in plant.ticks if tick.found)
    assert (plant.view.kind, plant.view.round_number) == ("replay_map", first.round_number)
    assert plant.view.seconds == first.seconds > 0
    for case in ("ability-order", "gun-kills-by-player"):
        claim = shown(case).claims[0]
        assert claim.opens_in == "chat"
        assert claim.view is None
        assert claim.marks == []


@pytest.mark.parametrize("case", [name for name, entry in CASES.items() if entry["expected_answer"]["facts"]])
def test_ticks_are_the_rounds_counted_and_the_rounds_named(case):
    for claim in shown(case).claims:
        assert len(claim.ticks) == claim.out_of
        found = [(tick.game_id, tick.round_number) for tick in claim.ticks if tick.found]
        # A count of zero cites every round it checked, and the fact happened in none of them.
        assert found == ([(ref.game_id, ref.round_number) for ref in claim.rounds] if claim.count else [])


def test_a_heat_fact_opens_at_the_first_moment_it_counts():
    claim = shown("kills-by-place").claims[0]
    assert all(tick.seconds and tick.seconds > 0 for tick in claim.ticks if tick.found)
    assert all(tick.seconds is None for tick in claim.ticks if not tick.found)


def test_an_ability_is_drawn_only_where_the_player_stood():
    stood, elsewhere = Position(x=100, y=200), Position(x=900, y=900)
    use = CastMention(
        game_id="invented",
        round_number=1,
        seconds=40,
        seconds_after_buy_phase=10,
        player_id="juno",
        area=None,
        facing=None,
        cast_position=stood,
        cast_direction=None,
    )
    drawn = Mark(shows="cast", kind="Text", points=[stood], label="Killjoy: Turret")
    assert draw_on_map([drawn], [use]) == [drawn]
    with pytest.raises(ValueError, match="only be drawn where the player stood"):
        draw_on_map([drawn.model_copy(update={"points": [elsewhere]})], [use])
    with pytest.raises(ValueError, match="only be drawn where the player stood"):
        draw_on_map([drawn])


def test_an_option_is_a_plan_into_the_place_the_answer_is_about():
    answer = shown("example-1")
    site = next(place for place in places_for_map("ascent") if place.name == "B Site")
    main = next(place for place in places_for_map("ascent") if place.name == "B Main")
    for option in answer.options:
        arrow, text = option.plan
        assert {arrow.shows, text.shows} == {"plan"}
        assert arrow.points == [Position(x=main.x, y=main.y), Position(x=site.x, y=site.y)]
        assert text.label == f"Plan: {option.agent}, {option.ability}"


def test_an_option_with_no_place_has_no_plan():
    option = Option(agent="Fade", ability="Haunt", text="Haunt can reveal them.")
    assert plan_marks(option, None, places_for_map("ascent"), "attacker") == []


@pytest.mark.parametrize(
    ("map_name", "area", "side", "start"),
    [
        ("ascent", "B Site", "attacker", "B Main"),
        ("ascent", "B Main", "attacker", "B Lobby"),
        ("ascent", "B Site", "defender", "Mid Market"),
        # The nearest place to these sites is where the defenders stand.
        ("split", "A Site", "attacker", "A Main"),
        ("split", "B Site", "attacker", "B Garage"),
        ("haven", "B Site", "attacker", "Mid Courtyard"),
        ("haven", "C Site", "attacker", "C Long"),
        ("haven", "C Long", "attacker", "C Lobby"),
        ("lotus", "B Site", "attacker", "B Main"),
    ],
)
def test_a_plan_starts_on_our_side(map_name, area, side, start):
    places = places_for_map(map_name)
    option = Option(agent="Fade", ability="Haunt", text="Haunt can reveal them.")
    arrow, _ = plan_marks(option, place_named(places, area), places, side)
    begin = place_named(places, start)
    assert arrow.points[0] == Position(x=begin.x, y=begin.y)


def test_our_side_follows_the_rounds_counted():
    ours = RoundSet.model_construct(side="attacker", team_id="blue")
    theirs = RoundSet.model_construct(side="attacker", team_id="sentinels")
    both = RoundSet.model_construct(side=None, team_id="sentinels")
    assert our_side(ours, "blue") == "attacker"
    assert our_side(theirs, "blue") == "defender"
    assert our_side(both, "blue") == "attacker"


def test_the_side_a_panel_opens_on():
    defense = RoundSet.model_construct(side="defender", team_id="sentinels")
    both = RoundSet.model_construct(side=None, team_id=None)
    sides = {("blue", 1): "defender", ("blue", 2): "attacker"}

    def tick(number, *, found, game="open"):
        return RoundTick(game_id=game, round_number=number, seconds=None, found=found)

    assert side_of("sentinels", defense, [], {}, "open") == "defender"
    assert side_of("blue", defense, [], {}, "open") == "attacker"
    assert side_of("blue", both, [tick(1, found=False), tick(2, found=True)], sides, "open") == "attacker"
    # It happened in none of the rounds, so it opens on the side of the first one counted.
    assert side_of("blue", both, [tick(1, found=False), tick(2, found=False)], sides, "open") == "defender"
    # Another game's rounds don't say which side a team was on in the open game.
    assert side_of("blue", both, [tick(1, found=True, game="other")], sides, "open") is None


def test_a_duel_round_opens_at_the_fight_the_named_player_won():
    def fight(number, seconds, killer, victim):
        return DuelEvent.model_construct(
            game_id="open", round_number=number, seconds=seconds, killer_id=killer, victim_id=victim
        )

    row = DuelRow.model_construct(
        count=2,
        player_ids=("a", "b"),
        fight_count=3,
        wins_by_player={"a": 2, "b": 1},
        fights=[fight(1, 20.0, "b", "a"), fight(1, 50.0, "a", "b"), fight(2, 30.0, "a", "b")],
        sample=Sample.model_construct(rounds=[RoundRef(game_id="open", round_number=number) for number in (1, 2)]),
    )
    assert [(tick.round_number, tick.seconds) for tick in jump_to_round(row)] == [(1, 50.0), (2, 30.0)]
