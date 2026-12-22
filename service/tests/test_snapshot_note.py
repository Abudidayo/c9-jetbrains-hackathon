"""Little homie's note on a snapshot, on the invented sample and a scripted model."""

from concurrent.futures import ThreadPoolExecutor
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
from scouter.harness import tables
from scouter.harness.answer import UNREADABLE
from scouter.harness.model import ModelTimeout, ModelUnavailable
from scouter.harness.note import (
    NO_PLACE,
    NO_ROUNDS_PICKED,
    NOT_ON_RECORD,
    NOTHING_COUNTED,
    OTHER_GAMES,
    OTHER_TEAM,
    OUT_OF_TIME,
    write_note,
)
from scouter.harness.note import (
    QUESTION as NOTE_QUESTION,
)
from scouter.harness.scope import AskedRounds
from scouter.harness.source import CatalogGameSource
from scouter.library import PickError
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
ROUND_4 = "in 1 of 1 round. Only a few rounds."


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
        "Sentinels got a kill in B Site in 2 of 2 defense rounds. Only a few rounds. Sentinels got a kill in B Boat "
        "House in 1 of 2 defense rounds. Only a few rounds. Counted over rounds 4, 9 only.",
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
        {"kind": "stats_map", "stats": "economy", "pair": None, "moment": MOMENT, **WHOLE_MAP},
        f"Cloud9 got a kill in A Main {ROUND_4} Sentinels got a kill in A Rafters {ROUND_4} Cloud9 got a kill in A "
        f"Site {ROUND_4} Counted over round 7 only.",
    ),
    "economy_chart": (
        {"kind": "economy_chart", "moment": None},
        "Cloud9 played a full buy in 15 of 22 rounds. Sentinels played a full buy in 12 of 22 rounds. Cloud9 played a "
        "half buy in 3 of 22 rounds.",
    ),
    "economy_team": (
        {"kind": "economy_team", **IN_ROUND_4},
        f"Sentinels played an eco {ROUND_4} Sentinels had a Classic at the end of the buy phase {ROUND_4} Sentinels "
        f"had a Phantom at the end of the buy phase {ROUND_4} Counted over round 4 only.",
    ),
    "economy_player": (
        {"kind": "economy_player", "player_id": "juno", **IN_ROUND_4},
        f"Juno had a Classic at the end of the buy phase {ROUND_4} Juno had a Phantom at the end of the buy phase "
        f"{ROUND_4} Counted over round 4 only.",
    ),
}


def test_every_kind_of_snapshot_has_a_case():
    kinds = {view["kind"] for view, _ in SNAPSHOTS.values()}
    assert kinds == set(VIEW.json_schema()["discriminator"]["mapping"])


@pytest.mark.parametrize("name", SNAPSHOTS)
def test_snapshots_own_count_is_the_note_when_the_model_writes_none(name):
    view, text = SNAPSHOTS[name]
    note, model = write(view, [GIVE_UP, GIVE_UP])
    assert note.text == text
    # The model read the snapshot's counts and its view before its first turn, and none of them was turned down.
    messages = model.turns[0].messages
    counted = [message["content"] for message in messages if message["role"] == "tool"]
    assert counted and all(content.startswith("C") for content in counted)
    assert "Looking at:" in messages[0]["content"]


def test_model_picks_the_rows_and_code_writes_them():
    note, _ = write(HEAT_MAP, [call("write_answer", rows=["C1.7", "C1.2"])])
    assert note.text == (
        "Sentinels were recorded in A Garden before the plant in 12 of 12 defense rounds. "
        "Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds."
    )


def test_model_can_run_more_counts_and_the_note_says_which_rounds_they_are():
    note, _ = write(
        {"kind": "duel", **PAIR, "moment": None},
        [
            call("find_rounds", team="Cloud9", winner="opponent"),
            call("duels", round_set="R7", player="Kite", against="Juno"),
            call("write_answer", rows=["C2.1"]),
        ],
    )
    assert note.text == (
        "Juno won 3 of 4 fights against Kite over 9 rounds. Counted over Cloud9, won by the opponent. "
        "Small sample: 9 rounds."
    )


def test_note_has_at_most_three_sentences_and_calls_a_small_sample_small():
    note, _ = write(heat(rounds=[1, 2, 3, 4, 9, 14]), [call("write_answer", rows=["C1.2", "C1.3", "C1.4", "C1.5"])])
    assert note.text.count(" in 5 of 5 defense rounds.") == 3
    assert note.text.endswith("Counted over rounds 1-4, 9 only. Small sample: 5 rounds.")


@pytest.mark.parametrize(
    "words",
    ["Haunt reveals players in 9 of 10 rounds.", "Haunt wins the site because it reveals players."],
    ids=["made-up number", "cause"],
)
def test_draft_with_a_made_up_number_or_a_cause_goes_back_and_never_reaches_the_note(words):
    draft = call("write_answer", rows=["C1.2"], options=[{"agent": "Fade", "ability": "Haunt", "text": words}])
    note, model = write(HEAT_MAP, [call("agent_abilities", agents=["Fade"]), draft, draft, draft])
    assert len(model.turns) == 4
    assert "option 1:" in model.turns[2].messages[-1]["content"]
    assert note.text == "Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds."


@pytest.mark.parametrize("wrong", ["in 11 of 12 defense rounds.", "in 12 of 12 defense rounds because they won."])
def test_no_sentence_reaches_the_note_unchecked(monkeypatch, wrong):
    monkeypatch.setattr(tables, "sentence", lambda *_: f"Sentinels were recorded in B Site before the plant {wrong}")
    note, model = write(HEAT_MAP | {"region": BOX})
    assert (note.text, note.reason) == (None, NOTHING_COUNTED)
    assert model.turns == []


def test_unknown_row_is_refused_and_the_snapshots_count_is_used():
    note, model = write(HEAT_MAP | {"region": BOX}, [call("write_answer", rows=["C9.1"])] * 3)
    assert "Unknown row" in model.turns[1].messages[-1]["content"]
    assert note.text == SNAPSHOTS["heat_map"][1]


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

    write_note(VIEW.validate_python(HEAT_MAP), TimedModel([GIVE_UP] * 2), source, GAME, "blue", clock=clock)
    assert clock.now > started
    assert [given for given, _ in left] == pytest.approx([remaining for _, remaining in left])

    note, model = write(HEAT_MAP, source=source, clock=clock, seconds=2)
    assert note.reason == OUT_OF_TIME
    assert model.turns == []


@pytest.mark.parametrize(
    ("view", "reason"),
    [
        (HEAT_MAP | {"region": FAR_OFF}, NO_PLACE),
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
