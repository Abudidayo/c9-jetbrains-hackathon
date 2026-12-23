"""What a question asks to have counted, and what happens to an answer that counts something else."""

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import CASES, GIVE_UP, ask

from scouter.harness.asked_count import asked_count

KILLS_BY_PLAYER = CASES["gun-kills-by-player"]
DEFENSE_ECO = CASES["defense-eco"]
ORDER = CASES["ability-order"]


def write(*rows):
    return call("write_answer", rows=list(rows))


def said(model, turn):
    return model.turns[turn].messages[-1]["content"]


@pytest.mark.parametrize(
    "question, tools, action",
    [
        ("Which Cloud9 players got kills with the Vandal in this game?", ("weapon_use",), "kill"),
        ("Who got a kill with the op?", ("weapon_use",), "kill"),
        ("How many Operator kills did Kite get?", ("weapon_use",), "kill"),
        ("Which guns do they get kills with on ecos?", ("weapon_use",), "kill"),
        ("Who had the Operator on attack?", ("weapon_use",), "had"),
        ("How often do they buy an Operator?", ("weapon_use",), "had"),
        ("Which guns did we have on attack?", ("weapon_use",), "had"),
        ("How often is Juno the one holding the Op?", ("weapon_use",), "had"),
        ("Were they recorded in B Site before the plant on defense ecos?", ("position_heat", "ability_use"), None),
        ("Where does Juno usually play on defense?", ("position_heat", "ability_use"), None),
        ("When Pell has the Operator, where does he stand?", ("position_heat", "ability_use"), None),
        ("Did they use ZERO/point before Recon Bolt on defense?", ("ability_order",), None),
        ("Do they use zero point and recon bolt together?", ("ability_order",), None),
        ("Do they use Haunt before they use Seize?", ("ability_order",), None),
    ],
)
def test_a_question_names_the_count_it_needs(question, tools, action):
    found = asked_count(question)
    assert (found.tools, found.action) == (tools, action)


@pytest.mark.parametrize(
    "question",
    [
        "What do they do on eco rounds?",
        "How do they hold A on defense?",
        "Where do they get their kills?",
        "Where did they die most on B?",
        "Where do they plant?",
        # Both, either, or neither.
        "How many Vandal kills did we have on defense?",
        "Which guns did they use on ecos?",
        "Who wins more fights with the Operator?",
        "Were we rich enough for a full buy? Half the team was on Spectres.",
        # No count says where a gun was.
        "Where do they get Operator kills?",
        "Who has the Operator and where do they hold it?",
        # Advice, which other counts answer.
        "How do we stop their Operator kills?",
        "What should we buy to beat their guns?",
        "How do we get onto B when Pell has the Operator?",
        "How do they hold B with the Operator?",
        "What do they do after they get a kill with the Operator?",
        "Do they have a plan for B with rifles?",
        "Which abilities did they use before the plant, Haunt or Prowler?",
        "Where do they use Haunt and Seize first?",
        "Where is their setup weakest?",
    ],
)
def test_other_questions_leave_the_count_to_the_model(question):
    assert asked_count(question) is None


def test_who_had_a_gun_does_not_answer_who_got_kills_with_it():
    had, kills = [
        call("weapon_use", round_set="R6", action=action, gun="Vandal", split_by="player") for action in ("had", "kill")
    ]
    question, facts = KILLS_BY_PLAYER["question"], KILLS_BY_PLAYER["expected_answer"]["facts"]
    model = ScriptedModel([had, write("C1.1", "C1.2", "C1.3"), kills, write("C2.1", "C2.2", "C2.3")])
    answer = ask(model, question=question)
    assert [claim.text for claim in answer.claims] == facts
    assert "asks about kills with a gun" in said(model, 2) and "weapon_use with action kill" in said(model, 2)
    # A model that insists gets no answer, never the wrong one.
    insists = ask(ScriptedModel([had, *[write("C1.1", "C1.2")] * 3]), question=question)
    assert (insists.status, insists.claims) == ("no_answer", [])


def test_kills_in_a_place_do_not_answer_who_was_there():
    kills = call("count_kills", round_set="R7", kind="kills", area="B Site", part="before_plant")
    heat = call("position_heat", round_set="R7", area="B Site", part="before_plant")
    model = ScriptedModel([kills, write("C1.1"), heat, write("C2.1")])
    answer = ask(model, question=DEFENSE_ECO["question"])
    assert [claim.text for claim in answer.claims] == DEFENSE_ECO["expected_answer"]["facts"]
    assert "asks where players were" in said(model, 2) and "position_heat" in said(model, 2)


def test_a_row_that_adds_to_the_right_count_stays():
    heat = call("position_heat", round_set="R7", area="B Site", part="before_plant")
    kills = call("count_kills", round_set="R7", kind="kills", area="B Site", part="before_plant")
    answer = ask(ScriptedModel([heat, kills, write("C1.1", "C2.1")]), question=DEFENSE_ECO["question"])
    assert (answer.status, len(answer.claims)) == ("answered", 2)


@pytest.mark.parametrize("times", [1, 2])
def test_giving_up_without_the_count_the_question_names_goes_back_with_its_name(times):
    model = ScriptedModel([*[GIVE_UP] * times, *ORDER["expected_calls"], *[write("C1.2")]])
    answer = ask(model, question=ORDER["question"])
    assert [claim.text for claim in answer.claims] == ORDER["expected_answer"]["facts"]
    for turn in range(1, times + 1):
        assert "ability_order with ability ZERO/point and with_ability Recon Bolt" in said(model, turn)


def test_giving_up_ends_after_the_named_count_or_the_third_time():
    assert ask(ScriptedModel([GIVE_UP] * 3), question=ORDER["question"]).status == "no_answer"
    counted = ScriptedModel([*ORDER["expected_calls"], GIVE_UP, GIVE_UP])
    assert ask(counted, question=ORDER["question"]).status == "no_answer"
    assert "Is there a count that fits?" in said(counted, 2)


def test_running_out_never_shows_a_count_the_question_did_not_ask_for():
    had = call("weapon_use", round_set="R6", action="had", gun="Vandal", split_by="player")
    clock = iter(range(0, 10_000, 1))
    answer = ask(ScriptedModel([had]), question=KILLS_BY_PLAYER["question"], clock=lambda: next(clock), seconds=60)
    assert (answer.status, answer.claims) == ("ran_out", [])
