"""The count a question asks for, where the real model has sent another one or given up."""

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import CASES, GIVE_UP, ask

from scouter.harness.asked_count import HAD_A_GUN, KILLS_WITH_A_GUN, WHERE_THEY_WERE, asked_count
from scouter.harness.runner import MAX_TOOL_CALLS
from scouter.weapons import GUNS_BY_KEY

GUN_KILLS = CASES["gun-kills-by-player"]
DEFENSE_ECO = CASES["defense-eco"]
ORDER = CASES["ability-order"]
HAD, KILLS = [
    call("weapon_use", round_set="R6", action=action, gun="Vandal", split_by="player") for action in ("had", "kill")
]
IN_B_SITE = dict(round_set="R7", area="B Site", part="before_plant")
KILLS_THERE, THERE = call("count_kills", kind="kills", **IN_B_SITE), call("position_heat", **IN_B_SITE)


def write(*rows):
    return call("write_answer", rows=list(rows))


def said(model, turn):
    return model.turns[turn].messages[-1]["content"]


@pytest.mark.parametrize(
    "question, asked",
    [
        ("Which Cloud9 players got kills with the Vandal in this game?", KILLS_WITH_A_GUN),
        ("Who got a kill with the op?", KILLS_WITH_A_GUN),
        ("How many Operator kills did Kite get?", KILLS_WITH_A_GUN),
        ("Which guns do they get kills with on ecos?", KILLS_WITH_A_GUN),
        ("Were they recorded in B Site before the plant on defense ecos?", WHERE_THEY_WERE),
        ("Were they in B Site before the plant?", WHERE_THEY_WERE),
        ("Are they ever on A on ecos?", WHERE_THEY_WERE),
        ("When Pell has the Operator, where does he stand?", WHERE_THEY_WERE),
        ("Did they stand in B Site before the plant?", WHERE_THEY_WERE),
        # Both, either, or neither.
        ("How many Vandal kills did we have on defense?", None),
        ("Who had the Operator on attack?", HAD_A_GUN),
        ("Which guns do they usually have on ecos?", HAD_A_GUN),
        ("Who carries the Operator and how many kills do they get?", None),
        ("Which guns did they use on ecos?", None),
        ("What do they do on eco rounds?", None),
        ("Where do they get their kills?", None),
        ("Where were they standing when they got their kills?", None),
        ("Do they get more kills when Pell has the Operator?", None),
        ("Were they on a full buy?", None),
        ("What stood out in our defense half?", None),
        ("Are they strong at B Site before the plant?", None),
        ("How strong are they on B?", None),
        ("Did anyone stand out for them?", None),
        ("Pell keeps killing us. What gun does he use?", None),
        # Advice, and what goes well, can be answered with either count.
        ("How do we stop their Operator kills?", None),
        ("Where should Kite stand on B?", None),
        ("Where's the best place to stand on B?", None),
    ],
)
def test_a_question_names_the_count_it_needs(question, asked):
    assert asked_count(question) is asked


@pytest.mark.parametrize(
    "question",
    [
        "Did they use ZERO/point before Recon Bolt on defense?",
        "Do they use zero point and recon bolt together?",
        "Which do they use first, ZERO/point or Recon Bolt?",
    ],
)
def test_two_abilities_name_the_counts_for_them(question):
    asked = asked_count(question)
    assert "ability_order with ability ZERO/point and with_ability Recon Bolt" in asked.hint
    assert "ability_use" in asked.hint


MIX_UPS = [(GUN_KILLS, HAD, KILLS), (DEFENSE_ECO, KILLS_THERE, THERE)]


@pytest.mark.parametrize("case, wrong, right", MIX_UPS, ids=["gun-kills-by-player", "defense-eco"])
def test_the_model_is_asked_about_the_count_it_gets_mistaken_for(case, wrong, right):
    question, facts = case["question"], case["expected_answer"]["facts"]
    rows = [f"C1.{number}" for number in range(1, len(facts) + 1)]
    model = ScriptedModel([wrong, write(*rows), right, write(*[row.replace("C1", "C2") for row in rows])])
    assert [claim.text for claim in ask(model, question=question).claims] == facts
    assert right["tool"] in said(model, 2) and "If these rows do answer it, send them again." in said(model, 2)


@pytest.mark.parametrize("case, wrong, right", MIX_UPS, ids=["gun-kills-by-player", "defense-eco"])
def test_rows_the_model_sends_again_stay(case, wrong, right):
    # A word list can't be sure what a question means, so it never costs the coach an answer.
    model = ScriptedModel([wrong, *[write("C1.1")] * 2])
    answer = ask(model, question=case["question"])
    assert (answer.status, len(answer.claims), answer.left_out) == ("answered", 1, False)


@pytest.mark.parametrize(
    "question, counts, correction",
    [
        ("Vandal kills?", [call("count_kills", kind="kills", round_set="R6")], "count kills with any gun"),
        ("Who had a Vandal?", [KILLS], "weapon_use with action had"),
        ("Rifle kills?", [call("count_kills", kind="deaths", round_set="R6")], None),
        ("Vandal kills?", [call("count_kills", kind="kills", round_set="R6"), HAD], None),
        ("Who had a Vandal?", [KILLS, HAD], None),
    ],
)
def test_gun_counts_are_only_queried_once_when_every_row_makes_the_same_mistake(question, counts, correction):
    rows = [f"C{i}.1" for i in range(1, len(counts) + 1)]
    model = ScriptedModel([*counts, *[write(*rows)] * (2 if correction else 1)])
    answer = ask(model, question=question)
    assert (answer.status, len(answer.claims)) == ("answered", len(rows))
    if correction:
        assert correction in said(model, len(counts) + 1)


@pytest.mark.parametrize("after", [[GIVE_UP] * 2, [KILLS, *[GIVE_UP] * 2]], ids=["gives up", "counts and gives up"])
def test_a_model_that_gives_up_after_being_asked_leaves_its_rows_whole(after):
    answer = ask(ScriptedModel([HAD, write("C1.1"), *after]), question=GUN_KILLS["question"])
    assert (answer.status, len(answer.claims), answer.left_out) == ("answered", 1, False)
    # A row that failed another check is still said to be left out.
    partly = ask(ScriptedModel([HAD, write("C1.1", "C9.1"), *[GIVE_UP] * 2]), question=GUN_KILLS["question"])
    assert (partly.status, len(partly.claims), partly.left_out) == ("answered", 1, True)


def test_the_model_is_not_asked_when_it_could_not_count_again():
    question, unknown = GUN_KILLS["question"], write("C9.1")
    last_draft = ask(ScriptedModel([HAD, unknown, unknown, write("C1.1")]), question=question)
    guns = list(GUNS_BY_KEY.values())[:MAX_TOOL_CALLS]
    calls = [call("weapon_use", round_set="R6", action="had", gun=gun) for gun in guns]
    no_calls = ask(ScriptedModel([*calls, write("C1.1")]), question=question)
    for answer in (last_draft, no_calls):
        assert (answer.status, len(answer.claims), answer.left_out) == ("answered", 1, False)


@pytest.mark.parametrize(
    "question, calls, rows",
    [
        # The row it gets mistaken for may stand beside one that fits.
        (DEFENSE_ECO["question"], [THERE, KILLS_THERE], ["C1.1", "C2.1"]),
        (GUN_KILLS["question"], [KILLS, HAD], ["C1.1", "C2.1"]),
        # Any other count may be the better answer: here the gun is the player who has it, or a round to buy in.
        ("Who kills their Operator?", [call("duels", round_set="R6", against="Pell")], ["C1.1"]),
        ("How many kills did they get in gun rounds?", [call("count_kills", round_set="R7", kind="kills")], ["C1.1"]),
        (
            "Do they use Recon Bolt and ZERO/point before the spike is planted?",
            [call("ability_use", round_set="R1", ability="Recon Bolt", part="before_plant")],
            ["C1.1"],
        ),
    ],
)
def test_the_model_is_not_asked_about_other_rows(question, calls, rows):
    answer = ask(ScriptedModel([*calls, write(*rows)]), question=question)
    assert (answer.status, len(answer.claims)) == ("answered", len(rows))


@pytest.mark.parametrize("times", [1, 2])
def test_giving_up_before_any_count_goes_back_with_the_count_that_fits(times):
    model = ScriptedModel([*[GIVE_UP] * times, *ORDER["expected_calls"], write("C1.2")])
    answer = ask(model, question=ORDER["question"])
    assert [claim.text for claim in answer.claims] == ORDER["expected_answer"]["facts"]
    for turn in range(1, times + 1):
        assert "ability_order with ability ZERO/point and with_ability Recon Bolt" in said(model, turn)


def test_giving_up_ends_the_third_time_or_the_second_after_a_count():
    assert ask(ScriptedModel([GIVE_UP] * 3), question=ORDER["question"]).status == "no_answer"
    assert (
        ask(ScriptedModel([*ORDER["expected_calls"], *[GIVE_UP] * 2]), question=ORDER["question"]).status == "no_answer"
    )
