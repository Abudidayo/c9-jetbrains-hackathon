"""Ability timers on Replay from the per-patch rules file (D-061). Every player, time and count here is invented."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from scouter.ability_rules import RulesFile, patch_key, read_rules, rule_for, ultimate_points_needed
from scouter.ability_timers import ability_states
from scouter.models import Ability, Cast, Kill, PlayerSample, Timeline

START = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
SOURCE = ["https://example.invalid/invented-rule"]


def at(seconds: float) -> datetime:
    return START + timedelta(seconds=seconds)


def entry(from_patch="10.00", to_patch=None, **values):
    rule = {
        "from_patch": from_patch,
        "to_patch": to_patch,
        "name": "Invented",
        "slot": "basic",
        "max_charges": 2,
        "free_charges": 1,
        "cost": 100,
        "recharge": {"kind": "none"},
        "fuel": None,
        "duration_seconds": None,
        "ult_points": None,
        "sources": SOURCE,
    }
    return rule | values


def rules(agents) -> RulesFile:
    return RulesFile.model_validate(
        {"version": 1, "covers": {"from_patch": "10.00", "to_patch": "13.05"}, "agents": agents}
    )


FUEL = {
    "capacity": 100,
    "drain_per_second": 10,
    "regen_per_second": 5,
    "regen_delay_seconds": 2,
    "min_to_activate": 30,
    "drain_all_on_per_second": 15,
}
RULES = rules(
    {
        "Omen": {
            "dark-cover": [
                entry(to_patch="11.07", slot="signature", recharge={"kind": "cooldown", "seconds": 30}),
                entry("11.08", slot="signature", recharge={"kind": "cooldown", "seconds": 40}, duration_seconds=15),
            ],
            "from-the-shadows": [entry(slot="ultimate", max_charges=1, ult_points=7)],
        },
        "Yoru": {"gatecrash": [entry(slot="signature", recharge={"kind": "kills", "kills": 2})]},
        "Viper": {
            "toxic-screen": [entry(max_charges=1, fuel=FUEL | {"shared_with": ["poison-cloud"]})],
            "poison-cloud": [entry(max_charges=1, fuel=FUEL | {"shared_with": ["toxic-screen"]})],
            "viper's-pit": [entry(slot="ultimate", max_charges=1, ult_points=None)],
        },
    }
)


def sample(seconds, player="p1", agent="Omen", abilities=None, points=None):
    held = None if abilities is None else [Ability(id=key, charges=value) for key, value in abilities.items()]
    result = PlayerSample(
        at=at(seconds),
        previous_event_at=None,
        player_id=player,
        team_id="blue",
        name="Invented",
        agent=agent,
        position=None,
        alive=True,
        weapon=None,
        abilities=held,
    )
    result._ultimate_points = points
    return result


def cast(seconds, ability, player="p1"):
    return Cast(
        at=at(seconds),
        time_recorded=True,
        player_id=player,
        ability_id=ability,
        charges_left=None,
        cast_position=None,
        position_source=None,
    )


def kill(seconds, killer="p1", label="kill"):
    return Kill(at=at(seconds), time_recorded=True, killer_id=killer, victim_id="enemy", label=label)


def timeline(samples, events=()):
    return Timeline(game_id="invented", round_number=1, players=samples, events=list(events))


def statuses(timer):
    return [
        (span.from_at, span.status, span.charges, span.due, span.back_at, span.kills_needed) for span in timer.spans
    ]


# --- Rules lookup ---------------------------------------------------------------------------------------------------


def test_the_committed_rules_file_reads():
    committed = read_rules()
    assert committed.covers.from_patch == "10.00"
    assert {"Omen", "Viper", "Yoru"} <= committed.agents.keys()
    for abilities in committed.agents.values():
        for entries in abilities.values():
            assert all(rule.sources for rule in entries)


@pytest.mark.parametrize(
    ("patch", "seconds"),
    [("10.00", 30), ("11.07", 30), ("11.08", 40), ("13.05", 40), (" 12.10 ", 40)],
)
def test_a_rule_is_picked_by_the_games_patch_with_inclusive_ends(patch, seconds):
    assert rule_for("Omen", "dark-cover", patch, RULES).rule.recharge.seconds == seconds


@pytest.mark.parametrize("patch", ["9.11", "13.06", None, "", "eleven", "11"])
def test_a_patch_outside_the_file_or_unreadable_has_no_rule(patch):
    assert rule_for("Omen", "dark-cover", patch, RULES) is None


def test_an_agent_or_ability_the_file_lacks_has_no_rule_and_names_match_loosely():
    assert rule_for("Jett", "tailwind", "11.00", RULES) is None
    assert rule_for("Omen", "paranoia", "11.00", RULES) is None
    assert rule_for(None, "dark-cover", "11.00", RULES) is None
    # Riot's agent ID, and the ability as a name, find the same entry.
    assert rule_for("8e253930-4c05-31dd-1b6c-968525494517", "Dark Cover", "11.00", RULES).ability_id == "dark-cover"
    assert rule_for("Viper", "vipers-pit", "11.00", RULES).ability_id == "viper's-pit"


def test_ultimate_points_come_from_the_rules_and_unverified_ones_stay_unknown():
    assert ultimate_points_needed("Omen", "12.00", RULES) == 7
    assert ultimate_points_needed("Viper", "12.00", RULES) is None
    assert ultimate_points_needed("Jett", "12.00", RULES) is None
    assert ultimate_points_needed("Omen", "14.00", RULES) is None


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"to_patch": "10.06"}, "not overlap"),
        ({"to_patch": None}, "not overlap"),
        ({"from_patch": "10.03", "to_patch": "10.01"}, "can't be read"),
    ],
)
def test_the_file_refuses_ranges_out_of_order_or_overlapping(change, message):
    agents = {"Omen": {"dark-cover": [entry(**({"to_patch": "10.05"} | change)), entry("10.06")]}}
    with pytest.raises(ValueError, match=message):
        rules(agents)


def test_a_patch_in_a_gap_between_ranges_has_no_rule():
    # A patch number that was never released can leave a gap. A game on it has no rule, which means unknown.
    gap = rules({"Omen": {"dark-cover": [entry(to_patch="10.06"), entry("10.08")]}})
    assert rule_for("Omen", "dark-cover", "10.06", gap) is not None
    assert rule_for("Omen", "dark-cover", "10.07", gap) is None
    assert rule_for("Omen", "dark-cover", "10.08", gap) is not None


def test_the_file_refuses_an_unknown_agent_and_unknown_fields(tmp_path):
    with pytest.raises(ValueError, match="not an agent"):
        rules({"Invented agent": {"x": [entry()]}})
    path = tmp_path / "rules.json"
    path.write_text(
        json.dumps({"version": 1, "covers": {"from_patch": "10.00", "to_patch": "13.05"}, "agents": {}, "x": 1})
    )
    with pytest.raises(ValueError, match="can't be read"):
        read_rules(path)


def test_patches_sort_in_release_order():
    assert patch_key("10.10") > patch_key("10.9") > patch_key("10.08")
    assert patch_key("v10.0") is None


# --- Cooldowns ------------------------------------------------------------------------------------------------------


def omen(samples, events=(), patch="11.08"):
    states = ability_states(timeline(samples, events), patch, RULES)
    (timer,) = [timer for timer in states.charges if timer.ability_id == "dark-cover"]
    return timer


def test_a_used_smoke_comes_back_after_the_patchs_cooldown_and_is_due_until_the_records_show_it():
    timer = omen(
        [sample(0, abilities={"dark-cover": 2}), sample(10, abilities={"dark-cover": 1})], [cast(10, "dark-cover")]
    )
    assert timer.kind == "cooldown" and timer.seconds == 40
    assert timer.rule.patch == "11.08" and timer.rule.rule_from_patch == "11.08" and timer.rule.sources == SOURCE
    assert statuses(timer) == [
        (at(0), "idle", 2, 0, None, None),
        (at(10), "recharging", 1, 0, at(50), None),
        (at(50), "due", 1, 1, None, None),
    ]
    assert timer.spans[1].used_at == at(10)
    assert [(use.used_at, use.ends_at) for use in timer.active] == [(at(10), at(25))]


def test_an_older_patch_uses_its_own_cooldown():
    timer = omen([sample(0, abilities={"dark-cover": 2}), sample(10, abilities={"dark-cover": 1})], patch="11.07")
    assert timer.spans[1].back_at == at(40)


def test_two_smokes_come_back_one_after_the_other():
    timer = omen(
        [
            sample(0, abilities={"dark-cover": 2}),
            sample(10, abilities={"dark-cover": 1}),
            sample(20, abilities={"dark-cover": 0}),
        ]
    )
    assert statuses(timer)[1:] == [
        (at(10), "recharging", 1, 0, at(50), None),
        (at(20), "recharging", 0, 0, at(50), None),
        (at(50), "recharging", 0, 1, at(90), None),
        (at(90), "due", 0, 2, None, None),
    ]


def test_a_recorded_charge_back_wins_over_the_estimate_and_restarts_the_count():
    timer = omen(
        [
            sample(0, abilities={"dark-cover": 2}),
            sample(10, abilities={"dark-cover": 0}),
            # The records show one back sooner than the rule says: they win, and the next one counts from here.
            sample(30, abilities={"dark-cover": 1}),
        ]
    )
    assert statuses(timer) == [
        (at(0), "idle", 2, 0, None, None),
        (at(10), "recharging", 0, 0, at(50), None),
        (at(30), "recharging", 1, 0, at(70), None),
        (at(70), "due", 1, 1, None, None),
    ]


def test_a_recorded_return_after_the_estimate_clears_what_was_due():
    timer = omen(
        [
            sample(0, abilities={"dark-cover": 1}),
            sample(5, abilities={"dark-cover": 0}),
            sample(60, abilities={"dark-cover": 1}),
        ]
    )
    assert statuses(timer)[-2:] == [(at(45), "due", 0, 1, None, None), (at(60), "idle", 1, 0, None, None)]


def test_a_charge_never_held_this_round_is_not_counted_as_coming_back():
    # One smoke held, one used: only that one comes back, though the rule allows two.
    timer = omen([sample(0, abilities={"dark-cover": 1}), sample(10, abilities={"dark-cover": 0})])
    assert statuses(timer)[-1] == (at(50), "due", 0, 1, None, None)


def test_unknown_charges_and_counts_the_rule_doesnt_allow_are_unknown_not_zero():
    timer = omen(
        [
            sample(0, abilities={"dark-cover": 2}),
            sample(5, abilities={"dark-cover": None}),
            sample(8, abilities={"paranoia": 1}),  # An inventory without the ability doesn't say.
            sample(12, abilities={"dark-cover": 3}),
        ]
    )
    spans = timer.spans
    assert [span.status for span in spans] == ["idle", "unknown", "unknown"]
    assert spans[1].charges is None and spans[1].back_at is None and "charges" in spans[1].unknown_reason
    assert spans[2].charges == 3 and "more charges than the rules allow" in spans[2].unknown_reason


def test_without_a_rule_for_the_patch_the_timer_is_unknown():
    states = ability_states(timeline([sample(0, abilities={"dark-cover": 2})]), "14.00", RULES)
    (timer,) = states.charges
    assert (timer.kind, timer.rule, timer.spans) == ("unknown", None, [])
    states = ability_states(timeline([sample(0, abilities={"dark-cover": 2})]), None, RULES)
    assert states.patch is None and "patch" in states.missing
    assert [timer.kind for timer in states.charges] == ["unknown"]


def test_an_ability_the_rules_dont_have_gets_no_timer():
    states = ability_states(timeline([sample(0, abilities={"paranoia": 1})]), "11.08", RULES)
    assert states.charges == []


# --- Kills ----------------------------------------------------------------------------------------------------------


def yoru(samples, events=()):
    states = ability_states(timeline(samples, events), "12.00", RULES)
    (timer,) = states.charges
    return timer


def test_a_teleport_comes_back_after_the_players_own_kills_since_it_was_used():
    timer = yoru(
        [sample(0, agent="Yoru", abilities={"gatecrash": 2}), sample(10, agent="Yoru", abilities={"gatecrash": 1})],
        [cast(10, "gatecrash"), kill(5), kill(15), kill(18, killer="p2"), kill(19, label="teamkill"), kill(30)],
    )
    assert timer.kind == "kills" and timer.kills == 2
    assert statuses(timer) == [
        (at(0), "idle", 2, 0, None, None),
        (at(10), "recharging", 1, 0, None, 2),
        (at(15), "recharging", 1, 0, None, 1),
        (at(30), "due", 1, 1, None, None),
    ]


def test_kills_count_on_across_a_recorded_change():
    timer = yoru(
        [
            sample(0, agent="Yoru", abilities={"gatecrash": 2}),
            sample(10, agent="Yoru", abilities={"gatecrash": 0}),
            sample(20, agent="Yoru", abilities={"gatecrash": 0, "fakeout": 1}),
        ],
        [kill(15), kill(25), kill(30), kill(35)],
    )
    assert statuses(timer) == [
        (at(0), "idle", 2, 0, None, None),
        (at(10), "recharging", 0, 0, None, 2),
        (at(15), "recharging", 0, 0, None, 1),
        (at(25), "recharging", 0, 1, None, 2),
        (at(30), "recharging", 0, 1, None, 1),
        (at(35), "due", 0, 2, None, None),
    ]


def test_kills_are_unknown_when_the_rounds_events_are_missing():
    states = ability_states(
        Timeline(
            game_id="invented",
            round_number=1,
            players=[
                sample(0, agent="Yoru", abilities={"gatecrash": 2}),
                sample(10, agent="Yoru", abilities={"gatecrash": 1}),
            ],
            events=None,
        ),
        "12.00",
        RULES,
    )
    span = states.charges[0].spans[-1]
    assert (span.status, span.kills_needed) == ("unknown", None)
    assert "kills" in span.unknown_reason


# --- Fuel -----------------------------------------------------------------------------------------------------------


def viper(events, samples=None):
    samples = samples or [
        sample(0, agent="Viper", abilities={"toxic-screen": 1, "poison-cloud": 1}),
        sample(60, agent="Viper"),
    ]
    states = ability_states(timeline(samples, events), "12.00", RULES)
    return {timer.ability_id: timer for timer in states.fuel}


def fuel(timer):
    return [(span.from_at, span.status, span.fuel_at_least, span.per_second, span.on) for span in timer.spans]


def test_fuel_is_full_at_the_start_and_the_shared_pool_counts_once():
    timers = viper([cast(10, "toxic-screen")])
    assert timers.keys() == {"toxic-screen", "poison-cloud"}
    assert timers["toxic-screen"].spans == timers["poison-cloud"].spans
    assert timers["toxic-screen"].pool == ["poison-cloud", "toxic-screen"]
    assert fuel(timers["toxic-screen"]) == [
        (at(0), "full", 100, 0, []),
        (at(10), "draining", 100, -10, ["toxic-screen"]),
        # On until it runs out, the least it can have, then it refills after the rule's delay.
        (at(20), "holding", 0, 0, []),
        (at(22), "refilling", 0, 5, []),
        (at(42), "full", 100, 0, []),
    ]


def test_fuel_on_off_on_counts_both_uses_and_turning_on_again_shows_enough_fuel():
    timers = viper([cast(10, "poison-cloud"), cast(25, "poison-cloud"), cast(26, "toxic-screen")])
    assert fuel(timers["poison-cloud"]) == [
        (at(0), "full", 100, 0, []),
        (at(10), "draining", 100, -10, ["poison-cloud"]),
        (at(20), "holding", 0, 0, []),
        (at(22), "refilling", 0, 5, []),
        # Turned on again at 25s: at least the 30 needed to turn it on, more than the 15 refilled.
        (at(25), "draining", 30, -10, ["poison-cloud"]),
        # The wall's first use needs at least as much, too. Both on drain at the rule's rate for both, not the sum.
        (at(26), "draining", 30, -15, ["poison-cloud", "toxic-screen"]),
        (at(28), "holding", 0, 0, []),
        (at(30), "refilling", 0, 5, []),
        (at(50), "full", 100, 0, []),
    ]
    assert timers["poison-cloud"].spans[-1].used_at == at(26)


def test_both_on_without_a_rate_for_both_is_unknown_from_then_on():
    def no_rate(other):
        return entry(max_charges=1, fuel=FUEL | {"drain_all_on_per_second": None, "shared_with": [other]})

    shared = rules({"Viper": {"toxic-screen": [no_rate("poison-cloud")], "poison-cloud": [no_rate("toxic-screen")]}})
    samples = [sample(0, agent="Viper", abilities={"toxic-screen": 1, "poison-cloud": 1}), sample(60, agent="Viper")]
    events = [cast(10, "toxic-screen"), cast(12, "poison-cloud")]
    timer = ability_states(timeline(samples, events), "12.00", shared).fuel[0]
    assert [(span.status, span.fuel_at_least) for span in timer.spans] == [
        ("full", 100),
        ("draining", 100),
        ("unknown", None),
    ]
    assert "more than one" in timer.spans[-1].unknown_reason


def test_fuel_without_a_refill_delay_holds_and_without_numbers_is_unknown():
    no_delay = rules({"Viper": {"toxic-screen": [entry(max_charges=1, fuel=FUEL | {"regen_delay_seconds": None})]}})
    samples = [sample(0, agent="Viper", abilities={"toxic-screen": 1}), sample(60, agent="Viper")]
    (timer,) = ability_states(timeline(samples, [cast(10, "toxic-screen")]), "12.00", no_delay).fuel
    assert [span.status for span in timer.spans] == ["full", "draining", "holding"]
    unknown = rules({"Viper": {"toxic-screen": [entry(max_charges=1, fuel=FUEL | {"capacity": None})]}})
    (timer,) = ability_states(timeline(samples, [cast(10, "toxic-screen")]), "12.00", unknown).fuel
    assert timer.capacity is None
    assert [(span.status, span.fuel_at_least) for span in timer.spans] == [("unknown", None)]


# --- Ultimate -------------------------------------------------------------------------------------------------------


def test_ultimate_points_are_recorded_and_the_points_needed_come_from_the_patchs_rule():
    samples = [
        sample(0, abilities={"from-the-shadows": 0}, points=5),
        sample(10, abilities={"from-the-shadows": 0}, points=6),
        sample(20, abilities={"from-the-shadows": 1}, points=7),
    ]
    (ultimate,) = ability_states(timeline(samples), "11.08", RULES).ultimates
    assert (ultimate.ability_id, ultimate.points_needed, ultimate.rule.patch) == ("from-the-shadows", 7, "11.08")
    assert [(span.points, span.ready) for span in ultimate.spans] == [(5, False), (6, False), (7, True)]


def test_ultimate_points_needed_are_unknown_off_the_rules_and_missing_points_stay_unknown():
    samples = [sample(0, agent="Viper", abilities={"viper's-pit": 1}, points=None)]
    (ultimate,) = ability_states(timeline(samples), "12.00", RULES).ultimates
    assert ultimate.points_needed is None and "points_needed" in ultimate.missing
    assert [(span.points, span.ready) for span in ultimate.spans] == [(None, True)]
    (ultimate,) = ability_states(
        timeline([sample(0, abilities={"from-the-shadows": 0}, points=2)]), "9.00", RULES
    ).ultimates
    assert (ultimate.points_needed, ultimate.rule) == (None, None)


def test_the_points_seen_in_this_game_win_over_the_rule_as_on_the_round_bars_card():
    samples = [sample(0, abilities={"from-the-shadows": 0}, points=5)]
    # The barrier drop reports can spell the agent differently from the round's samples.
    seen = {("p1", "OMEN"): 6, ("p2", "Omen"): 5}
    (ultimate,) = ability_states(timeline(samples), "11.08", RULES, seen_needed=seen).ultimates
    assert (ultimate.points_needed, ultimate.points_needed_from) == (6, "this game")
    # Readings that disagree in the game say nothing, so the rule for the patch gives them.
    (ultimate,) = ability_states(timeline(samples), "11.08", RULES, seen_needed={("p1", "Omen"): None}).ultimates
    assert (ultimate.points_needed, ultimate.points_needed_from) == (7, "rules")
    (ultimate,) = ability_states(timeline(samples), "9.00", RULES, seen_needed={}).ultimates
    assert (ultimate.points_needed, ultimate.points_needed_from) == (None, None)


def test_the_round_route_gives_the_invented_full_matchs_ability_timers(tmp_path):
    from auth_helpers import signed_in_client

    client = signed_in_client(tmp_path / "no-local-data")
    found = {"recharging": False, "kills": False, "draining": False, "ultimate": False}
    for number in range(1, 23):
        body = client.get(f"/games/showmatch.1.ascent/rounds/{number}").json()["abilities"]
        assert (body["patch"], body["rules_cover"]) == ("13.04", "10.00 to 13.11")
        for timer in body["charges"]:
            statuses = {span["status"] for span in timer["spans"]}
            if timer["ability_id"] == "dark-cover" and "recharging" in statuses:
                found["recharging"] = timer["seconds"] == 40
            if timer["kind"] == "kills" and "recharging" in statuses:
                found["kills"] = True
        found["draining"] |= any(span["status"] == "draining" for timer in body["fuel"] for span in timer["spans"])
        found["ultimate"] |= any(timer["points_needed"] is not None for timer in body["ultimates"])
    assert all(found.values()), found
