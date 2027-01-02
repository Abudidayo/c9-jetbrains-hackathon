"""Little homie's note on a snapshot, on the invented sample and a scripted model."""

import math
from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from threading import Event

import pytest
from fastapi.testclient import TestClient
from pydantic import TypeAdapter
from scripted_model import ScriptedModel, call
from test_ask_route import BODY as QUESTION
from test_ask_route import CASE, GAME, GIVE_UP, RouteModel, client_for  # noqa: F401
from test_ask_route import ROUTE as ASK
from test_harness_runner import Clock

from scouter.app import create_app
from scouter.catalog import sample_catalog
from scouter.feed import RoundData
from scouter.harness import tables
from scouter.harness.answer import UNREADABLE
from scouter.harness.model import ModelTimeout, ModelUnavailable
from scouter.harness.note import (
    EMPTY_BOX,
    NO_PLACE,
    NO_PLANT,
    NO_ROUNDS_PICKED,
    NO_TEAM,
    NOT_ON_RECORD,
    NOTHING_COUNTED,
    OTHER_GAMES,
    OTHER_TEAM,
    OUT_OF_TIME,
    WHOLE_MAP_ONLY,
    write_note,
)
from scouter.harness.note import (
    QUESTION as NOTE_QUESTION,
)
from scouter.harness.scope import AskedRounds
from scouter.harness.source import CatalogGameSource
from scouter.library import PickError
from scouter.places import places_for_map
from scouter.store import SnapshotView

ROUTE = f"/games/{GAME}/snapshot-note"
VIEW = TypeAdapter(SnapshotView)
MOMENT = {"round_number": 7, "seconds": 52}
BOX = CASE["view"]["region"]
FAR_OFF = {"x_min": 30_000, "y_min": 30_000, "x_max": 31_000, "y_max": 31_000}
WHOLE_MAP = {"region": None, "drawings": []}
HEAT = {
    "team_id": "sentinels",
    "player_id": None,
    "side": "defender",
    "part": "before_plant",
    "kind": "positions",
    "rounds": None,
    "other_games": [],
}
TURRET = {
    "side": "defender",
    "part": None,
    "team_id": "sentinels",
    "player_id": "juno",
    "agent": "Killjoy",
    "ability_id": "turret",
    "place": None,
}
PAIR = {"row_player_id": "kite", "col_player_id": "juno"}
IN_ROUND_4 = {"team_id": "sentinels", "round_number": 4, "moment": None}
HEAT_MAP = {"kind": "heat_map", "heatmap": HEAT, "moment": MOMENT, **WHOLE_MAP}
TURRET_TEXT = "Juno used Turret from B Site, facing B Main, in 12 of 12 defense rounds."
DUEL_TEXT = "Juno won 5 of 6 fights against Kite over 22 rounds."
SPYCAM = TURRET | {"team_id": "blue", "player_id": "tamsin", "agent": "Cypher", "ability_id": "spycam"}


def around(name, reach=900):
    """A box the coach drew with a named place in its middle."""
    place = next(place for place in places_for_map("ascent") if place.name == name)
    return {"x_min": place.x - reach, "y_min": place.y - reach, "x_max": place.x + reach, "y_max": place.y + reach}


def utility_map(utility, region=None):
    return {"kind": "utility_map", "utility": utility, "moment": None, "region": region, "drawings": []}


def economy_map(round_number, region=None):
    moment = {"round_number": round_number, "seconds": 0}
    return {"kind": "stats_map", "stats": "economy", "pair": None, "moment": moment, "region": region, "drawings": []}


def heat(**changes):
    return {**HEAT_MAP, "heatmap": HEAT | changes}


def write(view, replies=(), *, source=None, **kwargs):
    model = ScriptedModel(replies)
    note = write_note(
        VIEW.validate_python(view),
        model,
        source or CatalogGameSource(sample_catalog()),
        GAME,
        "blue",
        **kwargs,
    )
    assert (note.text is None) != (note.reason is None)
    return note, model


# Each kind of snapshot, with the note plain code writes when the model has none.
SNAPSHOTS = {
    "replay_map": (
        CASE["view"],
        "Sentinels were recorded in B Site in 12 of 12 defense rounds. Killjoy used Turret from B Site, facing B Main, "
        "in 12 of 12 defense rounds. Killjoy used Nanoswarm from B Site, facing B Main, in 8 of 12 defense rounds.",
    ),
    "round_team": (
        {"kind": "round_team", "team_id": "blue", **MOMENT},
        "Cloud9 were recorded in Mid Top in 8 of 12 attack rounds. Viper used Toxic Screen from A Lobby in 6 of 12 "
        "attack rounds. Cloud9 were recorded in B Main in 7 of 12 attack rounds.",
    ),
    "heat_map": (
        HEAT_MAP | {"region": BOX},
        "Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds.",
    ),
    "heat_map, picked rounds": (
        heat(kind="kills", part=None, rounds=[4, 9, 14]),
        "Sentinels got a kill in B Site in 2 of 2 defense rounds. Sentinels got a kill in B Boat House in 1 of 2 "
        "defense rounds. Only a few rounds. Counted over rounds 4, 9 only.",
    ),
    "heat_player": (
        {"kind": "heat_player", "heatmap": HEAT | {"player_id": "pell", "kind": "deaths"}, "moment": None},
        "Pell died in A Tree before the plant in 3 of 12 defense rounds. Pell died in Mid Bottom before the plant in "
        "2 of 12 defense rounds.",
    ),
    "heat_players": (
        {"kind": "heat_players", "heatmap": HEAT, "moment": None},
        "Baxley was recorded in A Window before the plant in 12 of 12 defense rounds. Pell was recorded in A Tree "
        "before the plant in 12 of 12 defense rounds. Wrenna was recorded in Mid Market before the plant in 12 of 12 "
        "defense rounds.",
    ),
    "heat_notes, the coach's team by default": (
        {"kind": "heat_notes", "heatmap": HEAT | {"team_id": None}, "moment": None},
        "Cloud9 were recorded in A Window before the plant in 10 of 10 defense rounds. Cloud9 were recorded in B Site "
        "before the plant in 10 of 10 defense rounds. Cloud9 were recorded in Mid Market before the plant in 10 of 10 "
        "defense rounds.",
    ),
    "utility_map": (
        {"kind": "utility_map", "utility": TURRET, "moment": None, "region": BOX, "drawings": []},
        TURRET_TEXT,
    ),
    "utility_places": (
        {"kind": "utility_places", "utility": TURRET | {"place": "named:B Site"}, "moment": None},
        TURRET_TEXT,
    ),
    "utility_choice": (
        {"kind": "utility_choice", "utility": TURRET, "moment": None},
        "Juno used Turret in 12 of 12 defense rounds. Juno used Nanoswarm in 8 of 12 defense rounds. Juno used "
        "Alarmbot in 4 of 12 defense rounds.",
    ),
    "utility_choice, the opponent by default": (
        {
            "kind": "utility_choice",
            "utility": TURRET | {"team_id": None, "player_id": None, "agent": None, "ability_id": None},
            "moment": None,
        },
        "KAY/O used ZERO/point in 12 of 12 defense rounds. Killjoy used Turret in 12 of 12 defense rounds. Omen used "
        "Dark Cover in 12 of 12 defense rounds.",
    ),
    "duel": ({"kind": "duel", **PAIR, "moment": None}, DUEL_TEXT),
    "duels_table": (
        {"kind": "duels_table", "moment": None},
        "Orrin won 7 of 10 fights against Juno over 22 rounds. Solace won 6 of 10 fights against Kite over 22 rounds. "
        "Baxley won 6 of 9 fights against Marlo over 22 rounds.",
    ),
    "stats_map, duels": (
        {"kind": "stats_map", "stats": "duels", "pair": PAIR, "moment": None, **WHOLE_MAP},
        DUEL_TEXT,
    ),
    "stats_map, economy": (
        economy_map(7),
        "Cloud9 got a kill in A Main in 1 of 1 round. Sentinels got a kill in A Rafters in 1 of 1 round. Cloud9 died "
        "in A Site in 1 of 1 round. Counted over round 7 only.",
    ),
    "economy_chart": (
        {"kind": "economy_chart", "moment": None},
        "Cloud9 played a full buy in 15 of 22 rounds. Sentinels played a full buy in 12 of 22 rounds. Cloud9 played a "
        "half buy in 3 of 22 rounds.",
    ),
    "economy_team": (
        {"kind": "economy_team", **IN_ROUND_4},
        "Sentinels played an eco in 1 of 1 round. Sentinels had a Classic at the end of the buy phase in 1 of 1 round. "
        "Sentinels had a Phantom at the end of the buy phase in 1 of 1 round. Counted over round 4 only.",
    ),
    "economy_player": (
        {"kind": "economy_player", "player_id": "juno", **IN_ROUND_4},
        "Juno had a Classic at the end of the buy phase in 1 of 1 round. Juno had a Phantom at the end of the buy "
        "phase in 1 of 1 round. Counted over round 4 only.",
    ),
}


def test_every_kind_of_snapshot_has_a_case():
    kinds = {view["kind"] for view, _ in SNAPSHOTS.values()}
    assert kinds == set(VIEW.json_schema()["discriminator"]["mapping"])


@pytest.mark.parametrize("name", SNAPSHOTS)
def test_snapshots_own_count_is_the_note_when_the_model_writes_none(name):
    view, text = SNAPSHOTS[name]
    note, model = write(view, [GIVE_UP])
    assert note.text == text
    # The model read the snapshot's view and its counts, and could only pick from them.
    [turn] = model.turns
    assert "Looking at:" in turn.messages[0]["content"]
    assert "\nC1." in turn.messages[0]["content"]
    assert [tool["function"]["name"] for tool in turn.tools] == ["write_answer"]


def test_box_is_counted_at_the_places_of_the_marks_in_it():
    # Every Spycam in this box round A Rafters was used from A Site.
    note, _ = write(utility_map(SPYCAM, around("A Rafters", 1500)), [GIVE_UP])
    assert note.text == "Tamsin used Spycam from A Site, facing A Main, in 10 of 10 defense rounds."


def replay_box(round_number, seconds, x, y, reach):
    """A box round a point of the Replay's map."""
    region = {"x_min": x - reach, "x_max": x + reach, "y_min": y - reach, "y_max": y + reach}
    return CASE["view"] | {"round_number": round_number, "seconds": seconds, "region": region}


def replay_samples(round_number):
    data = CatalogGameSource(sample_catalog()).read_game(GAME)[1][round_number]
    return data.started_at, data.timeline(GAME).players


@pytest.mark.parametrize("round_number", [2, 6, 14, 20])
def test_replay_box_is_about_the_team_whose_players_are_in_it(round_number):
    started, samples = replay_samples(round_number)
    last = {sample.player_id: sample for sample in samples if (sample.at - started).total_seconds() <= 36}
    for sample in last.values():
        x, y = sample.position.x, sample.position.y
        near = {
            other.team_id
            for other in last.values()
            if abs(other.position.x - x) < 900 and abs(other.position.y - y) < 900
        }
        if len(near) == 2:
            continue
        note, _ = write(replay_box(round_number, 36, x, y, 300), [GIVE_UP])
        if note.text is not None:
            assert ("Cloud9" in note.text) == (sample.team_id == "blue")
            assert " in 0 of " not in note.text


def test_replay_box_finds_a_player_on_the_way_between_two_recorded_places():
    started, samples = replay_samples(7)
    own = [sample for sample in samples if sample.player_id == samples[0].player_id]
    first, second = max(
        pairwise(own), key=lambda pair: math.dist(*((item.position.x, item.position.y) for item in pair))
    )
    halfway = (first.at + (second.at - first.at) / 2 - started).total_seconds()
    x, y = (first.position.x + second.position.x) / 2, (first.position.y + second.position.y) / 2
    note, _ = write(replay_box(7, halfway, x, y, 100), [GIVE_UP])
    assert note.text


def test_replay_box_finds_a_player_whose_place_was_recorded_again_on_the_way():
    # The feed repeats Kite's place until 1:30, and by 1:35 the map has them most of the way to the next.
    note, _ = write(replay_box(10, 95.6, -1322, -2600, 300), [GIVE_UP])
    assert "Cloud9" in note.text


def test_replay_box_finds_a_player_where_they_stayed_and_not_on_the_way_they_take_later():
    # Kite got to a place at 0:38, throws from it at 1:27 and 1:29, and leaves it after that.
    for seconds in (70, 88.5):
        note, _ = write(replay_box(10, seconds, -1270, -940, 200), [GIVE_UP])
        assert "Cloud9" in note.text
    note, _ = write(replay_box(10, 88.5, -1320, -2670, 300), [GIVE_UP])
    assert note.text is None


def test_replay_box_never_says_a_team_it_shows_was_never_there():
    note, _ = write(replay_box(17, 84.3, 2246, -4867, 300), [GIVE_UP])
    assert (note.text, note.reason) == (None, "Little homie found nothing it can count in this snapshot.")


def test_replay_box_counts_a_player_between_two_places_once():
    # The feed's last place for this player is in B Site, and on the way to the next the map draws them in B Boat House.
    # They are alone in the box.
    region = {"x_min": -3722, "x_max": -2280, "y_min": -7580, "y_max": -7308}
    _, model = write(CASE["view"] | {"round_number": 1, "seconds": 48, "region": region}, [GIVE_UP])
    given = model.turns[0].messages[0]["content"]
    assert "recorded in B Site" in given
    assert "recorded in B Boat House" not in given


def test_replay_box_names_a_spawn_only_when_nobody_in_it_is_elsewhere():
    # The feed's last place for a player is their spawn, and the map draws them on the way out of it.
    region = {"x_min": -860, "x_max": 257, "y_min": -9399, "y_max": -8362}
    note, _ = write(CASE["view"] | {"round_number": 8, "seconds": 38, "region": region}, [GIVE_UP])
    assert "recorded in B Site" in note.text
    assert "Spawn" not in note.text


@pytest.mark.parametrize("in_the_game", [True, False])
def test_replay_box_never_guesses_the_team_of_an_ability(monkeypatch, in_the_game):
    def without_tamsin(self, game_id, **kwargs):
        found = timeline(self, game_id, **kwargs)
        if self.number != 1:
            return found
        team = {} if in_the_game else {"team_id": None}
        roster = [item.model_copy(update=team) if item.player_id == "tamsin" else item for item in found.roster]
        players = [item for item in found.players if item.player_id != "tamsin"]
        return found.model_copy(update={"players": players, "roster": roster})

    timeline = RoundData.timeline
    monkeypatch.setattr(RoundData, "timeline", without_tamsin)
    # Only a Spycam of the coach's own Tamsin, who has no other record in this round.
    alone, _ = write(replay_box(1, 42, -1100, -1610, 100), [GIVE_UP])
    # Other players are in this one.
    among, _ = write(replay_box(1, 42, -1100, -1610, 3000), [GIVE_UP])
    left_out = "Left out 1 ability use in the box: the match data doesn't say which team used it."
    if in_the_game:
        # The game's own list of players gives the team.
        assert "Cloud9 were recorded" in alone.text
        assert left_out not in among.text
    else:
        assert (alone.text, alone.reason) == (None, NO_TEAM)
        assert left_out in among.text


def test_spawn_is_counted_only_when_the_snapshot_is_of_it():
    note, model = write(HEAT_MAP, [GIVE_UP])
    assert "Spawn" not in model.turns[0].messages[0]["content"]
    note, _ = write(HEAT_MAP | {"region": around("Defender Side Spawn")}, [GIVE_UP])
    assert note.text == "Sentinels were recorded in Defender Side Spawn before the plant in 12 of 12 defense rounds."


@pytest.mark.parametrize(
    ("round_number", "text"),
    [
        (1, "Cloud9 died in B Main in 1 of 1 round. Counted over round 1 only."),
        (20, "Sentinels died in B Main in 1 of 1 round. Counted over round 20 only."),
        (
            14,
            "Sentinels got a kill in B Main in 1 of 1 round. Sentinels died in B Main in 1 of 1 round. Counted over "
            "round 14 only.",
        ),
    ],
)
def test_economy_map_counts_both_ends_of_each_kill_and_only_what_happened(round_number, text):
    note, model = write(economy_map(round_number, around("B Main")), [GIVE_UP])
    assert note.text == text
    assert " in 0 of " not in model.turns[0].messages[0]["content"]


def test_economy_box_says_only_whose_kills_and_deaths_are_in_it():
    box = {"x_min": -3211, "x_max": -2650, "y_min": -7886, "y_max": -7497}
    note, _ = write(economy_map(6, box), [GIVE_UP])
    assert "Sentinels died" not in note.text


def test_model_picks_the_rows_and_code_writes_them():
    note, _ = write(HEAT_MAP, [call("write_answer", rows=["C1.7", "C1.2"])])
    assert note.text == (
        "Sentinels were recorded in A Garden before the plant in 12 of 12 defense rounds. "
        "Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds."
    )


def test_model_cannot_count_anything_else():
    # Its own counts, of another pair or team, would be of something the snapshot doesn't show.
    model = ScriptedModel(
        [[call("duels", round_set="R3"), call("write_answer", rows=["C2.1", "C1.99"])]],
        validate=False,
    )
    view = VIEW.validate_python(SNAPSHOTS["duel"][0])
    note = write_note(view, model, CatalogGameSource(sample_catalog()), GAME, "blue")
    assert note.text == DUEL_TEXT
    assert len(model.turns) == 1


def test_model_cannot_pick_a_row_it_was_not_given():
    first, model = write(HEAT_MAP, [GIVE_UP])
    given = model.turns[0].messages[0]["content"]
    # The rows left out of the list, such as a spawn's, keep their numbers.
    spawn_rows = [f"C1.{number}" for number in range(1, 16) if f"C1.{number} " not in given]
    assert spawn_rows
    note, _ = write(HEAT_MAP, [call("write_answer", rows=spawn_rows[:5])])
    assert note == first


def test_note_has_at_most_three_sentences_and_calls_a_small_sample_small():
    note, _ = write(heat(rounds=[1, 2, 3, 4, 9, 14]), [call("write_answer", rows=["C1.2", "C1.3", "C1.4", "C1.5"])])
    assert note.text.count(" in 5 of 5 defense rounds.") == 3
    assert note.text.endswith("Counted over rounds 1-4, 9 only. Small sample: 5 rounds.")


def test_nothing_the_model_words_reaches_the_note():
    words = "Haunt wins the site in 9 of 10 rounds because it reveals players."
    options = [{"agent": "Fade", "ability": "Haunt", "text": words}]
    note, _ = write(HEAT_MAP, [call("write_answer", rows=["C1.2"], options=options)])
    assert note.text == "Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds."


@pytest.mark.parametrize("wrong", ["in 11 of 12 defense rounds.", "in 12 of 12 defense rounds because they won."])
def test_no_sentence_reaches_the_note_unchecked(monkeypatch, wrong):
    monkeypatch.setattr(tables, "sentence", lambda *_: f"Sentinels were recorded in B Site before the plant {wrong}")
    note, model = write(HEAT_MAP | {"region": BOX})
    assert (note.text, note.reason) == (None, NOTHING_COUNTED)
    assert model.turns == []


def test_model_out_of_time_leaves_the_snapshots_own_count():
    note, _ = write(HEAT_MAP | {"region": BOX}, [ModelTimeout()])
    assert note.text == SNAPSHOTS["heat_map"][1]


def test_counting_and_writing_share_one_time_limit():
    clock = Clock()
    source = CatalogGameSource(sample_catalog())
    read = source.read_game

    def slow_read(game_id):
        clock.now += 1
        return read(game_id)

    source.read_game = slow_read
    started = clock.now
    left = []

    class TimedModel(ScriptedModel):
        def reply(self, messages, tools, *, seconds):
            left.append((seconds, started + 60 - clock.now))
            return super().reply(messages, tools, seconds=seconds)

    write_note(VIEW.validate_python(HEAT_MAP), TimedModel([GIVE_UP]), source, GAME, "blue", clock=clock)
    assert clock.now > started
    assert [given for given, _ in left] == pytest.approx([remaining for _, remaining in left])

    note, model = write(HEAT_MAP, source=source, clock=clock, seconds=2)
    assert note.reason == OUT_OF_TIME
    assert model.turns == []


@pytest.mark.parametrize(
    ("view", "reason"),
    [
        (HEAT_MAP | {"region": FAR_OFF}, EMPTY_BOX),
        (utility_map(SPYCAM, around("B Main")), EMPTY_BOX),
        (economy_map(2, around("B Main")), EMPTY_BOX),
        (CASE["view"] | {"region": around("B Main", 600)}, EMPTY_BOX),
        # The place kept in the WHERE list can't be named, or the box is on none of its uses.
        (utility_map(TURRET | {"place": "elsewhere:"}), NO_PLACE),
        ({"kind": "utility_places", "utility": TURRET | {"place": "no_position:"}, "moment": None}, NO_PLACE),
        (utility_map(TURRET | {"place": "named:A Site"}, BOX), EMPTY_BOX),
        # No count is of one pair's fights in a place, and the whole map's isn't what the box shows.
        *(
            (SNAPSHOTS["stats_map, duels"][0] | {"region": around(name)}, WHOLE_MAP_ONLY)
            for name in ("A Site", "Mid Top")
        ),
        (heat(rounds=[1, 2], part="after_plant"), NO_PLANT),
        (heat(other_games=["practice.1.ascent"]), OTHER_GAMES),
        (heat(rounds=[]), NO_ROUNDS_PICKED),
        (heat(rounds=[99]), NOT_ON_RECORD),
        (heat(team_id="unknown"), OTHER_TEAM),
        ({"kind": "duel", **PAIR, "row_player_id": "unknown", "moment": None}, NOTHING_COUNTED),
        ({"kind": "replay_map", "round_number": 99, "seconds": 0, **WHOLE_MAP}, NOT_ON_RECORD),
        ({"kind": "economy_team", **IN_ROUND_4, "round_number": 99}, NOT_ON_RECORD),
    ],
)
def test_nothing_to_count_gives_a_reason_without_asking_the_model(view, reason):
    note, model = write(view)
    assert (note.text, note.reason) == (None, reason)
    assert model.turns == []


def test_game_that_cannot_be_read_says_so():
    def unreadable(_entry):
        raise PickError("Invented problem.")

    note, model = write(HEAT_MAP, source=CatalogGameSource(sample_catalog(), reader=unreadable))
    assert note.reason == UNREADABLE
    assert model.turns == []


def test_question_to_the_model_narrows_no_rows():
    # A side, buy level, team or winner in it would turn down rows that fit the snapshot.
    asked = AskedRounds.of(NOTE_QUESTION, {"blue": "Cloud9", "sentinels": "Sentinels"}, "blue")
    assert asked == AskedRounds([], [], set(), [], None, None, None, None)


def test_route_returns_the_note(client_for):  # noqa: F811
    model = RouteModel([call("write_answer", rows=["C1.1"])])
    response = client_for(model).post(ROUTE, json={"team_id": "blue", "view": SNAPSHOTS["duel"][0]})
    assert response.status_code == 200
    assert response.json() == {"text": DUEL_TEXT, "reason": None}
    assert model.entries == 1


def test_route_gives_a_reason_without_starting_the_model(client_for):  # noqa: F811
    model = RouteModel(start_error=ModelUnavailable("Little homie's model isn't installed on this computer."))
    response = client_for(model).post(ROUTE, json={"team_id": "blue", "view": heat(rounds=[])})
    assert response.status_code == 200
    assert response.json() == {"text": None, "reason": NO_ROUNDS_PICKED}
    assert model.entries == 0


def test_route_checks_game_team_and_view_before_the_model(client_for):  # noqa: F811
    model = RouteModel()
    client = client_for(model)
    body = {"team_id": "blue", "view": HEAT_MAP}
    for route, sent, status in [
        ("/games/unknown/snapshot-note", body, 404),
        (ROUTE, body | {"team_id": "unknown"}, 404),
        (ROUTE, body | {"view": {"kind": "unknown"}}, 422),
        (ROUTE, {"team_id": "blue"}, 422),
    ]:
        assert client.post(route, json=sent).status_code == status
    assert model.entries == 0


def test_route_reports_model_unavailable(client_for):  # noqa: F811
    model = RouteModel(start_error=ModelUnavailable("Little homie's model stopped."))
    response = client_for(model).post(ROUTE, json={"team_id": "blue", "view": HEAT_MAP})
    assert response.status_code == 503
    assert response.json() == {"detail": "Little homie's model stopped."}


@pytest.mark.parametrize("note_first", [True, False])
def test_a_note_and_a_question_never_run_together(client_for, note_first):  # noqa: F811
    entered, release = Event(), Event()

    class WaitingModel(RouteModel):
        def reply(self, *args, **kwargs):
            entered.set()
            assert release.wait(timeout=10)
            return super().reply(*args, **kwargs)

    client = client_for(WaitingModel([GIVE_UP] * 2))
    note = (ROUTE, {"team_id": "blue", "view": HEAT_MAP})
    question = (ASK, QUESTION)
    first, second = (note, question) if note_first else (question, note)
    with ThreadPoolExecutor(max_workers=2) as pool:
        running = pool.submit(client.post, first[0], json=first[1])
        try:
            assert entered.wait(timeout=10)
            busy = pool.submit(client.post, second[0], json=second[1]).result(timeout=5)
            assert busy.status_code == 409
            assert busy.json()["detail"].startswith("Little homie is still")
        finally:
            release.set()
        assert running.result(timeout=10).status_code == 200


def test_route_needs_sign_in_and_is_closed_on_the_hosted_site(tmp_path):
    body = {"team_id": "blue", "view": HEAT_MAP}
    signed_out = TestClient(create_app(tmp_path, model=RouteModel()), base_url="http://127.0.0.1")
    assert signed_out.post(ROUTE, json=body).status_code == 401
    hosted = TestClient(create_app(hosted=True), base_url="http://127.0.0.1")
    assert hosted.post(ROUTE, json=body).status_code == 404
    assert "/games/{game_id}/snapshot-note" not in hosted.app.openapi()["paths"]
