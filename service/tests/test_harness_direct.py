"""Clear whole-round questions plain code answers without the model, with invented games only."""

from contextlib import contextmanager
from copy import deepcopy
from dataclasses import replace
from itertools import product

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import GAME, GIVE_UP, ask
from test_harness_find import GAME_ID, variant_runner
from test_harness_match_counts import teammates
from test_harness_spike import drill
from test_service import starter as starter

from scouter.catalog import sample_catalog
from scouter.harness.answer import _Question
from scouter.harness.asked_count import match_question, names_sides
from scouter.harness.model import HeldModel, ModelUnavailable
from scouter.harness.scope import AskedRounds
from scouter.harness.source import CatalogGameSource

TEAMS = {"blue": "Cloud9", "sentinels": "Sentinels"}
COUNTED = "Already counted for this question:"


def direct(question, **seen):
    """The answer, which fails if the model is asked."""
    return ask(ScriptedModel(), question=question, **seen)


def asked_the_model(question, **seen):
    model = ScriptedModel([GIVE_UP] * 3)
    answer = ask(model, question=question, **seen)
    assert model.turns and not answer.claims
    return answer, " ".join(str(message["content"]) for message in model.turns[0].messages)


@pytest.mark.parametrize(
    "question,facts",
    [
        ("How many rounds did we win?", [("Cloud9 won 13 of 22 rounds.", "Cloud9")]),
        ("How many attack rounds did they win?", [("Sentinels won 2 of 10 attack rounds.", "Sentinels on attack")]),
        ("How many rounds did we lose on defense?", [("Cloud9 won 8 of 10 defense rounds.", "Cloud9 on defense")]),
        # Both sides' rounds are one count, not one for each side.
        (
            "How many pistol rounds did we win?",
            [("Cloud9 won 1 of 2 pistol rounds. Only a few rounds.", "Cloud9, pistol rounds")],
        ),
        ("Who got the most kills on our team?", [("Quill got 18 kills over 22 rounds.", "Cloud9")]),
        ("Who had the fewest deaths on our team?", [("Quill died 11 times over 22 rounds.", "Cloud9")]),
        # Each team's players are counted over their own team's defense rounds.
        ("Who got the most kills on defense?", [("Juno got 14 kills over 12 defense rounds.", "Sentinels on defense")]),
        # One ranking for both teams, though our ecos were all on one side.
        ("Who got the most kills on ecos?", [("Solace got 7 kills over 6 eco rounds.", "Sentinels, eco rounds")]),
        (
            "Who had the most kills and the most deaths?",
            [
                ("Juno got 18 kills over 22 rounds.", "Sentinels"),
                ("Quill got 18 kills over 22 rounds.", "Cloud9"),
                ("Juno died 17 times over 22 rounds.", "Sentinels"),
            ],
        ),
        (
            "How many kills and how many deaths did Quill have?",
            [("Quill got 18 kills over 22 rounds.", "Cloud9"), ("Quill died 11 times over 22 rounds.", "Cloud9")],
        ),
    ],
)
def test_clear_questions_are_answered_without_the_model(question, facts):
    answer = direct(question)
    assert answer.status == "answered" and not answer.left_out
    assert [(fact.text, fact.counted_over) for fact in answer.claims] == facts
    for fact in answer.claims:
        assert fact.out_of and fact.ticks and fact.rounds is not None


@pytest.mark.parametrize(
    "question,calls,rows",
    [
        ("How many rounds did we win on attack?", [call("rounds_won", round_set="R5")], ["C1.1"]),
        (
            "Who got the most kills?",
            [call("kill_totals", round_set=name, kind="kills") for name in ("R6", "R3")],
            ["C2.1", "C1.1"],
        ),
        # "Normally" asks about a habit, so the answer says it is one game only.
        (
            "How many kills did Quill normally have this game?",
            [call("kill_totals", round_set="R6", kind="kills", player="Quill")],
            ["C1.1"],
        ),
    ],
)
def test_the_answer_is_the_one_the_model_would_have_picked(monkeypatch, question, calls, rows):
    answer = direct(question)
    monkeypatch.setattr(_Question, "count_directly", lambda _: (None, []))
    picked = ask(ScriptedModel([*calls, call("write_answer", rows=rows)]), question=question)
    assert answer == picked
    assert bool(answer.notes) == ("normally" in question)


@pytest.mark.parametrize(
    "question,seen",
    [
        # A word it doesn't know, a place, a gun, a part of the round or another team's buy.
        ("How many rounds did we barely win?", {}),
        ("How many kills did Quill get on B?", {}),
        ("How many kills did Quill get with the Vandal?", {}),
        ("How many kills did Quill get after the plant?", {}),
        ("How many rounds did we win on their ecos?", {}),
        ("How many kills did Nobody get?", {}),
        # The side is named, and the words that find sides miss it here.
        ("How many attack non-pistol rounds did we win?", {}),
        # It can mean the place.
        ("Who got the most kills?", {"highlighted": ["B Site"]}),
    ],
)
def test_unclear_questions_still_go_to_the_model(question, seen):
    _, prompt = asked_the_model(question, **seen)
    assert COUNTED not in prompt


@pytest.mark.parametrize(
    "question,fact",
    [
        ("How many non  pistol rounds did we win?", "Cloud9 won 12 of 20 rounds."),
        ("How many rounds did we win on full  buys?", "Cloud9 won 9 of 15 full buy rounds."),
        ("How many kills did Quill get on full\nbuys?", "Quill got 13 kills over 15 full buy rounds."),
        ("How many kills did Quill get on full\u00a0buys?", "Quill got 13 kills over 15 full buy rounds."),
        ("How many \u00e9co rounds did we win?", "Cloud9 won 1 of 2 eco rounds. Only a few rounds."),
    ],
)
def test_spaces_and_accents_never_lose_the_kind_of_buy(question, fact):
    (claim,) = direct(question).claims
    assert claim.text == fact and claim.counted_over != "Cloud9"


@pytest.mark.parametrize(
    "question", ["How many kills did Quill have pistols?", "How many deaths did Quill have the pistol?"]
)
def test_a_buy_the_filters_read_as_a_gun_goes_to_the_model(question):
    _, prompt = asked_the_model(question)
    assert COUNTED not in prompt


@pytest.mark.parametrize("ends", ["most kills and the fewest", "fewest kills and the most"])
def test_an_unnamed_leader_is_never_replaced_by_the_next_player(starter, ends):
    # The unnamed player, who shares an agent with a teammate, has the only kill.
    source = teammates(starter, nameless=True, agent="Sage")
    asked_the_model(f"Who got the {ends} kills on their team?", source=source, game=GAME_ID)


def test_players_level_on_kills_are_shown_once(starter):
    question = "Who got the most kills and the fewest kills on our team?"
    answer = direct(question, source=teammates(starter), game=GAME_ID)
    assert [claim.text for claim in answer.claims] == ["Kite got 0 kills over 2 rounds. Only a few rounds."]


def test_a_ranking_says_which_rounds_of_the_other_team_it_could_not_count():
    def change(game, detail, data):
        theirs = [team for info in detail.rounds for team in info.teams if team.team_id == "sentinels"]
        for team in [team for team in theirs if (team.loadout_value or 0) >= 17_500][2:]:
            team.loadout_value = None

    answer = direct("Who got the most kills on full buys?", source=renamed(change))
    assert [claim.text for claim in answer.claims] == ["Quill got 13 kills over 15 full buy rounds."]
    assert answer.notes == [
        "Kills - Sentinels, full buy rounds: Left out rounds 6-8, 10-12, 15, 17, 19-20: buy level not recorded."
    ]


def test_a_highlighted_place_does_not_change_how_many_rounds_were_won():
    assert [fact.text for fact in direct("What's our record?", highlighted=["B Site"]).claims] == [
        "Cloud9 won 13 of 22 rounds."
    ]


def test_a_part_with_no_rounds_goes_to_the_model_with_what_was_counted():
    # Our ecos were all on one side.
    _, prompt = asked_the_model("How many rounds did we win on our ecos on attack and defense?")
    assert COUNTED in prompt


def test_an_unknown_total_goes_to_the_model_and_is_never_a_number():
    detail, data = drill()
    data[1] = deepcopy(data[1])
    object.__setattr__(data[1], "ended", False)
    source = variant_runner(detail, data).source
    answer, prompt = asked_the_model("How many kills did Kite get on attack?", source=source, game=GAME_ID)
    assert answer.status == "no_answer"
    assert COUNTED in prompt and "round end not recorded" in prompt
    # The coach still reads why, though the model ran no count itself.
    assert answer.notes == [
        "Kills by Kite - Cloud9 on attack: the total could not be checked. Left out round 1: round end not recorded."
    ]


def renamed(change):
    """The sample game with other names for its teams or players."""
    listing = deepcopy(sample_catalog())
    source = CatalogGameSource(listing)
    detail, data = deepcopy(source.read_game(GAME))
    change(listing.entries[GAME].game, detail, data)
    return CatalogGameSource(listing, lambda _: (detail, data))


def test_two_teams_with_one_name_go_to_the_model():
    def change(game, detail, data):
        for team in (*game.teams, *detail.game.teams):
            team.name = "Cloud9"

    asked_the_model("How many rounds did Cloud9 win?", source=renamed(change))


def test_two_players_with_one_name_go_to_the_model():
    def named_quill(edit):
        return replace(edit, value="Quill") if edit.field == "name" else edit

    def change(game, detail, data):
        for info in data.values():
            for player in info.roster:
                if player.player_id == "juno":
                    player.name = "Quill"
            for update in (update for frame in info.frames for update in frame.players):
                if update.player_id == "juno":
                    update.edits = tuple(map(named_quill, update.edits))

    asked_the_model("How many kills did Quill get?", source=renamed(change))


def test_a_tie_too_long_to_show_says_how_many_more_there_are():
    answer = direct("Who got the fewest kills on attack pistols?")
    assert len(answer.claims) == 5 and all(" got 0 kills " in fact.text for fact in answer.claims)
    assert answer.notes == ["3 other players are tied with these."]


def test_the_model_is_never_got_ready_for_these():
    class Broken:
        @contextmanager
        def in_use(self):
            raise ModelUnavailable("It can't load.")
            yield

    with HeldModel(Broken()) as model:
        answer = ask(model, question="How many rounds did we win on attack?", clock=model.clock)
    assert [fact.text for fact in answer.claims] == ["Cloud9 won 5 of 12 attack rounds."]


SIDES = {
    "attacker": ["attack", "attacking", "offense", "offence", "offensive"],
    "defender": ["defense", "defence", "defensive", "defending"],
}
BUYS = {
    "pistol": ["pistol", "pistols"],
    "non-pistol": ["non-pistol", "non pistol", "nonpistol"],
    "eco": ["eco", "ecos", "save", "saving"],
    "half buy": ["half buy", "half-buys", "force buy", "force-buys", "force"],
    "full buy": ["full buy", "full buys"],
}


def test_every_side_and_buy_it_takes_is_the_one_the_words_name():
    sides = [(None, ""), *((side, word) for side, words in SIDES.items() for word in words)]
    buys = [(None, ""), *((buy, word) for buy, words in BUYS.items() for word in words)]
    taken = 0
    for (side, side_word), (buy, buy_word) in product(sides, buys):
        rounds = " ".join(filter(None, [side_word, buy_word, "rounds"]))
        for question in (f"How many {rounds} did we win?", f"How many kills did Quill get on {rounds}?"):
            if match_question(question, TEAMS, "blue", {"Quill": "blue"}) is None:
                continue
            asked = AskedRounds.of(question, TEAMS, "blue")
            if names_sides(question, asked.sides):
                taken += 1
                assert (asked.sides, asked.buys) == ([side] if side else [], [buy] if buy else []), question
    assert taken > 100
