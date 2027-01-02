"""Describe moments from the full invented match, including gaps in its record."""

from dataclasses import replace
from datetime import timedelta

import pytest
from test_harness_find import EditedRound

from scouter.catalog import sample_catalog
from scouter.harness import game_state
from scouter.harness.find import FindTools
from scouter.harness.game_state import build_review_context
from scouter.harness.source import CatalogGameSource
from scouter.models import Spike
from scouter.round_clock import NO_BARRIER_DROP, round_clock
from scouter.store import DuelsTableView, ReplayMapView, SnapshotView, UtilityPlacesView

GAME = "showmatch.1.ascent"


@pytest.fixture(scope="module")
def game_and_replay():
    source = CatalogGameSource(sample_catalog())
    game = FindTools(source, GAME, lambda: None).find_games("G1", game_id=GAME).games[0]
    return game, source.read_game(GAME)


def replay_view(number, seconds):
    return ReplayMapView(kind="replay_map", round_number=number, seconds=seconds, region=None, drawings=[])


def describe(game_and_replay, view: SnapshotView | None):
    game, replay = game_and_replay
    return build_review_context(view, ["B Site"], game, replay, "sentinels").text


def test_mid_round_context_keeps_only_events_through_the_selected_time(game_and_replay):
    text = describe(game_and_replay, replay_view(7, 73))
    assert "Game state at round 7, 1:13:\n0:57 left in the round" in text
    assert "Score before the round: Cloud9 3, Sentinels 3." in text
    assert "Sentinels: defense, Full buy." in text
    # Pell got to A Tree 26 seconds earlier, and used an ability from that same place one second earlier.
    assert "Pell (Sentinels, Jett): dead, last recorded at A Tree (1.0s earlier), Vandal, abilities left:" in text
    assert "Spike carrier: Orrin." in text
    events = text.split("So far this round:\n")[1]
    assert "0:48 Juno used Turret. Where the player stood: B Site." in events
    assert "1:12 Quill killed Pell (with Vandal). Pell last recorded at A Tree (0.5s before the kill)." in events
    assert "Paint Shells." not in events
    assert "1:14" not in events
    assert events.count(" killed ") == 1


def test_after_plant_and_after_defuse(game_and_replay):
    planted = describe(game_and_replay, replay_view(5, 97))
    assert "Spike planted: 0:32 of 0:45 left" in planted
    assert "1:24 " in planted and "planted the spike - A Site." in planted
    assert "Spike carrier:" not in planted
    assert "defused the spike." not in planted
    defused = describe(game_and_replay, replay_view(5, 114))
    assert "\nSpike defused\n" in defused
    assert "1:54 " in defused and "defused the spike." in defused


def test_buy_phase_has_a_clock_but_no_later_events(game_and_replay):
    text = describe(game_and_replay, replay_view(1, 25))
    assert "Buy phase: 0:05 left" in text
    assert "Score before the round: Cloud9 0, Sentinels 0." in text
    assert "Cloud9: attack, Pistol round." in text
    events = text.split("So far this round:\n")[1]
    assert events == "0:01 Kite picked up the spike."
    assert "No timed kills, ability uses or spike actions recorded yet." in describe(game_and_replay, replay_view(1, 0))


def test_the_buy_waits_for_the_end_of_the_buy_phase(game_and_replay):
    text = describe(game_and_replay, replay_view(7, 10))
    assert "Buy phase: 0:20 left" in text
    assert "Cloud9: attack, buy not final until the buy phase ends." in text
    assert "Sentinels: defense, buy not final until the buy phase ends." in text
    assert "Sentinels: defense, Full buy." in describe(game_and_replay, replay_view(7, 31))


def test_a_missing_buy_stays_missing_during_the_buy_phase(game_and_replay):
    game, (detail, rounds) = game_and_replay
    summaries = list(detail.rounds)
    record = summaries[6]
    sentinels = record.teams[1].model_copy(update={"loadout_value": None})
    summaries[6] = record.model_copy(update={"teams": [record.teams[0], sentinels]})
    replay = detail.model_copy(update={"rounds": summaries}), rounds
    text = describe((game, replay), replay_view(7, 10))
    assert "Cloud9: attack, buy not final until the buy phase ends." in text
    assert "Sentinels: defense, buy not recorded." in text


def test_without_the_barrier_drop_the_buy_waits_for_a_later_stretch(game_and_replay):
    game, (detail, rounds) = game_and_replay
    summaries = list(detail.rounds)
    record = summaries[4]
    events = rounds[5].timeline(GAME, every_player=True).events
    summaries[4] = record.model_copy(update={"clock": round_clock(record.started_at, None, record.ended_at, events)})
    replay = detail.model_copy(update={"rounds": summaries}), rounds
    early = describe((game, replay), replay_view(5, 10))
    assert "Cloud9: attack, buy left out, as the record can't show whether the buy phase was over." in early
    # A moment after the plant is past the buy phase.
    planted = describe((game, replay), replay_view(5, 97))
    assert "Spike planted" in planted and "buy left out" not in planted


def test_a_dropped_spike_has_no_carrier_until_it_is_picked_up(game_and_replay):
    game, (detail, rounds) = game_and_replay
    record = rounds[7]
    start = detail.rounds[6].started_at
    ids = {player.name: player.player_id for player in record.roster}
    moves = [
        Spike(
            action="player-completed-dropBomb",
            at=start + timedelta(seconds=5),
            time_recorded=True,
            player_id=ids["Orrin"],
        ),
        Spike(
            action="player-completed-pickupBomb",
            at=start + timedelta(seconds=7),
            time_recorded=True,
            player_id=ids["Kite"],
        ),
    ]

    def edit(timeline):
        return timeline.model_copy(update={"events": sorted([*timeline.events, *moves], key=lambda event: event.at)})

    replay = detail, rounds | {7: EditedRound(record, edit)}
    dropped = describe((game, replay), replay_view(7, 6))
    assert "0:05 Orrin dropped the spike." in dropped.split("So far this round:\n")[1]
    assert "Spike carrier:" not in dropped
    assert "Spike carrier: Kite." in describe((game, replay), replay_view(7, 8))


def test_spike_pickups_are_events_and_name_the_carrier(game_and_replay):
    text = describe(game_and_replay, replay_view(7, 10))
    assert "0:01 Orrin picked up the spike." in text.split("So far this round:\n")[1]
    assert "Spike carrier: Orrin." in text


def test_round_with_no_timeline(game_and_replay):
    game, (detail, rounds) = game_and_replay
    replay = detail, rounds | {7: replace(rounds[7], frames=[])}
    text = describe((game, replay), replay_view(7, 73))
    assert "Round timeline not recorded." in text
    assert "Sentinels: defense, Full buy." in text
    assert "So far this round" not in text


def test_player_with_no_position_or_status_yet(game_and_replay):
    game, (detail, rounds) = game_and_replay
    record = rounds[7]
    player_id = next(player.player_id for player in record.roster if player.name == "Pell")
    frames = [
        replace(frame, players=[player for player in frame.players if player.player_id != player_id])
        for frame in record.frames
    ]
    replay = detail, rounds | {7: replace(record, frames=frames)}
    text = describe((game, replay), replay_view(7, 72))
    pell = "Pell (Sentinels, Jett): status unknown, position not recorded, gun not recorded, abilities not recorded"
    assert pell in text
    assert "Juno (Sentinels, Killjoy): alive, last recorded" in text


def test_duels_table_without_a_round(game_and_replay):
    text = describe(game_and_replay, DuelsTableView(kind="duels_table", moment=None))
    assert "Looking at: Stats - Duels, all players" in text
    assert "no round is selected in this view." in text
    assert "Score before the round:" not in text


def test_missing_view_and_missing_round(game_and_replay):
    assert describe(game_and_replay, None) == "Looking at: review view was not provided."
    assert "round 23 is not in the record." in describe(game_and_replay, replay_view(23, 40))


def test_missing_buy_and_clock_explain_the_gaps(game_and_replay):
    game, (detail, rounds) = game_and_replay
    summaries = list(detail.rounds)
    record = summaries[6]
    sentinels = record.teams[1].model_copy(update={"loadout_value": None})
    clock = round_clock(record.started_at, None, record.ended_at, [])
    summaries[6] = record.model_copy(update={"teams": [record.teams[0], sentinels], "clock": clock})
    replay = detail.model_copy(update={"rounds": summaries}), rounds
    text = describe((game, replay), replay_view(7, 73))
    assert "Time left in the round unknown." in text and NO_BARRIER_DROP in text
    assert "Sentinels: defense, buy not recorded." in text


def test_utility_filters_use_names(game_and_replay):
    view = UtilityPlacesView.model_validate(
        {
            "kind": "utility_places",
            "utility": {
                "team_id": "sentinels",
                "player_id": "juno",
                "side": "defender",
                "part": "before_plant",
                "agent": "Killjoy",
                "ability_id": "turret",
                "place": "B Site",
            },
            "moment": {"round_number": 7, "seconds": 52},
        }
    )
    game, _ = game_and_replay
    juno = next(player for player in game.players if player.player_name == "Juno")
    view.utility.player_id = juno.player_id
    text = describe(game_and_replay, view)
    assert "Looking at: Utility - by place, Sentinels, Juno, defense, before the plant, Turret, B Site" in text


def test_event_cap_keeps_the_latest_events_in_order(game_and_replay, monkeypatch):
    monkeypatch.setattr(game_state, "MAX_EVENTS", 3)
    text = describe(game_and_replay, replay_view(7, 73))
    events = text.split("So far this round:\n")[1].splitlines()
    assert len(events) == 4
    assert events[0] == "21 earlier events left out."
    assert "Viper's Pit." in events[1]
    assert "Neural Theft." in events[2]
    assert "Quill killed Pell" in events[3]
