"""Round counts and missing gun records, using invented games only."""

from dataclasses import replace
from datetime import timedelta

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import ask
from test_harness_count import find_rounds, two_game_runner
from test_harness_find import GAME_ID, EditedRound, variant_runner
from test_harness_spike import drill

from scouter.catalog import sample_catalog
from scouter.feed import player_loadouts, reported_event
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource, sample_source
from scouter.harness.tables import table
from scouter.models import Kill, ReplayPlayer
from scouter.weapons import GUNS_BY_KEY


@pytest.mark.parametrize("action", ["had", "kill"])
def test_weapon_answer_warns_once_about_missing_gun_records(action):
    detail, data = drill()
    info = data[1]
    if action == "had":
        items = [{"id": "operator"}, {"id": "classic"}, None]
        team = {"id": "blue", "players": [{"id": "kite", "inventory": {"items": items}}]}
        data[1] = replace(info, economy=info.economy | {"blue": {"players": player_loadouts([team])["blue"]}})
        question = "Which guns did Cloud9 have on attack?"
        note = "Other guns may be missing from the list in round 1: an item at barrier drop could not be identified."
    else:
        data[1] = edit_kills(
            info, kill(info), kill(info, "Classic"), kill(info, None, unknown="a kill did not record its weapon")
        )
        question = "Which guns did Cloud9 get kills with on attack?"
        note = "Kills with other guns may be missing from the list in round 1: a kill did not record its weapon."
    model = ScriptedModel(
        [call("weapon_use", round_set="R5", action=action), call("write_answer", rows=["C1.1", "C1.2"])]
    )
    answer = ask(model, game=GAME_ID, source=variant_runner(detail, data).source, question=question)
    assert answer.status == "answered"
    assert len(answer.claims) == 2
    assert answer.notes.count(note) == 1


@pytest.mark.parametrize("filters", [{}, {"split_by": "player"}, {"player": "Kite"}])
@pytest.mark.parametrize("action", ["had", "kill"])
def test_named_gun_answer_warns_about_players_hidden_by_missing_records(action, filters):
    detail, data = drill()
    info = data[1]
    owl = ReplayPlayer(player_id="owl", name="Owl", team_id="blue")
    info = replace(info, roster=[*info.roster, owl], roster_teams=info.roster_teams | {"owl": {"blue"}})
    if action == "had":
        data[1] = loadouts(info, {"kite": ["Operator"], "owl": None})
        reason = "a player's gun inventory was not recorded"
        question = "Who had the Operator on attack?"
    else:
        reason = "a kill did not record its weapon"
        data[1] = edit_kills(info, kill(info), kill(info, None, pid="owl", unknown=reason))
        question = "Who got kills with the Operator on attack?"
    model = ScriptedModel(
        [
            call("weapon_use", round_set="R5", action=action, gun="Operator", **filters),
            call("write_answer", rows=["C1.1"]),
        ]
    )
    answer = ask(model, game=GAME_ID, source=variant_runner(detail, data).source, question=question)
    assert answer.status == "answered"
    assert (answer.claims[0].count, answer.claims[0].out_of) == (1, 1)
    # Only a list of players can leave one out. A team's or one player's row says itself what it can't be sure of.
    if filters.get("split_by") == "player":
        assert answer.notes.count(f"Other players may be missing from the list in round 1: {reason}.") == 1
    else:
        assert not answer.notes


@pytest.mark.parametrize("player", [None, "Kite"])
@pytest.mark.parametrize("second_action", ["had", "kill"])
def test_weapon_answer_checks_for_omissions_across_cited_counts(player, second_action):
    detail, data = drill()
    info = loadouts(data[1], {"kite": ["Operator", "Vandal"]})
    data[1] = edit_kills(info, kill(info))
    filters = {"player": player} if player else {}
    model = ScriptedModel(
        [
            call("weapon_use", round_set="R5", action="had", **filters),
            call("weapon_use", round_set="R5", action=second_action, gun="Operator", **filters),
            call("write_answer", rows=["C1.1", "C2.1"]),
        ]
    )
    answer = ask(model, game=GAME_ID, source=variant_runner(detail, data).source, question="What happened on attack?")
    assert answer.status == "answered"
    assert "Vandal" in answer.claims[0].text and "Operator" in answer.claims[1].text
    assert any("also had other guns" in note for note in answer.notes) is (second_action != "had")


@pytest.mark.parametrize(
    "action, player, gun_count, cite_count",
    [
        ("had", None, 6, 5),
        ("kill", "Kite", 20, 5),
        ("kill", "Kite", 5, 5),
    ],
)
def test_weapon_answer_says_if_recorded_guns_are_omitted(action, player, gun_count, cite_count):
    detail, data = drill()
    info = data[1]
    guns = list(GUNS_BY_KEY.values())[:gun_count]
    if action == "had":
        data[1] = loadouts(info, {"kite": guns})
        question = "Which guns did Cloud9 have on attack?"
        note = (
            "Cloud9 also had other guns at the end of the buy phase in the rounds counted. Ask about a gun by name to "
            "see its rounds."
        )
    else:
        data[1] = edit_kills(info, *(kill(info, gun, seconds=1 + i) for i, gun in enumerate(guns)))
        question = "Which guns did Kite get kills with on attack?"
        note = "Kite also got kills with other guns in the rounds counted. Ask about a gun by name to see its rounds."
    filters = {"player": player} if player else {}
    cites = [f"C1.{i}" for i in range(1, cite_count + 1)]
    model = ScriptedModel(
        [call("weapon_use", round_set="R5", action=action, **filters), call("write_answer", rows=cites)]
    )
    answer = ask(model, game=GAME_ID, source=variant_runner(detail, data).source, question=question)
    assert answer.status == "answered"
    assert len(answer.claims) == cite_count
    assert answer.notes.count(note) == int(gun_count > cite_count)


def count(runner, action="had", *, side="attack", **filters):
    rounds = find_rounds(runner, side=side)
    return runner.run("weapon_use", round_set=rounds.name, action=action, **filters)


def kill(info, gun="Operator", pid="kite", *, seconds=20, recorded=True, label="kill", unknown=None):
    return Kill(
        at=info.started_at + timedelta(seconds=seconds),
        time_recorded=recorded,
        killer_id=pid,
        victim_id="fern",
        label=label,
        weapon=gun,
        weapon_unknown=unknown,
    )


def edit_kills(info, *kills):
    return EditedRound(
        info,
        lambda timeline: timeline.model_copy(
            update={
                "events": sorted(
                    [e for e in timeline.events if not isinstance(e, Kill)] + list(kills), key=lambda e: e.at
                )
            }
        ),
    )


def loadouts(info, guns):
    first = info.economy["blue"]["players"][0]
    return replace(
        info,
        economy=info.economy
        | {
            "blue": info.economy["blue"]
            | {
                "players": [
                    first.model_copy(update={"player_id": pid, "guns": held, "known_guns": held or []})
                    for pid, held in guns.items()
                ]
            }
        },
    )


@pytest.mark.parametrize(
    "delta,gun,unknown",
    [
        ({"operator": 1}, "Operator", False),
        ({}, None, False),
        ({"melee": 1}, None, False),
        (None, None, True),
        ([], None, True),
        ({"operator": 1, "vandal": 1}, None, True),
        ({"operator": 2}, None, True),
        ({"operator": 1.0}, None, True),
        ({"operator": True}, None, True),
        ({"unknown": 1}, None, True),
    ],
)
def test_the_kill_event_is_the_only_weapon_source(delta, gun, unknown):
    event = {
        "type": "player-killed-player",
        "actor": {"id": "kite", "stateDelta": {"round": {"weaponKills": delta}}},
        "target": {"id": "fern"},
    }
    parsed = reported_event(event, drill()[1][1].started_at, {}, True)
    assert (parsed.weapon, bool(parsed.weapon_unknown)) == (gun, unknown)
    assert {"weapon", "weapon_unknown", "label"}.isdisjoint(parsed.model_dump())


@pytest.mark.parametrize("action", ["had", "kill"])
def test_full_invented_match_matches_loadouts_and_kills(action):
    game_id = "showmatch.1.ascent"
    source = CatalogGameSource(sample_catalog())
    runner = ToolRunner(source, game_id, "blue")
    games = runner.run("find_games", game_id=game_id)
    rounds = runner.run("find_rounds", game_set=games.name, team="blue", side="defense", buy_level="full buy")
    result = runner.run("weapon_use", round_set=rounds.name, action=action, split_by="player")
    _, data = source.read_game(game_id)
    expected = {}
    for ref in rounds.rounds:
        info = data[ref.round_number]
        players = {p.player_id: p.guns for p in info.economy["blue"]["players"]}
        if action == "had":
            evidence = [(pid, gun, None) for pid, guns in players.items() for gun in guns]
        else:
            evidence = [
                (event.killer_id, event.weapon, (event.at - info.started_at).total_seconds())
                for event in info.timeline(game_id).events
                if isinstance(event, Kill) and event.weapon and event.killer_id in players
            ]
        for pid, gun, seconds in evidence:
            expected.setdefault((pid, gun), {}).setdefault(ref.round_number, seconds)
    assert result.opens_in == ("Economy" if action == "had" else "chat")
    assert not result.excluded_rounds
    assert expected
    assert {(row.player_id, row.gun) for row in result.rows} == set(expected)
    for row in result.rows:
        assert (row.count, row.out_of) == (len(expected[row.player_id, row.gun]), len(rounds.rounds))
        assert {ref.round_number: ref.seconds for ref in row.rounds} == expected[row.player_id, row.gun]


def test_team_loadouts_missing_inventory_and_recorded_empty_are_distinct():
    detail, data = drill()
    info = data[1]
    data[1] = replace(info, economy={})
    result = count(variant_runner(detail, data), gun="Operator")
    assert (result.rows[0].count, result.rows[0].out_of) == (None, 0)
    assert "no player loadouts" in result.excluded_rounds[0].reason

    for guns, tally in ((None, (None, 0)), ([], (0, 1)), (["Operator"], (1, 1))):
        data[1] = loadouts(replace(info, times_unusable=True), {"kite": guns})
        result = count(variant_runner(detail, data), gun="op-erator")
        (row,) = result.rows
        assert row.gun == "Operator"
        assert (row.count, row.out_of) == tally
        assert not result.excluded_rounds
        assert [ref.reason for ref in row.left_out] == (
            ["a player's gun inventory was not recorded"] if guns is None else []
        )


@pytest.mark.parametrize("extra", ["listed", "reported", "unknown inventory", "also had it"])
def test_known_holder_makes_team_round_count_with_a_missing_teammate(extra):
    detail, data = drill()
    info = data[1]
    other = ReplayPlayer(player_id="owl", name="Owl", team_id="blue")
    if extra == "reported":
        sample = next(p for p in info.timeline(GAME_ID).players if p.player_id == "kite")
        sample = sample.model_copy(update={"player_id": other.player_id, "name": other.name})
    else:
        info = replace(info, roster=[*info.roster, other], roster_teams=info.roster_teams | {"owl": {"blue"}})
    guns = {"kite": ["Operator"]}
    if extra in {"unknown inventory", "also had it"}:
        guns["owl"] = None if extra == "unknown inventory" else ["Operator"]
    data[1] = loadouts(info, guns)
    if extra == "reported":
        data[1] = EditedRound(
            data[1], lambda timeline: timeline.model_copy(update={"players": [*timeline.players, sample]})
        )
    for gun in ("Vandal", "Operator"):
        (row,) = count(variant_runner(detail, data), gun=gun).rows
        if gun == "Operator":
            assert (row.count, row.out_of) == (1, 1)
        elif extra == "also had it":
            assert (row.count, row.out_of) == (0, 1)
        else:
            assert (row.count, row.out_of) == (None, 0)
            assert "was not recorded" in row.left_out[0].reason


@pytest.mark.parametrize(
    "fault,reason",
    [
        ("weapon", "weapon missing"),
        ("killer", "who got it"),
        ("team", "killer's team"),
        ("end", "round end not recorded"),
        ("two ends", "round end recorded more than once"),
    ],
)
@pytest.mark.parametrize("player", [None, "Kite"])
def test_a_round_with_an_unknown_kill_is_left_out_only_for_the_counts_it_can_change(fault, reason, player):
    detail, data = drill()
    info = data[1]
    bad = {
        "weapon": kill(info, None, unknown="weapon missing"),
        "killer": kill(info, "Vandal", pid=" "),
        "team": kill(info, "Vandal", pid="nobody"),
    }
    if fault in {"end", "two ends"}:
        info = replace(info, ended=fault != "end", ended_again=fault == "two ends")
    events = [bad[fault]] if fault in bad else []
    events.extend([kill(info, seconds=25), kill(info, seconds=32)])
    data[1] = edit_kills(info, *events)
    runner = variant_runner(detail, data)
    rnd = find_rounds(runner, side="attack")
    # A kill by a named player can't be Kite's, and a kill with a Vandal can't be one with a Ghost.
    vandal = (0, 1) if fault == "team" and player else (None, 0)
    ghost = (0, 1) if fault in {"killer", "team"} else (None, 0)
    for gun, tally in (("Operator", (1, 1)), ("Vandal", vandal), ("Ghost", ghost)):
        result = runner.run("weapon_use", round_set=rnd.name, action="kill", gun=gun, player=player)
        (row,) = result.rows
        assert (row.count, row.out_of) == tally
        assert not result.excluded_rounds
        if gun == "Operator":
            assert row.rounds[0].seconds == 25
        if tally == (None, 0):
            assert reason in row.left_out[0].reason
        else:
            assert not row.left_out
        # A single row says itself which rounds it can't be sure of.
        assert not result.unlisted


def test_kills_only_use_the_subjects_normal_kills_and_keep_untimed_hits():
    detail, data = drill()
    info = data[1]
    data[1] = edit_kills(
        info,
        kill(info, "Classic", label="teamkill"),
        kill(info, "Ghost", label="selfkill"),
        kill(info, "Phantom", pid="fern"),
        kill(info, None),
        kill(info, "Vandal", recorded=False),
    )
    rows = count(variant_runner(detail, data), "kill", split_by="player").rows
    (row,) = rows
    assert (row.player_id, row.gun, row.count, row.out_of, row.rounds[0].seconds) == ("kite", "Vandal", 1, 1, None)


def test_an_undone_kill_does_not_count_and_one_with_no_readable_time_does():
    detail, data = drill()
    info = data[1]
    info = replace(
        info, frames=list(info.frames), reversals={key: list(frames) for key, frames in info.reversals.items()}
    )
    event = {
        "type": "player-killed-player",
        "actor": {"id": "kite", "type": "player", "stateDelta": {"round": {"weaponKills": {"operator": 1}}}},
        "target": {"id": "fern", "type": "player"},
    }
    for kind, seconds in (("player-killed-player", 100), ("player-!killed-player", 101)):
        at = info.started_at + timedelta(seconds=seconds)
        info.observe_event(event | {"type": kind}, at, [], [], {}, recorded_at=at)
    data[1] = info
    (row,) = count(variant_runner(detail, data), "kill", gun="Operator").rows
    assert (row.count, row.out_of) == (0, 1)
    at = info.started_at + timedelta(seconds=102)
    info.observe_event(event, at, [], [], {}, recorded_at=None)
    assert info.times_unusable
    (row,) = count(variant_runner(detail, data), "kill", gun="Operator").rows
    assert (row.count, row.out_of, row.rounds[0].seconds) == (1, 1, None)
    data[1] = replace(info, started_at=None)
    runner = variant_runner(detail, data)
    (row,) = count(runner, "kill", gun="Operator").rows
    assert (row.count, row.out_of, row.rounds[0].seconds) == (1, 1, None)
    (row,) = count(runner, "kill", gun="Ghost").rows
    assert (row.count, row.out_of, row.left_out[0].reason) == (None, 0, "round start not recorded")


@pytest.mark.parametrize("filters", [{}, {"player": "Kite"}, {"split_by": "player"}])
@pytest.mark.parametrize("action", ["had", "kill"])
def test_a_round_where_a_gun_may_have_no_row_is_listed_with_the_reason(action, filters):
    detail, data = drill()
    info = data[1]
    for known in (True, False):
        if action == "had":
            data[1] = loadouts(info, {"kite": ["Ghost"] if known else None})
        else:
            data[1] = edit_kills(info, kill(info, "Ghost") if known else kill(info, None, unknown="weapon missing"))
        runner = variant_runner(detail, data)
        result = count(runner, action, **filters)
        assert [(row.gun, row.count, row.out_of) for row in result.rows] == ([("Ghost", 1, 1)] if known else [])
        reason = "a player's gun inventory was not recorded" if action == "had" else "weapon missing"
        assert [ref.reason for ref in result.unlisted] == ([] if known else [reason])
        reply = table(result, runner.results, question="What happened?", open_game_id=GAME_ID, coach_team_id="blue")
        line = f"Unlisted guns may count in round 1: {reason}."
        assert (line in reply) is not known


@pytest.mark.parametrize("pid", [" ", "nobody"])
@pytest.mark.parametrize("gun", ["Operator", "Ghost"])
def test_an_unknown_players_kill_hides_only_a_gun_that_has_no_row(pid, gun):
    detail, data = drill()
    data[1] = edit_kills(data[1], kill(data[1]), kill(data[1], gun, pid=pid, seconds=25))
    runner = variant_runner(detail, data)
    result = count(runner, "kill")
    assert [(row.gun, row.count, row.out_of) for row in result.rows] == [("Operator", 1, 1)]
    assert len(result.unlisted) == (gun == "Ghost")
    # Split by player, it can hide a row of its named killer, or of any teammate who has none with that gun.
    assert len(count(runner, "kill", split_by="player").unlisted) == (pid == "nobody" or gun == "Ghost")


@pytest.mark.parametrize(
    "other",
    [
        None,
        {"quantity": False},
        {"id": "vandal", "quantity": False},
        {"quantity": 1},
        {"name": "Invented Blaster"},
        {"id": "weapon_1234"},
    ],
)
def test_a_gun_read_from_an_incomplete_inventory_counts_and_the_rest_stays_unknown(other):
    detail, data = drill()
    info = data[1]
    items = [{"id": "ghost"}, other]
    team = {"id": "blue", "players": [{"id": "kite", "inventory": {"items": items}}]}
    data[1] = replace(info, economy=info.economy | {"blue": {"players": player_loadouts([team])["blue"]}})
    runner = variant_runner(detail, data)
    for gun, tally in (("Ghost", (1, 1)), ("Vandal", (None, 0))):
        (row,) = count(runner, gun=gun).rows
        assert (row.count, row.out_of) == tally
    result = count(runner)
    assert [(row.gun, row.count) for row in result.rows] == [("Ghost", 1)]
    assert [ref.reason for ref in result.unlisted] == ["an item at barrier drop could not be identified"]


def test_an_ability_kill_by_an_unknown_player_hides_no_gun():
    detail, data = drill()
    data[1] = edit_kills(data[1], kill(data[1], None, pid=" "))
    runner = variant_runner(detail, data)
    (row,) = count(runner, "kill", gun="Operator").rows
    assert (row.count, row.out_of) == (0, 1)
    result = count(runner, "kill")
    assert (result.rows, result.unlisted) == ([], [])


def test_requested_player_and_gun_filters_are_checked():
    runner = ToolRunner(sample_source(), GAME_ID, "blue")
    rnd = find_rounds(runner)
    with pytest.raises(ValueError, match="No gun matches"):
        runner.run("weapon_use", round_set=rnd.name, action="had", gun="melee")
    with pytest.raises(ValueError, match="Choose one player"):
        runner.run("weapon_use", round_set=rnd.name, action="had", gun="Operator", player="Kite", split_by="player")


def test_requested_gun_counts_over_two_games_and_splits_by_opponent():
    result = count(two_game_runner(new_opponent=True), gun="Operator", split_by="player")
    (row,) = result.rows
    assert (row.player_id, row.count, row.out_of) == ("kite", 0, 2)
    assert len(result.games) == len(result.by_game) == len(result.by_opponent) == 2
    assert all((part.rows[0].count, part.rows[0].out_of) == (0, 1) for part in result.by_opponent)
