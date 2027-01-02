"""Exercise the entire answer flow without a real model."""

import json
import re
from dataclasses import replace
from functools import wraps
from pathlib import Path

import pytest
from extra_games import damaged
from scripted_model import ScriptedModel, call
from test_harness_abilities import _edit
from test_harness_find import GAME_ID, EditedRound
from test_harness_runner import Clock
from test_harness_spike import drill, edit, site, spike

from scouter.catalog import Catalog, sample_catalog
from scouter.harness import answer as flow
from scouter.harness.answer import MAX_DRAFTS, MAX_TURNS, answer_question, fight_in
from scouter.harness.checker import Problem
from scouter.harness.model import ModelReply, ModelTimeout, ModelUnavailable, ToolCall
from scouter.harness.prompt import Asked
from scouter.harness.runner import MAX_TOOL_CALLS, QUESTION_SECONDS, ToolRunner
from scouter.harness.source import CatalogGameSource, read_entry, sample_source
from scouter.harness.tool_list import ToolList
from scouter.models import Spike
from scouter.weapons import GUNS_BY_KEY

GAME = "showmatch.1.ascent"
TEAM_IDS = {"Cloud9": "blue", "Sentinels": "sentinels"}
# The app's own steps before the model starts: the open game, its coverage, and each team on each side and overall.
READY = ["find_games", "check_coverage", *["find_rounds"] * 6]
QUESTIONS = json.loads((Path(__file__).parents[1] / "sample/questions.json").read_text())
CASES = {case["id"]: case for case in QUESTIONS}
KILLS = CASES["kills-by-place"]
COUNT_CALLS = KILLS["expected_calls"]
GOOD, UNKNOWN = "C1.1", "C9.1"
GOOD_TEXT = KILLS["expected_answer"]["facts"][0]
GIVE_UP = call("write_answer", cannot_answer=True)


def ask(model, *, question=KILLS["question"], highlighted=(), view=None, source=None, look=None, game=GAME, **kwargs):
    return answer_question(
        Asked(question=question, highlighted=list(highlighted), view=view, look=look),
        model,
        source if source is not None else CatalogGameSource(sample_catalog()),
        game,
        "blue",
        **kwargs,
    )


def scripted(case):
    model = ScriptedModel([*case["expected_calls"], *(call("write_answer", **draft) for draft in case["drafts"])])
    return ask(model, question=case["question"], highlighted=case["highlighted"], view=case.get("view")), model


def with_team_ids(arguments):
    named = {key: TEAM_IDS[value] if key == "team" else value for key, value in arguments.items()}
    return {key: with_team_ids(value) if key == "filters" else value for key, value in named.items()}


@pytest.mark.parametrize("case", QUESTIONS, ids=[case["id"] for case in QUESTIONS])
def test_scripted_questions(case):
    answer, model = scripted(case)
    expected = case["expected_answer"]
    assert answer.status == expected["status"]
    assert [claim.text for claim in answer.claims] == expected["facts"]
    assert [option.agent for option in answer.options] == expected["option_agents"]
    assert answer.calls[0].model_dump() == call("find_games", game_id=GAME)
    calls = [entry.model_dump() for entry in answer.calls]
    wanted = [call(entry["tool"], **with_team_ids(entry["arguments"])) for entry in case["expected_calls"]]
    assert calls[len(calls) - len(wanted) :] == wanted
    assert len(model.turns) == (len(case["expected_calls"]) + len(case["drafts"]) if case["drafts"] else 0)
    assert answer.title == expected.get("title")
    if case["expected_calls"] and not case["drafts"]:
        # Plain code counts what these ask for and answers them without the model.
        assert [entry["tool"] for entry in calls[: len(READY)]] == READY
    elif not case["drafts"] and not answer.title:
        # Plain code answers these before the model is asked: the data doesn't have it, or it asks why a round or the
        # game was won or lost.
        assert calls == [call("find_games", game_id=GAME)]
        assert answer.ask_instead and answer.ask_instead.endswith("?")
    elif case["drafts"]:
        assert [entry.tool for entry in answer.calls[: len(READY)]] == READY
    if answer.status == "not_in_data":
        assert answer.item


def test_open_round_side_decides_which_highlight_counts_run_first():
    attack, model = scripted(CASES["attack-highlight"])
    assert attack.calls[len(READY)].arguments["round_set"] == "R2"
    assert attack.claims[0].counted_over == "Sentinels on attack"
    system = model.turns[0].messages[0]["content"]
    assert "Game state at round 14, 1:16:" in system
    assert "Sentinels: attack, Eco." in system
    # The question is about the open round, so the prompt names its sides' round sets in place of the usual ones.
    assert "Count Sentinels on R1" in system
    assert (
        "The question is about the open round, where Sentinels attack. Where the counts above say R1, count Sentinels "
        "on R2. Count Cloud9 only if the question needs it, on R4." in system
    )
    defense, model = scripted(CASES["example-1"])
    assert defense.calls[len(READY)].arguments["round_set"] == "R1"
    system = model.turns[0].messages[0]["content"]
    assert "Open game:" in system
    assert "Looking at: Replay - map, map area" in system
    assert "Highlighted places: B Site" in system
    assert "Game state at round 7, 0:52:" in system
    assert "Sentinels: defense, Full buy." in system
    assert system.index("Open game:") < system.index("Looking at:") < system.index("Round sets ready to use:")
    # Their side in the open round is the usual one, so only ours is named.
    assert (
        "The question is about the open round, where Sentinels defend. Count Cloud9 only if the question needs it, on "
        "R5." in system
    )


@pytest.mark.parametrize(
    "question", ["How do we get onto B against their setup?", "Now, how do we get onto B against their setup?"]
)
def test_a_question_not_about_the_open_round_keeps_their_defense_first(question):
    # Getting onto B is about their defense, even while the open round has them on attack. A leading "Now" only leads
    # into the question.
    case = {**CASES["panel-get-onto-b"], "view": CASES["attack-highlight"]["view"], "question": question}
    answer, model = scripted(case)
    assert answer.calls[len(READY)].arguments["round_set"] == "R1"
    assert [claim.text for claim in answer.claims] == case["expected_answer"]["facts"]
    system = model.turns[0].messages[0]["content"]
    assert "Sentinels: attack" in system and "Count Sentinels on R1" in system
    assert "The question is about the open round" not in system


@pytest.mark.parametrize(
    "question, first",
    [
        ("How do we get onto the site?", ["Fade", "Raze", "Breach"]),
        ("How do we hold this?", ["Cypher", "Fade", "Viper"]),
        ("What do we do when Sentinels attack this?", ["Cypher", "Fade", "Viper"]),
    ],
)
def test_agents_who_open_a_site_come_first_for_getting_onto_it(question, first):
    # The model takes its options from the top of the list, also when it asks for the abilities itself.
    ours = ["Cypher", "Fade", "Viper", "Raze", "Breach"]
    model = ScriptedModel([call("agent_abilities", agents=ours), call("write_answer", rows=[GOOD])])
    ask(model, question=question, highlighted=["B Site"])
    prepared = model.turns[0].messages[0]["content"].split("Our agents' abilities, for options:")[1]
    for listed in (prepared, model.turns[1].messages[-1]["content"]):
        named = list(dict.fromkeys(line.split(" - ")[0] for line in listed.splitlines() if " - " in line))
        assert [name for name in named if name in ours][:3] == first


def test_no_view_keeps_the_original_prompt_and_default_highlight_order():
    case = CASES["example-1"]
    answer, model = scripted({key: value for key, value in case.items() if key != "view"})
    assert answer.calls[len(READY)].arguments["round_set"] == "R1"
    assert [claim.text for claim in answer.claims] == case["expected_answer"]["facts"]
    system, user = model.turns[0].messages[:2]
    assert "Looking at:" not in system["content"]
    assert "Game state" not in system["content"]
    assert "Use the game state" not in system["content"]
    assert "Count Sentinels on R1" in system["content"]
    assert json.loads(user["content"]) == {"question": case["question"], "highlighted": ["B Site"]}


def test_why_a_round_was_won_or_lost_gets_no_answer_before_the_model():
    # The counts say what happened, never why a round or the game was won or lost.
    model = ScriptedModel()
    answer = ask(model, question="How come they won B so often?", highlighted=["B Site"])
    assert answer.status == "no_answer" and not answer.claims
    assert model.turns == []
    assert answer.ask_instead == "In which rounds were Sentinels recorded in B Site before the plant?"


def test_first_kills_are_said_to_be_not_counted_before_the_model():
    # The model counted whole-game fights instead, which read as opening duels.
    model = ScriptedModel()
    answer = ask(model, question="Who wins their opening duels?")
    assert (answer.status, answer.message, answer.claims) == ("no_answer", flow.NO_FIRST_KILLS, [])
    assert model.turns == [] and answer.notes == []
    assert answer.ask_instead == "Where did Sentinels get their kills?"
    assert ask(ScriptedModel(), question="Why do they always win first blood?").message == flow.NO_FIRST_KILLS


def test_first_kills_beside_another_question_are_a_note():
    asked = KILLS["question"].rstrip("?") + ", and who got the first kill?"
    answer = ask(ScriptedModel([*COUNT_CALLS, call("write_answer", rows=[GOOD])]), question=asked)
    assert (answer.status, [claim.text for claim in answer.claims]) == ("answered", [GOOD_TEXT])
    assert answer.notes.count(flow.NO_FIRST_KILLS) == 1
    gave_up = ask(ScriptedModel([GIVE_UP] * 3), question=asked)
    assert (gave_up.message, gave_up.notes) == (flow.NO_ANSWER, [flow.NO_FIRST_KILLS])


def test_our_agents_abilities_are_ready_for_a_highlighted_place():
    # Example 1's options come from these, without the model looking them up.
    answer, model = scripted(CASES["example-1"])
    prepared = [entry.arguments for entry in answer.calls if entry.tool == "agent_abilities"]
    # Then those of the agent Kite played in the invented practice drill.
    assert prepared == [{"agents": ["Cypher", "Fade", "Viper", "Raze", "Breach"]}, {"agents": ["Jett"]}]
    assert "Our agents' abilities, for options:" in model.turns[0].messages[0]["content"]
    answer, model = scripted(CASES["kills-by-place"])
    assert all(entry.tool != "agent_abilities" for entry in answer.calls)
    assert "Our agents' abilities, for options:" not in model.turns[0].messages[0]["content"]


def last_reply(model):
    message = model.turns[-1].messages[-1]
    assert message["role"] == "tool"
    return message["content"]


def test_promise_in_an_option_goes_back_with_the_reason():
    answer, model = scripted(CASES["example-1"])
    assert "option 3" in last_reply(model) and "wins the fight" in last_reply(model)
    assert answer.options[2].text == "Fault Line can daze players in its path."


def test_answer_about_other_rounds_than_the_question_names_goes_back():
    case = CASES["defense-eco"]
    answer, model = scripted(case)
    assert "The question is about defense eco rounds for Sentinels" in last_reply(model)
    assert answer.claims[0].counted_over == "Sentinels on defense, eco rounds"
    # Every draft about the wrong rounds, so the true but unasked count isn't shown either.
    stubborn = ScriptedModel([case["expected_calls"][0], *[call("write_answer", rows=["C1.1"])] * MAX_DRAFTS])
    answer = ask(stubborn, question=case["question"])
    assert (answer.status, answer.claims) == ("no_answer", [])


@pytest.mark.parametrize(
    "phrase",
    [
        "a kill with the Classic pistol",
        "a kill with a pistol",
        "a kill with pistols",
        "pistol kills",
        "a kill with the Sheriff pistol",
        "a kill with the default pistol",
        "a kill with the starting pistol",
        "a kill with their sidearm",
        "a kill with their sidearms",
        "a kill with their pistols",
    ],
)
def test_pistol_as_a_gun_does_not_limit_weapon_answer_to_pistol_rounds(phrase):
    question = f"How many attack rounds did Cloud9 get {phrase}?"
    gun = "Sheriff" if "Sheriff" in phrase else "Classic"
    count = call("weapon_use", round_set="R5", action="kill", gun=gun)
    model = ScriptedModel([count, *[call("write_answer", rows=["C1.1"])] * MAX_DRAFTS])
    answer = ask(model, question=question)
    assert answer.status == "answered"
    assert answer.claims[0].counted_over == "Cloud9 on attack"
    assert len(model.turns) == 2


@pytest.mark.parametrize("gun", ["the Classic pistol", "the default pistol", "their sidearm"])
def test_weapon_answer_rejects_a_pistol_round_count_when_pistol_names_the_gun(gun):
    def replies():
        yield call("find_rounds", team="Cloud9", side="attack", pistol=True)
        result = last_reply(model)
        pistol_set = re.match(r"R\d+", result)[0]
        yield call("weapon_use", round_set=pistol_set, action="kill", gun="Classic")
        yield call("write_answer", rows=["C1.1"])
        yield call("weapon_use", round_set="R5", action="kill", gun="Classic")
        yield call("write_answer", rows=["C2.1"])

    model = ScriptedModel(replies())
    answer = ask(model, question=f"How many attack rounds did Cloud9 get a kill with {gun}?")
    assert answer.status == "answered"
    assert answer.claims[0].counted_over == "Cloud9 on attack"
    assert "these rows don't cover them" in model.turns[3].messages[-1]["content"]


@pytest.mark.parametrize("buy", ["pistol", "non-pistol"])
def test_weapon_answer_keeps_an_explicit_pistol_filter_beside_a_gun_description(buy):
    count = call("weapon_use", round_set="R8", action="kill", gun="Classic")
    model = ScriptedModel([count, call("write_answer", rows=["C1.1"])])
    answer = ask(model, question=f"How many {buy} rounds did Cloud9 get a kill with the Classic pistol on attack?")
    assert answer.status == "answered"
    assert answer.claims[0].counted_over == f"Cloud9 on attack, {buy} rounds"


def test_claims_carry_their_rounds_and_what_they_were_counted_over():
    matchup, _ = scripted(CASES["matchup"])
    assert [ref.round_number for ref in matchup.claims[0].rounds] == [1, 5, 7, 17, 22]
    player, _ = scripted(CASES["one-player"])
    claim = player.claims[0]
    assert (claim.count, claim.out_of, claim.missing) == (0, 12, {})
    assert [ref.round_number for ref in claim.rounds] == list(range(1, 13))
    # The sentence says 5 attack rounds. Only this says that they are the ones the team won.
    won, _ = scripted(CASES["won-rounds"])
    assert won.claims[0].counted_over == "Cloud9 on attack, won by the team"
    assert won.claims[0].not_counted == []


def test_rounds_that_could_not_be_counted_are_said_beside_the_fact():
    count = call("ability_use", round_set="R5", ability="Fault Line", split_by="facing")
    model = ScriptedModel([count, call("write_answer", rows=["C1.1"])])
    claim = ask(model, question="Where does our Breach face with Fault Line?").claims[0]
    assert claim.out_of == 11 and "in 6 of 11 attack rounds" in claim.text
    assert len(claim.not_counted) == 1 and claim.not_counted[0].startswith("Left out round 10: ")


def test_rounds_the_recording_lacks_are_said_beside_the_fact():
    problem = "Some rounds are missing from this invented recording."

    def reader(entry):
        detail, rounds = read_entry(entry)
        return detail.with_rounds_problem(problem), rounds

    model = ScriptedModel([*COUNT_CALLS, call("write_answer", rows=[GOOD])])
    answer = ask(model, source=CatalogGameSource(sample_catalog(), reader=reader))
    assert answer.claims[0].not_counted == [problem]


def shared_names():
    """Invented: another game in the library has two different teams, also called Cloud9 and Sentinels."""
    entries = sample_catalog().entries
    entry = entries[GAME]
    teams = [team.model_copy(update={"id": f"other-{team.id}"}) for team in entry.game.teams]
    other = replace(entry, game=entry.game.model_copy(update={"id": "invented.other", "teams": teams}))
    return CatalogGameSource(Catalog({**entries, "invented.other": other}, []))


@pytest.mark.parametrize("case", QUESTIONS, ids=[case["id"] for case in QUESTIONS])
def test_no_answer_says_a_teams_id(case):
    calls = [call(step["tool"], **with_team_ids(step["arguments"])) for step in case["expected_calls"]]
    model = ScriptedModel([*calls, *(call("write_answer", **draft) for draft in case["drafts"])])
    seen = {"highlighted": case["highlighted"], "view": case.get("view")}
    answer = ask(model, source=shared_names(), question=case["question"], **seen)
    assert answer.status == case["expected_answer"]["status"]
    assert [claim.text for claim in answer.claims] == case["expected_answer"]["facts"]
    assert not [claim.text for claim in answer.claims if "(id" in claim.text]
    assert not [claim.counted_over for claim in answer.claims if "(id" in claim.counted_over]


def test_a_team_that_shares_its_name_is_shown_without_its_id():
    model = ScriptedModel([*COUNT_CALLS, call("write_answer", rows=[GOOD])])
    answer = ask(model, source=shared_names())
    assert "Sentinels (id sentinels) on defense" in model.turns[0].messages[0]["content"]
    assert (answer.claims[0].text, answer.claims[0].counted_over) == (GOOD_TEXT, "Sentinels on defense")
    assert "(id" not in answer.model_dump_json()


def test_options_need_a_fact_beside_them():
    haunt = {"agent": "Fade", "ability": "Haunt", "text": "Haunt can reveal players it sees."}
    kit = call("agent_abilities", agents=["Fade"])
    question = "What can our Fade use to reveal enemies here?"
    alone, beside = call("write_answer", options=[haunt]), call("write_answer", rows=[GOOD], options=[haunt])
    model = ScriptedModel([*COUNT_CALLS, kit, alone, beside])
    answer = ask(model, question=question)
    assert "options: Add at least one row." in last_reply(model)
    assert ([claim.text for claim in answer.claims], len(answer.options)) == ([GOOD_TEXT], 1)
    answer = ask(ScriptedModel([kit, *[alone] * MAX_DRAFTS]), question=question)
    assert (answer.status, answer.options) == ("no_answer", [])


def test_an_option_that_says_more_than_the_ability_does_is_put_right_or_left_out():
    # The real model wrote this one (D-058). Riot's text sends a Prowler forward, not through walls.
    wrong = {"agent": "Fade", "ability": "Prowler", "text": "Prowler can be sent through walls to reach B Site."}
    right = wrong | {"text": "Prowler can be sent to B Site to nearsight the enemy it sees."}
    kit = call("agent_abilities", agents=["Fade"])
    question = "What can our Fade use to reveal enemies here?"
    first, second = (call("write_answer", rows=[GOOD], options=[option]) for option in (wrong, right))
    model = ScriptedModel([*COUNT_CALLS, kit, first, second])
    answer = ask(model, question=question)
    assert (
        "agent_abilities doesn't say 'through walls' for Prowler. Say only what it says, without its numbers or 'will':"
        in last_reply(model)
    )
    assert ([option.text for option in answer.options], answer.left_out) == ([right["text"]], False)
    answer = ask(ScriptedModel([*COUNT_CALLS, kit, *[first] * MAX_DRAFTS]), question=question)
    assert ([claim.text for claim in answer.claims], answer.options, answer.left_out) == ([GOOD_TEXT], [], True)


def test_a_row_about_the_other_team_is_dropped_beside_a_good_one():
    counts = [call("count_kills", round_set=rounds, kind="kills") for rounds in ("R1", "R5")]
    model = ScriptedModel([*counts, *[call("write_answer", rows=["C1.1", "C2.1"])] * MAX_DRAFTS])
    answer = ask(model, question="Where did Sentinels get kills on defense?")
    assert "C2.1: The question asks what Sentinels did, and this row is about the other team." in last_reply(model)
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]


@pytest.mark.parametrize("name", [None, " "])
@pytest.mark.parametrize("team, words", [("blue", "Our team"), ("sentinels", "The other team")])
def test_a_team_without_a_name_is_never_shown_by_its_id(team, words, name):
    listing = sample_catalog()
    entry = listing.entries[GAME]
    teams = [item.model_copy(update={"name": name}) if item.id == team else item for item in entry.game.teams]
    game = entry.game.model_copy(update={"teams": teams})

    def reader(_):
        detail, rounds = read_entry(entry)
        return detail.model_copy(update={"game": game}), rounds

    source = CatalogGameSource(Catalog({GAME: replace(entry, game=game)}, []), reader=reader)
    rounds = "R5" if team == "blue" else "R1"
    for count in (
        call("economy", round_set=rounds),
        call("count_kills", round_set=rounds, kind="kills"),
        call("ability_use", round_set=rounds),
    ):
        answer = ask(
            ScriptedModel([count, call("write_answer", rows=["C1.1"])]), question="What happened?", source=source
        )
        claim = answer.claims[0]
        assert claim.counted_over in (f"{words} on attack", f"{words} on defense")
        assert team not in claim.text.split()
        assert count["tool"] == "ability_use" or claim.text.startswith(f"{words} ")
    answer = ask(ScriptedModel([GIVE_UP] * 2), question="What happened?", source=source)
    assert answer.ask_instead.startswith("Where were " + ("Sentinels" if team == "blue" else "the other team"))


@pytest.mark.parametrize(
    "question, sets",
    [
        ("What do they do?", []),
        ("What do they do on ecos?", ["Sentinels on defense, eco rounds", "Sentinels on attack, eco rounds"]),
        ("Where are they on the defense pistol?", ["Sentinels on defense, pistol rounds"]),
        ("Where are they on the attack pistol?", ["Sentinels on attack, pistol rounds"]),
        ("Where are they on attack in the first pistol?", ["Sentinels on attack, pistol rounds"]),
        ("Where are they on attack in the second pistol?", ["Sentinels on attack, pistol rounds"]),
        ("Where are they on attack on the pistol?", ["Sentinels on attack, pistol rounds"]),
        ("Where are they on attack in the pistol round?", ["Sentinels on attack, pistol rounds"]),
        (
            "Where are they on the pistols?",
            ["Sentinels on defense, pistol rounds", "Sentinels on attack, pistol rounds"],
        ),
        (
            "Where are they in both pistols?",
            ["Sentinels on defense, pistol rounds", "Sentinels on attack, pistol rounds"],
        ),
        ("Where are they after a pistol?", []),
        ("How do they play their pistol on attack?", ["Sentinels on attack, pistol rounds"]),
        ("Where are they on defense except for the pistol?", ["Sentinels on defense, non-pistol rounds"]),
        ("What changes when they're saving on defense?", ["Sentinels on defense, eco rounds"]),
        ("Did they force on attack?", ["Sentinels on attack, half buy rounds"]),
        ("Where are they on defense in non-pistol rounds?", ["Sentinels on defense, non-pistol rounds"]),
        ("Where are they in the rounds we won?", ["Sentinels, won by the opponent", "Cloud9, won by the team"]),
    ],
)
def test_rounds_the_question_names_are_ready(question, sets):
    model = ScriptedModel([GIVE_UP, GIVE_UP])
    ask(model, question=question)
    start = model.turns[0].messages[0]["content"]
    assert "R1 Sentinels on defense: 12 rounds (rounds 1-12). They defend these." in start
    assert "R5 Cloud9 on attack: 12 rounds (rounds 1-12). We attack these." in start
    assert [line.split(" ", 1)[1].split(":")[0] for line in start.splitlines() if line.startswith(("R7", "R8"))][
        : len(sets)
    ] == sets
    assert ("R7" in start) == bool(sets)


def test_highlighted_places_are_counted_before_the_model_starts():
    model = ScriptedModel([GIVE_UP, GIVE_UP])
    ask(model, highlighted=["B Site"])
    start = model.turns[0].messages[0]["content"]
    for fact in CASES["example-1"]["expected_answer"]["facts"]:
        assert fact in start


def test_getting_onto_b_counts_only_defense_even_when_nothing_was_used_from_there():
    model = ScriptedModel([GIVE_UP] * 2)
    answer = ask(model, question="How do we get onto B against their setup?", highlighted=["B Main"])
    counts = [entry.arguments for entry in answer.calls[len(READY) :] if entry.tool != "agent_abilities"]
    assert [args["round_set"] for args in counts] == ["R1", "R1", "R1"]
    assert counts[-1] == dict(round_set="R1", facing="B Main", part="before_plant", split_by="area")
    start = model.turns[0].messages[0]["content"]
    assert "recorded in B Main before the plant in 0 of 12 defense rounds" in start
    for ability, origin, count in [
        ("ZERO/point", "B Boat House", 12),
        ("Turret", "B Site", 12),
        ("FRAG/ment", "B Boat House", 9),
        ("Nanoswarm", "B Site", 8),
        ("Alarmbot", "B Site", 4),
    ]:
        assert f"{ability} from {origin}, facing B Main, before the plant in {count} of 12" in start


@pytest.mark.parametrize("retake", [True, False])
def test_holding_counts_attack_and_only_a_retake_adds_counts_after_the_plant(retake):
    question = "Give me two options to retake B." if retake else "What do we do when they attack B?"
    model = ScriptedModel([GIVE_UP] * 2)
    answer = ask(model, question=question, highlighted=["B Site"])
    counts = [entry.arguments for entry in answer.calls[len(READY) :] if entry.tool != "agent_abilities"]
    assert {args["round_set"] for args in counts} == {"R2"}
    assert {args["part"] for args in counts} == ({"before_plant", "after_plant"} if retake else {"before_plant"})
    assert counts[0]["part"] == ("after_plant" if retake else "before_plant")
    start = model.turns[0].messages[0]["content"]
    assert "Already counted: what they do when they attack" in start
    assert "recorded in B Site before the plant in 5 of 10 attack rounds" in start
    if retake:
        assert "recorded in B Site after the plant in 3 of 4 attack rounds" in start
        assert "Nanoswarm from B Site after the plant in 2 of 4 attack rounds" in start


@pytest.mark.parametrize("question", ["How do we hold B after we plant?", "After plant here how do teams retake B?"])
def test_our_post_plant_and_an_unspecified_retake_both_start_on_r1_after_the_plant(question):
    model = ScriptedModel([GIVE_UP] * 2)
    answer = ask(model, question=question, highlighted=["B Site"])
    counts = [entry.arguments for entry in answer.calls[len(READY) :] if entry.tool != "agent_abilities"]
    assert (counts[0]["round_set"], counts[0]["part"]) == ("R1", "after_plant")
    parts = [args["part"] for args in counts]
    assert parts == sorted(parts) and parts[-1] == "before_plant"


@pytest.mark.parametrize(
    "question, first, tried",
    [
        # Nobody named a side: their defense, and their attack where that finds nothing.
        ("What do they do here?", "R1", {"R1", "R2"}),
        # A player stands for the team.
        ("Where does Juno anchor from?", "R1", {"R1"}),
        ("Where can Kite hold from?", "R2", {"R2"}),
        # For a question about the round on screen, that round decides which side comes first. They defend in round 5.
        ("What are they holding here in this round?", "R1", {"R1", "R2"}),
    ],
)
def test_whose_side_a_highlighted_place_is_counted_for(question, first, tried):
    model = ScriptedModel([GIVE_UP] * 2)
    view = {"kind": "replay_map", "round_number": 5, "seconds": 40, "region": None, "drawings": []}
    answer = ask(model, question=question, highlighted=["B Main"], view=view)
    counts = [entry for entry in answer.calls[len(READY) :] if entry.tool != "agent_abilities"]
    assert (counts[0].arguments["round_set"], {entry.arguments["round_set"] for entry in counts}) == (first, tried)
    start = model.turns[0].messages[0]["content"]
    if len(tried) == 2:
        assert [entry.arguments["round_set"] for entry in counts] == ["R1", "R2"] * 2
        assert "Already counted in the highlighted places: R1 is their defense and R2 is their attack." in start


def in_b(round_set):
    return call("position_heat", area="B Site", part="before_plant", round_set=round_set)


def send(*rows):
    return call("write_answer", rows=list(rows))


IN_ROUND_5 = {"kind": "replay_map", "round_number": 5, "seconds": 40, "region": None, "drawings": []}


@pytest.mark.parametrize(
    "question, view, wrong, asked, right",
    [
        ("How do we break their B hold?", None, "R4", "with Sentinels on defense", "R1"),
        ("How do we break their B hold?", None, "R3", "Count Sentinels on R1 or our team on R5", "R5"),
        ("How do we stop them getting onto B?", None, "R1", "with Sentinels on attack", "R2"),
        ("How do we stop them getting onto B?", None, "R6", "Count Sentinels on R2 or our team on R4", "R4"),
        # They defend in round 5, the round on screen.
        ("Where were we here?", IN_ROUND_5, "R4", "with Sentinels on defense", "R5"),
    ],
)
def test_the_model_is_asked_once_about_rows_from_the_other_side(question, view, wrong, asked, right):
    model = ScriptedModel([in_b(wrong), send("C1.1"), in_b(right), send("C2.1")])
    answer = ask(model, question=question, view=view)
    assert asked in model.turns[2].messages[-1]["content"]
    assert (answer.status, len(answer.claims), answer.left_out) == ("answered", 1, False)
    # A word list can't be sure what a question means, so the same rows sent again stay.
    again = ask(ScriptedModel([in_b(wrong), *[send("C1.1")] * 2]), question=question, view=view)
    assert (again.status, len(again.claims), again.left_out) == ("answered", 1, False)


@pytest.mark.parametrize(
    "question, counts",
    [
        ("How do we break their B hold?", [in_b("R1")]),
        ("How do we break their B hold?", [in_b("R5")]),
        # One row about the right side is enough.
        ("How do we break their B hold?", [in_b("R1"), in_b("R2")]),
        # These name no side.
        ("Where do they play around B?", [in_b("R2")]),
        ("Where do they play around B?", [in_b("R3")]),
    ],
)
def test_rows_on_the_side_a_question_implies_are_not_asked_about(question, counts):
    rows = [f"C{number}.1" for number in range(1, len(counts) + 1)]
    answer = ask(ScriptedModel([*counts, send(*rows)]), question=question)
    assert (answer.status, len(answer.claims)) == ("answered", len(rows))


IN_ROUND_14 = {**IN_ROUND_5, "round_number": 14}


@pytest.mark.parametrize(
    "question, view, right",
    [
        # They attack in round 14 and defend in round 5, but the question is about their other half.
        ("How do we break their B hold here?", IN_ROUND_14, "R1"),
        ("How do they hold B right now?", IN_ROUND_14, "R1"),
        ("How do we hold B here?", IN_ROUND_5, "R2"),
        ("Where do they wait for us here?", IN_ROUND_14, "R1"),
    ],
)
def test_the_side_a_question_implies_goes_before_the_open_rounds(question, view, right):
    model = ScriptedModel([in_b(right), send("C1.1")])
    assert ask(model, question=question, view=view).status == "answered"
    assert "The question is about the open round" not in model.turns[0].messages[0]["content"]


@pytest.mark.parametrize(
    "question, view, right",
    [
        # Defenders push and take space too.
        ("Where did they push this round?", IN_ROUND_5, "R1"),
        ("Do they push like this every round?", IN_ROUND_5, "R1"),
        ("Where did they push here?", IN_ROUND_5, "R1"),
        ("Who held B Main for them this round?", IN_ROUND_14, "R2"),
    ],
)
def test_the_open_round_goes_before_what_either_side_does(question, view, right):
    model = ScriptedModel([in_b(right), send("C1.1")])
    assert ask(model, question=question, view=view).status == "answered"
    assert "The question is about the open round" in model.turns[0].messages[0]["content"]


def test_the_round_sets_named_fit_the_buy_level_and_the_winner():
    ecos = call("find_rounds", team="Sentinels", buy_level="eco")
    model = ScriptedModel([ecos, in_b("R11"), send("C1.1"), in_b("R7"), send("C2.1")])
    answer = ask(model, question="How do they hold B on ecos?")
    assert "Count Sentinels on R7, and" in model.turns[3].messages[-1]["content"]
    assert (answer.status, answer.claims[0].counted_over) == ("answered", "Sentinels on defense, eco rounds")
    # The buy is theirs, though "we" comes just before it.
    model = ScriptedModel([in_b("R8"), *[send("C1.1")] * 2])
    ask(model, question="How do we break their eco hold on B?")
    assert "Count Sentinels on R7, and" in model.turns[2].messages[-1]["content"]
    # The sets ready for who won hold both sides.
    model = ScriptedModel([in_b("R7"), *[send("C1.1")] * 2])
    assert ask(model, question="How did they hold B in the rounds we lost?").status == "answered"
    assert (
        "on defense, won by Sentinels, and no row counts only those. Make a round set"
        in model.turns[2].messages[-1]["content"]
    )


def test_the_side_and_the_count_are_asked_about_together():
    kills = call("count_kills", kind="kills", round_set="R3")
    model = ScriptedModel([kills, *[send("C1.1")] * 2])
    ask(model, question="How many Vandal kills do they get when we push B?")
    said = model.turns[2].messages[-1]["content"]
    assert "with Sentinels on defense" in said and "count kills with any gun" in said
    assert said.count("If these rows do answer it, send them again.") == 1


def test_rounds_all_on_one_side_count_for_it_though_the_set_names_none():
    # Every eco of Cloud9's is in the first half, where Sentinels defend.
    ecos = call("find_rounds", team="Cloud9", buy_level="eco")
    model = ScriptedModel([ecos, in_b("R7"), send("C1.1")])
    answer = ask(model, question="How do we break their B hold?")
    assert (answer.status, answer.claims[0].counted_over) == ("answered", "Cloud9, eco rounds")


AT_B_AFTER, AT_B_BEFORE = ({"area": "B Site", "part": part} for part in ("after_plant", "before_plant"))
PLANTED_AT_A = {"plant_site": "A Site"}


@pytest.mark.parametrize(
    "rounds, tool, count, note",
    [
        ("R5", "position_heat", AT_B_AFTER, "3 of those 6 rounds"),
        ("R1", "spike", {"area": "B Site", "action": "defuse"}, "3 of those 6 rounds"),
        (PLANTED_AT_A, "position_heat", AT_B_AFTER, "0 of those 3 rounds"),
        ({**PLANTED_AT_A, "side": "defense"}, "position_heat", AT_B_AFTER, "0 of the 1 round counted"),
        ({"plant_site": "B Site"}, "position_heat", AT_B_AFTER, None),
        # Not for before the plant or for a place that is no site.
        (PLANTED_AT_A, "position_heat", AT_B_BEFORE, None),
        (PLANTED_AT_A, "position_heat", {**AT_B_AFTER, "area": "B Main"}, None),
    ],
)
def test_a_fact_about_a_site_after_the_plant_says_how_often_the_spike_was_there(rounds, tool, count, note):
    ready = isinstance(rounds, str)
    find = [] if ready else [call("find_rounds", team="Cloud9", **{"side": "attack", **rounds})]
    count = call(tool, round_set=rounds if ready else "R7", **count)
    answer = ask(ScriptedModel([*find, count, call("write_answer", rows=["C1.1"])]), question="Compare the sites.")
    assert answer.status == "answered"
    notes = [text for text in answer.notes if "spike was planted" in text]
    assert notes == ([f"The spike was planted at B Site in {note}."] if note else [])


def test_a_count_of_plants_already_says_where_the_spike_was():
    def plant_in_the_pistol(detail, rounds):
        rounds[1] = edit(rounds[1], spike(rounds[1], position="A Site"))
        return detail, rounds

    find = call("find_rounds", team="Cloud9", side="attack", pistol=True)
    count = call("spike", round_set="R7", area="B Site", action="plant")
    model = ScriptedModel([find, count, call("write_answer", rows=["C1.1"])])
    answer = ask(model, question="Compare the sites.", source=damaged(plant_in_the_pistol))
    assert (answer.claims[0].count, answer.claims[0].out_of) == (0, 1)
    assert not any("spike was planted" in note for note in answer.notes)


def test_nothing_is_said_about_the_site_when_the_records_miss_one_of_the_plants():
    def lose_a_plant(detail, rounds):
        def edit(timeline):
            events = [
                event.model_copy(update={"actor_position": None}) if isinstance(event, Spike) else event
                for event in timeline.events
            ]
            return timeline.model_copy(update={"events": events})

        rounds[3] = EditedRound(rounds[3], edit)
        return detail, rounds

    count = call("position_heat", round_set="R5", **AT_B_AFTER)
    model = ScriptedModel([count, call("write_answer", rows=["C1.1"])])
    answer = ask(model, question="Compare the sites.", source=damaged(lose_a_plant))
    assert (answer.status, answer.claims[0].out_of) == ("answered", 6)
    assert not any("spike was planted" in note for note in answer.notes)


def test_no_time_left_to_say_where_the_spike_was():
    clock = Clock()

    class LateModel(ScriptedModel):
        def reply(self, messages, tools, *, seconds):
            reply = super().reply(messages, tools, seconds=seconds)
            clock.now += QUESTION_SECONDS if len(self.turns) == 2 else 0
            return reply

    count = call("position_heat", round_set="R5", **AT_B_AFTER)
    answer = ask(LateModel([count, call("write_answer", rows=["C1.1"])]), question="Compare the sites.", clock=clock)
    assert (answer.status, len(answer.claims)) == ("ran_out", 1)
    assert not any("spike was planted" in note for note in answer.notes)


@pytest.mark.parametrize(
    "rounds, sites, note",
    [
        ("round 3", "B", "This fact counts more than round 3. It didn't happen in round 3."),
        ("round 4", "B", "This fact counts more than round 4. It happened in round 4."),
        ("round 2", "B", "Round 2 is not one of the rounds counted."),
        ("round 3", "AB", "These facts count more than round 3. 1 of the 2 happened in round 3."),
        ("round 3", "BB", "These facts count more than round 3. None of them happened in round 3."),
        ("round 4", "BB", "These facts count more than round 4. All of them happened in round 4."),
        ("rounds 3 and 4", "B", None),
        ("rounds 3-4", "B", None),
        ("the last 3 rounds", "B", None),
        # These ask about the other rounds.
        ("our attack after round 3", "B", None),
        ("every round except round 3", "B", None),
        ("every round except for round 3", "B", None),
        ("our attack up to round 3", "B", None),
        ("our attack from round 3 onwards", "B", None),
        ("our attack from round 3 on", "B", None),
        ("round 4, not like before round 3", "B", "This fact counts more than round 4. It happened in round 4."),
        ("the plant from round 4", "B", "This fact counts more than round 4. It happened in round 4."),
        ("the plant if we go back to round 4", "B", "This fact counts more than round 4. It happened in round 4."),
        ("R4 on B", "B", "This fact counts more than round 4. It happened in round 4."),
    ],
)
def test_a_single_named_round_is_compared_with_the_rounds_the_facts_count(rounds, sites, note):
    counts = [
        call("position_heat", round_set="R5", area=f"{site} Site", part="after_plant") for site in dict.fromkeys(sites)
    ]
    if sites == "BB":
        counts.append(call("spike", round_set="R5", area="B Site", action="plant"))
    rows = [f"C{i}.1" for i in range(1, len(counts) + 1)]
    model = ScriptedModel([*counts, call("write_answer", rows=rows)])
    answer = ask(model, question=f"Where were we in {rounds}?")
    assert (answer.status, len(answer.claims)) == ("answered", len(sites))
    notes = [text for text in answer.notes if "more than round" in text or "not one of the rounds" in text]
    assert notes == ([note] if note else [])


def test_no_round_note_when_the_fact_counts_only_that_round():
    rounds = call("find_rounds", team="Cloud9", side="attack", pistol=True)
    count = call("position_heat", round_set="R7", area="B Site", part="before_plant")
    model = ScriptedModel([rounds, count, call("write_answer", rows=["C1.1"])])
    answer = ask(model, question="Where were we in round 1?")
    assert answer.status == "answered" and answer.claims[0].out_of == 1
    assert not any("round 1" in note.lower() for note in answer.notes)


@pytest.mark.parametrize(
    "against, number, note",
    [
        ("Baxley", 8, "Kite won the fight against Baxley in round 8."),
        # "Kite won 2 of 3 fights" is about the 2 rounds Kite won, but the two did fight in this one.
        ("Baxley", 15, "Baxley won the fight against Kite in round 15."),
        ("Baxley", 16, "Baxley and Kite didn't fight in round 16."),
        # "Juno won 5 of 6 fights against Kite" is about the rounds Juno won.
        ("Juno", 9, "Kite won the fight against Juno in round 9."),
    ],
)
def test_a_round_note_on_a_fight_says_who_won_it(against, number, note):
    count = call("duels", round_set="R6", player="Kite", against=against)
    model = ScriptedModel([count, call("write_answer", rows=["C1.1"])])
    answer = ask(model, question=f"Did Kite win the fight against {against} in round {number}?")
    assert answer.status == "answered"
    assert answer.notes == [f"This fact counts more than round {number}. {note}"]


@pytest.mark.parametrize(
    "number, note",
    [
        (4, "These facts count more than round 4. 1 of the 2 happened in round 4."),
        (
            7,
            "These facts count more than round 7. 1 of the 2 happened in round 7. Juno won the fight against Kite in "
            "round 7.",
        ),
        (
            9,
            "These facts count more than round 9. All of them happened in round 9. Kite won the fight against Juno in "
            "round 9.",
        ),
        (15, "Only 1 of the 2 facts counts round 15. Juno and Kite didn't fight in round 15."),
    ],
)
def test_a_round_note_says_who_won_a_fight_beside_another_fact(number, note):
    counts = [
        call("duels", round_set="R6", player="Kite", against="Juno"),
        call("spike", round_set="R5", area="B Site", action="plant"),
    ]
    model = ScriptedModel([*counts, call("write_answer", rows=["C1.1", "C2.1"])])
    answer = ask(model, question=f"What did Kite do in round {number}?")
    assert answer.status == "answered" and note in answer.notes


def test_a_fight_two_facts_count_is_said_once():
    counts = [call("duels", round_set=rounds, player="Kite", against="Baxley") for rounds in ("R6", "R4")]
    model = ScriptedModel([*counts, call("write_answer", rows=["C1.1", "C2.1"])])
    answer = ask(model, question="How did Kite do against Baxley in round 15?")
    note = "All of them happened in round 15. Baxley won the fight against Kite in round 15."
    assert f"These facts count more than round 15. {note}" in answer.notes


def test_two_fights_in_one_round_are_both_counted():
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    games = runner.run("find_games", game_id=GAME)
    rounds = runner.run("find_rounds", game_set=games.name, team="blue")
    (row,) = runner.run("duels", round_set=rounds.name, player="Kite", against="Baxley").rows
    (fight,) = [fight for fight in row.fights if fight.round_number == 8]
    # Revived, Baxley fights Kite again and wins.
    again = fight.model_copy(update={"killer_id": fight.victim_id, "victim_id": fight.killer_id})
    assert fight_in(row.model_copy(update={"fights": [*row.fights, again]}), 8) == (
        "Kite won 1 of 2 fights against Baxley in round 8."
    )


@pytest.mark.parametrize(
    "rows, note",
    [
        (["C1.1", "C2.1"], "Only 1 of the 2 facts counts round 3. It didn't happen in round 3."),
        (["C1.1", "C2.1", "C2.4"], "Only 2 of the 3 facts count round 3. 1 of the 2 happened in round 3."),
        (["C1.1"], "Round 3 is not one of the rounds counted."),
    ],
)
def test_a_fact_that_had_to_leave_the_named_round_out_is_not_said_to_have_missed_it(rows, note):
    def lose_the_times(detail, rounds):
        rounds[3] = replace(rounds[3], times_unusable=True)
        return detail, rounds

    counts = [
        call("position_heat", round_set="R1", area="B Site", part="before_plant"),
        call("economy", round_set="R1"),
    ]
    model = ScriptedModel([*counts, call("write_answer", rows=rows)])
    answer = ask(model, question="What did they do in round 3?", source=damaged(lose_the_times))
    assert answer.claims[0].not_counted == ["Left out round 3: round times could not be used."]
    assert note in answer.notes


def test_teams_go_to_the_tools_by_id_as_another_game_can_hold_a_team_with_the_same_name():
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    game = runner.run("find_games", game_id=GAME).games[0]
    tools = ToolList(game, "blue", {"blue": "Cloud9", "sentinels": "Sentinels"})
    assert tools.parse("find_rounds", '{"team":"Sentinels"}') == {"team": "sentinels"}
    compare = '{"tool":"economy","first":"R1","second":"R2","filters":{"team":"Cloud9"}}'
    assert tools.parse("compare", compare)["filters"] == {"team": "blue"}
    same = ToolList(game, "blue", {"blue": "Cloud9", "red": "Cloud9"})
    assert same.parse("find_rounds", '{"team":"Cloud9"}') == {"team": "Cloud9"}


@pytest.mark.parametrize("keep_good", [True, False])
def test_three_refusals_drop_only_bad_parts(keep_good):
    rows = [GOOD, UNKNOWN] if keep_good else [UNKNOWN]
    model = ScriptedModel([*COUNT_CALLS, *([call("write_answer", rows=rows)] * MAX_DRAFTS)])
    answer = ask(model)
    assert answer.status == ("answered" if keep_good else "no_answer")
    assert answer.left_out is keep_good
    assert [claim.text for claim in answer.claims] == ([GOOD_TEXT] if keep_good else [])
    assert len(model.turns) == len(COUNT_CALLS) + MAX_DRAFTS


def test_a_later_draft_with_nothing_usable_keeps_what_passed_before():
    drafts = [call("write_answer", rows=rows) for rows in ([GOOD, UNKNOWN], [UNKNOWN], [UNKNOWN])]
    answer = ask(ScriptedModel([*COUNT_CALLS, *drafts]))
    assert (answer.status, answer.left_out, answer.message) == ("answered", True, None)
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]


def test_running_out_after_a_usable_draft_shows_it_and_says_so():
    answer = ask(ScriptedModel([*COUNT_CALLS, call("write_answer", rows=[GOOD, UNKNOWN]), ModelTimeout()]))
    assert (answer.status, answer.left_out, answer.message) == ("ran_out", True, flow.RAN_OUT)
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]


def test_running_out_shows_no_fact_about_other_rounds_than_the_question_names():
    answer = ask(
        ScriptedModel([*COUNT_CALLS, ModelTimeout()]), question="Where did Sentinels get kills on defense ecos?"
    )
    assert (answer.status, answer.claims) == ("ran_out", [])


def test_whole_draft_refusal_does_not_discard_individually_good_claim(monkeypatch):
    checker = flow.check_draft

    def reject_mixed_draft(draft, *args, **kwargs):
        verdict = checker(draft, *args, **kwargs)
        if len(draft.claims) > 1:
            # Rule 14 is a whole-draft refusal in wider questions. Simulate its verdict in this open-game flow.
            verdict.problems.append(Problem(part="draft", rule=14, reason="Use comparable round sets."))
        return verdict

    monkeypatch.setattr(flow, "check_draft", reject_mixed_draft)
    draft = call("write_answer", **KILLS["drafts"][0])
    model = ScriptedModel([*COUNT_CALLS, *([draft] * MAX_DRAFTS)])
    answer = ask(model)
    assert "draft: Use comparable round sets." in last_reply(model)
    assert answer.status == "answered" and answer.left_out
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]


@pytest.mark.parametrize("row, feedback", [("C2.1", "Counts for this question: C1."), ("C1.39", "C1 has C1.1 to C1.8")])
def test_unknown_row_gets_a_hint(row, feedback):
    drafts = [call("write_answer", rows=[row]), call("write_answer", rows=[GOOD, GOOD])]
    model = ScriptedModel([*COUNT_CALLS, *drafts])
    answer = ask(model)
    assert feedback in last_reply(model)
    # The same row twice is one fact.
    assert [(claim.text, claim.opens_in) for claim in answer.claims] == [(GOOD_TEXT, "Heatmap")]


def between_sites(*, side="attacker", names=("Cloud9", "Team Liquid"), players=None, agent="Jett"):
    """An invented game where our team plays one side in both rounds and each plant was as close to one site as the
    other, so none can be counted at a site."""
    detail, data = drill()
    detail.game.map = "Haven"
    for team, name in zip(detail.game.teams, names, strict=True):
        team.name = name

    def named(player):
        """With another name for some players, by id, and another agent for Kite."""
        update = {"name": players[player.player_id]} if player.player_id in (players or {}) else {}
        if player.player_id == "kite" and hasattr(player, "agent"):
            update["agent"] = agent
        return player.model_copy(update=update)

    start, planter = (0, "kite") if side == "attacker" else (1, "fern")
    detail.rounds = [
        record.model_copy(update={"teams": detail.rounds[start].teams, "number": record.number})
        for record in detail.rounds
    ]
    for number, info in list(data.items()):
        plant = spike(info, player=planter, position=site("A Link", "Haven"))
        info = replace(info, sides=data[start + 1].sides, roster=[named(member) for member in info.roster])
        data[number] = edit(_edit(info, samples=named), plant)
    entry = replace(sample_source().entries[GAME_ID], game=detail.game)
    return CatalogGameSource(Catalog({GAME_ID: entry}, []), lambda _: (detail, data))


BETWEEN = "the player who planted was at a similar distance from more than one site"
OUR_ATTACK = "R5"


def no_answer_notes(source, *calls, **kwargs):
    model = ScriptedModel([*calls, GIVE_UP, GIVE_UP])
    answer = ask(model, question="How often was the spike planted at B Site?", source=source, game=GAME_ID, **kwargs)
    assert (answer.status, answer.message) == ("no_answer", flow.NO_ANSWER)
    # No id of a team, a player or the game, and none of the harness's own names.
    for note in answer.notes:
        assert not re.search(rf"\b(?:blue|red|kite|fern|{re.escape(GAME_ID)}|[A-Z]\d+)\b|\(id", note), note
    return answer.notes


def test_no_answer_says_why_a_count_had_no_round_to_count():
    plants = call("spike", round_set=OUR_ATTACK, action="plant", area="B Site")
    assert no_answer_notes(between_sites(), plants) == [
        f"Plants at B Site - Cloud9 on attack: no round could be counted. Left out rounds 1-2: {BETWEEN}."
    ]


@pytest.mark.parametrize(
    "names, ours, theirs",
    [
        ((None, None), "our team", "the other team"),
        (("Cloud9", None), "Cloud9", "the other team"),
        (("Cloud9", "Cloud9"), "Cloud9 (our team)", "Cloud9 (the other team)"),
    ],
)
def test_a_reason_never_shows_a_team_id(names, ours, theirs):
    calls = [
        call("spike", round_set=OUR_ATTACK, action="plant", area="B Site"),
        call("find_rounds", team="blue", side="attack", plant_site="B Site"),
        call("count_kills", round_set="R7", kind="kills"),
        call("count_kills", round_set="R7", kind="kills", team="red"),
    ]
    left_out = f"no round could be counted. Left out rounds 1-2: {BETWEEN}."
    assert no_answer_notes(between_sites(names=names), *calls) == [
        # Counts with the same reason say it once.
        f"Plants at B Site - {ours} on attack; Kills - {ours} on attack, with the spike planted at B Site; Kills by "
        f"{theirs} - {ours} on attack, with the spike planted at B Site: {left_out}",
    ]


@pytest.mark.parametrize(
    "name, agent, said",
    [
        ("Kite", "Jett", "Kite"),
        (None, "Jett", "the Jett player"),
        # An agent the app doesn't list, recorded by an id.
        (None, "deadbeef-4950-5125-93e9-a0aee9f98746", "a player the records don't name"),
    ],
)
def test_a_reason_never_shows_a_player_or_agent_id(name, agent, said):
    source = between_sites(players={"kite": name}, agent=agent)
    plants = call("spike", round_set=OUR_ATTACK, action="plant", area="B Site", player=name or "kite")
    (note,) = no_answer_notes(source, plants)
    assert note.startswith(f"Plants by {said} at B Site - Cloud9 on attack: no round could be counted.")


@pytest.mark.parametrize("players", [{"kite": "Ace", "fern": "Ace"}, {"kite": "Ace", "fern": "KITE"}])
def test_a_reason_names_the_player_of_the_team_that_was_counted(players):
    calls = [
        call("find_rounds", team="Cloud9", side="attack", plant_site="B Site"),
        call("count_kills", round_set="R7", kind="kills", player=players["kite"]),
        call("count_kills", round_set="R7", kind="kills", player=players["fern"], team="Team Liquid"),
    ]
    (note,) = no_answer_notes(between_sites(players=players), *calls)
    ours, theirs = ("Ace of Cloud9", "Ace of Team Liquid") if players["fern"] == "Ace" else ("Ace", "KITE")
    rounds = "Cloud9 on attack, with the spike planted at B Site"
    assert note.startswith(f"Kills by {ours} - {rounds}; Kills by {theirs} - {rounds}: no round could be counted.")


def test_a_site_nobody_planted_at_is_no_reason():
    # Every plant and its site is recorded in the sample, so the rounds of the filter are known: there are none.
    calls = [
        call("find_rounds", team="Sentinels", side="attack", buy_level="eco", plant_site="A Site"),
        call("count_kills", round_set="R7", kind="kills"),
    ]
    answer = ask(ScriptedModel([*calls, GIVE_UP, GIVE_UP]), question="Who gets their kills after an A plant?")
    assert (answer.status, answer.notes) == ("no_answer", [])


def test_both_counts_of_a_comparison_give_their_reason():
    calls = [
        call("find_rounds", team="Cloud9", side="attack", pistol=True),
        call("compare", tool="spike", first=OUR_ATTACK, second="R7", filters={"action": "plant", "area": "B Site"}),
    ]
    assert no_answer_notes(between_sites(), *calls) == [
        f"Plants at B Site - Cloud9 on attack: no round could be counted. Left out rounds 1-2: {BETWEEN}.",
        f"Plants at B Site - Cloud9 on attack, pistol rounds: no round could be counted. Left out round 1: {BETWEEN}.",
    ]


def test_different_counts_read_differently_and_the_same_count_is_said_once():
    calls = [
        call("find_rounds", team="Cloud9", side="defense", plant_site="A Site"),
        call("find_rounds", team="Cloud9", side="defense", plant_site="B Site"),
        call("spike", round_set="R7", action="defuse"),
        call("spike", round_set="R8", action="defuse"),
        # The first count again, with the team of its rounds named.
        call("spike", round_set="R7", action="defuse", team="Cloud9"),
        call("spike", round_set="R7", action="defuse", area="A Site"),
    ]
    left_out = f"no round could be counted. Left out rounds 1-2: {BETWEEN}."
    assert no_answer_notes(between_sites(side="defender"), *calls) == [
        "Defuses - Cloud9 on defense, with the spike planted at A Site; Defuses - Cloud9 on defense, with the spike "
        f"planted at B Site; Defuses at A Site - Cloud9 on defense, with the spike planted at A Site: {left_out}",
    ]


@pytest.mark.parametrize(
    "tool, filters, said",
    [
        ("economy", {}, "Buys"),
        ("economy", {"team": "Team Liquid"}, "Buys by Team Liquid"),
        ("duels", {"player": "Kite", "against": "Fern"}, "Fights by Kite against Fern"),
        ("position_heat", {"player": "Kite", "part": "before_plant"}, "Positions of Kite before the plant"),
        ("count_kills", {"kind": "deaths", "area": "A Site"}, "Deaths in A Site"),
        (
            "weapon_use",
            {"action": "had", "split_by": "player"},
            "Guns held at the end of the buy phase for each player",
        ),
        ("weapon_use", {"action": "kill", "gun": "Vandal"}, "Kills with Vandal"),
        (
            "ability_use",
            {"ability": "updraft", "agent": "Jett", "area": "A Site", "facing": "C Site"},
            "Updraft used as Jett from A Site facing C Site",
        ),
        ("ability_use", {"split_by": "area"}, "Abilities used for each place"),
        (
            "ability_order",
            {"ability": "Updraft", "within_seconds": 1},
            "Updraft and another ability used within 1 second of each other",
        ),
    ],
)
def test_each_count_says_what_it_counted(tool, filters, said):
    picked = call("find_rounds", team="Cloud9", side="attack", plant_site="B Site")
    (note,) = no_answer_notes(between_sites(), picked, call(tool, round_set="R7", **filters))
    left_out = f"no round could be counted. Left out rounds 1-2: {BETWEEN}."
    assert note == f"{said} - Cloud9 on attack, with the spike planted at B Site: {left_out}"


def test_counts_that_had_rounds_and_counts_the_app_ran_give_no_reason():
    source = between_sites()
    # Nobody got a kill there in the rounds counted, which is a count of 0.
    nothing = call("count_kills", round_set=OUR_ATTACK, kind="kills", area="C Site")
    assert no_answer_notes(source, nothing) == []
    # The app counts the highlighted place by itself.
    assert no_answer_notes(source, highlighted=["B Site"]) == []


@pytest.mark.parametrize(
    "name, args, feedback",
    [
        ("find_rounds", "{", "valid JSON object"),
        ("find_rounds", "[]", "valid JSON object"),
        ("find_rounds", '{"team":"Sentinels","game_set":"G2"}', "Remove the unknown argument 'game_set'."),
        ("find_rounds", '{"team":"Sentinels","end_reason":"Defuse"}', "Remove the unknown argument 'end_reason'."),
        ("find_rounds", '{"team":"Sentinels","plant_site":"B"}', "Give 'plant_site' one of: 'A Site' or 'B Site'."),
        ("find_rounds", '{"team":"Sentinels","pistol":[1]}', "Give 'pistol' a value allowed by the tool."),
        ("find_rounds", "{}", "Add the required argument 'team'."),
        ("find_rounds", '{"team":10}', "Give 'team' one of: 'Cloud9' or 'Sentinels'."),
        ("find_rounds", '{"team":"Team Liquid"}', "Give 'team' one of: 'Cloud9' or 'Sentinels'."),
        ("economy", '{"round_set":"R1 Sentinels"}', "Give only the name in 'round_set', such as R1."),
        ("write_answer", '{"rows":["C1.1 Sentinels"]}', "Give only the name in 'rows.0', such as C1.3."),
        ("write_answer", '{"rows":["C1.1","C1.2","C1.3","C1.4","C1.5","C1.6"]}', "Give at most 5 rows."),
        ("check_coverage", '{"team":"Sentinels"}', "Choose a tool from the tool list."),
    ],
)
def test_bad_calls_do_not_spend_the_tool_budget(name, args, feedback):
    model = ScriptedModel([ModelReply(None, [ToolCall("bad", name, args)]), GIVE_UP, GIVE_UP], validate=False)
    answer = ask(model)
    response = model.turns[1].messages[-1]
    assert (response["role"], response["tool_call_id"]) == ("tool", "bad")
    assert feedback in response["content"]
    assert [entry.tool for entry in answer.calls] == READY


@pytest.mark.parametrize("args", ['{"rows":["C1.1"],"options":[{"agent":"Fa', "[]"])
def test_arguments_that_are_not_a_json_object_go_back_to_the_model_as_an_empty_one(args):
    # A call cut off at the reply's length limit: the model server reads earlier calls again and fails on one it can't.
    model = ScriptedModel([ModelReply(None, [ToolCall("cut", "write_answer", args)]), GIVE_UP, GIVE_UP], validate=False)
    ask(model)
    sent, answered = model.turns[1].messages[-2:]
    assert sent["tool_calls"][0]["function"]["arguments"] == "{}"
    assert (answered["tool_call_id"], "valid JSON object" in answered["content"]) == ("cut", True)


def test_the_same_count_twice_is_refused_by_name():
    model = ScriptedModel([*COUNT_CALLS, *COUNT_CALLS, call("write_answer", rows=[GOOD])])
    answer = ask(model)
    assert "You already ran this as C1." in last_reply(model)
    assert [entry.tool for entry in answer.calls] == [*READY, "count_kills"]


def test_the_model_can_make_a_round_set_of_the_open_game():
    count = call("count_kills", round_set="R7", kind="kills")
    rounds = call("find_rounds", team="Cloud9", side="attack", winner="team")
    answer = ask(ScriptedModel([rounds, count, call("write_answer", rows=[GOOD])]), question="Where do we get kills?")
    assert answer.calls[len(READY)].arguments == {**rounds["arguments"], "team": "blue", "game_set": "G1"}
    assert answer.claims[0].counted_over == "Cloud9 on attack, won by the team"


def test_giving_up_is_questioned_once():
    model = ScriptedModel([GIVE_UP, *COUNT_CALLS, call("write_answer", rows=[GOOD])])
    assert ask(model).status == "answered"
    assert "Is there a count that fits?" in model.turns[1].messages[-1]["content"]


def test_no_call_is_prompted_and_the_models_own_words_never_reach_the_answer():
    words, thinking = "This model text must not reach the coach.", "Nor must this thinking."
    finished = [ToolCall("done", "write_answer", '{"cannot_answer":true}')]
    model = ScriptedModel([ModelReply(words, [], thinking), *[ModelReply(words, finished, thinking)] * 2])
    answer = ask(model)
    said, prompt = model.turns[1].messages[-2:]
    # The model gets its own thinking back, or it starts each step from nothing.
    assert said == {"role": "assistant", "content": words, "reasoning_content": thinking}
    assert prompt == {"role": "user", "content": "Use a tool call or write_answer."}
    assert answer.status == "no_answer"
    assert words not in answer.model_dump_json() and thinking not in answer.model_dump_json()


@pytest.mark.parametrize(
    "highlights, instead",
    [
        (["wrong map", "B Site"], "In which rounds were Sentinels recorded in B Site before the plant?"),
        (["wrong map"], "Where were Sentinels recorded before the plant?"),
    ],
)
def test_question_suggestion_uses_only_open_map_names(highlights, instead):
    answer = ask(ScriptedModel([GIVE_UP, GIVE_UP]), highlighted=highlights)
    assert answer.ask_instead == instead


@pytest.mark.parametrize(
    "question, item, instead",
    [
        ("Which path did they walk to B?", "Continuous movement", "Where were Sentinels recorded before the plant?"),
        (
            "Where did Haunt land?",
            "Where an ability landed",
            "Where did Sentinels stand when they used their abilities?",
        ),
        (
            "Did they hear our footsteps?",
            "Who could see whom, sound, or comms",
            "Which abilities did Sentinels use before the plant?",
        ),
        (
            "Which map did Sentinels ban?",
            "Tournament names, map picks and bans",
            "In which rounds did Sentinels save?",
        ),
        ("Where is the VOD?", "Video", "Where did Sentinels get their kills?"),
    ],
)
def test_what_the_data_never_has_is_said_before_the_model_is_asked(question, item, instead):
    answer = ask(ScriptedModel(), question=question)
    assert (answer.status, answer.item, answer.ask_instead) == ("not_in_data", item, instead)
    # Nor is the question suggested instead one of these.
    assert ask(ScriptedModel([GIVE_UP] * 3), question=instead).status == "no_answer"


def test_a_suggested_question_has_an_answer_in_this_game(monkeypatch):
    asked = "Where were Sentinels recorded before the plant?"
    # Not the question that just got no answer.
    assert ask(ScriptedModel([GIVE_UP] * 3), question=asked).ask_instead != asked
    from scouter.harness.count import CountTools

    count = CountTools.position_heat

    @wraps(count)
    def no_positions(*args, **kwargs):
        result = count(*args, **kwargs)
        return result.model_copy(update={"rows": []})

    monkeypatch.setattr(CountTools, "position_heat", no_positions)
    ability_use = CountTools.ability_use

    @wraps(ability_use)
    def no_places(*args, **kwargs):
        result = ability_use(*args, **kwargs)
        return result.model_copy(update={"rows": [row.model_copy(update={"area": None}) for row in result.rows]})

    for answer, instead in (
        (
            ask(ScriptedModel([GIVE_UP] * 2), highlighted=["B Site"]),
            "Where did Sentinels stand when they used their abilities?",
        ),
        # What the data never has comes with its own question.
        (
            ask(ScriptedModel(), question="Did they hear our footsteps?", highlighted=["B Site"]),
            "Which abilities did Sentinels use before the plant?",
        ),
    ):
        assert answer.ask_instead == instead
        # Looking for a question to suggest isn't part of the answer.
        assert all(entry.arguments.get("split_by") != "area" for entry in answer.calls)
    # Their abilities are recorded, but not where they stood.
    monkeypatch.setattr(CountTools, "ability_use", no_places)
    answer = ask(ScriptedModel(), question="Where did Haunt land?")
    assert answer.ask_instead == "Which abilities did Sentinels use before the plant?"


def test_tool_budget_leaves_out_the_apps_own_steps_and_is_announced_once():
    counts = [
        call("count_kills", round_set=f"R{number}", kind=kind) for kind in ("kills", "deaths") for number in range(1, 7)
    ]
    assert len(counts) == MAX_TOOL_CALLS
    model = ScriptedModel([counts, *[call("write_answer", rows=["C99.1"])] * MAX_DRAFTS])
    answer = ask(model)
    assert answer.status == "ran_out"
    assert [entry.tool for entry in answer.calls] == [*READY, *["count_kills"] * MAX_TOOL_CALLS]
    # The first row of each of the last counts of what the question asks about, Sentinels on defense.
    assert [claim.counted_over for claim in answer.claims] == ["Sentinels on defense"] * 2
    assert [" died in " in claim.text for claim in answer.claims] == [True, False]
    notice = {"role": "user", "content": "Tool calls have run out. Use write_answer."}
    for turn in model.turns[1:]:
        assert turn.messages.count(notice) == 1
        assert [tool["function"]["name"] for tool in turn.tools] == ["write_answer"]


def test_no_call_turn_limit():
    model = ScriptedModel([ModelReply(None, [])] * MAX_TURNS)
    answer = ask(model)
    assert answer.status == "ran_out"
    assert len(model.turns) == MAX_TURNS
    assert len(answer.calls) == len(READY)


def test_time_can_run_out_during_model_reply():
    clock = Clock()

    class LateModel(ScriptedModel):
        def reply(self, messages, tools, *, seconds):
            reply = super().reply(messages, tools, seconds=seconds)
            if len(self.turns) == 1:
                clock.now += 5
            else:
                clock.now += QUESTION_SECONDS
            return reply

    model = LateModel([COUNT_CALLS, call("write_answer", rows=[UNKNOWN])])
    answer = ask(model, clock=clock)
    assert [turn.seconds for turn in model.turns] == [60, 55]
    assert answer.status == "ran_out"
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]


def test_time_can_run_out_during_tool_and_keep_the_finished_count(monkeypatch):
    from scouter.harness.count import CountTools

    clock = Clock()
    count_kills = CountTools.count_kills

    def slow(*args, **kwargs):
        result = count_kills(*args, **kwargs)
        clock.now += QUESTION_SECONDS
        return result

    # Keep the signature visible to schema generation.
    monkeypatch.setattr(CountTools, "count_kills", wraps(count_kills)(slow))
    model = ScriptedModel([COUNT_CALLS])
    answer = ask(model, clock=clock)
    assert answer.status == "ran_out"
    assert [claim.text for claim in answer.claims] == [GOOD_TEXT]
    assert len(model.turns) == 1


def test_a_stopped_model_is_the_callers_to_report():
    with pytest.raises(ModelUnavailable):
        ask(ScriptedModel([ModelUnavailable()]))
    assert ask(ScriptedModel([ModelTimeout()])).status == "ran_out"


def test_unreadable_game_reports_no_answer_without_calling_model():
    def unreadable(entry):
        raise OSError("test data cannot be read")

    source = CatalogGameSource(sample_catalog(), reader=unreadable)
    for result in (ask(ScriptedModel(), source=source), ask(ScriptedModel(), game="missing")):
        assert result.status == "no_answer"
        assert result.message == "I couldn't read the open game."
        assert result.ask_instead is None


def test_compact_schemas_and_compare_rejects_filters_for_a_different_count():
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    game = runner.run("find_games", game_id=GAME).games[0]
    tools = ToolList(game, "blue", {"blue": "Cloud9", "sentinels": "Sentinels"})
    schemas = json.dumps(tools.schemas(), separators=(",", ":"))
    for snippet in ('"title":', '"default":null', '"type":"null"', '"map_areas"', '"find_games"', "end_reason"):
        assert snippet not in schemas
    parameters = {entry["function"]["name"]: entry["function"]["parameters"] for entry in tools.schemas()}
    find_rounds = parameters["find_rounds"]
    assert find_rounds["properties"]["plant_site"]["enum"] == ["A Site", "B Site"]
    assert tools.parse("ability_use", '{"round_set":"R1","team":null}')["team"] is None
    with pytest.raises(ValueError, match="unknown argument 'filters.player'"):
        tools.parse("compare", '{"tool":"economy","first":"R1","second":"R2","filters":{"player":"Kite"}}')


def test_weapon_tool_offers_gun_names_and_action_descriptions():
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    game = runner.run("find_games", game_id=GAME).games[0]
    tools = ToolList(game, "blue", {key: name for name, key in TEAM_IDS.items()})
    schemas = {entry["function"]["name"]: entry["function"]["parameters"] for entry in tools.schemas()}
    weapon = schemas["weapon_use"]["properties"]
    assert weapon["gun"]["enum"] == list(GUNS_BY_KEY.values())
    assert schemas["weapon_use"]["$defs"]["WeaponAction"]["enum"] == ["had", "kill"]
    assert weapon["action"]["description"] == "Count guns held at the end of the buy phase, or kills made with them."
    assert schemas["spike"]["properties"]["action"]["description"] == "Count plants or defuses."
    with pytest.raises(ValueError, match=r"Give 'gun' one of: 'Ares', 'Bucky', .* or 'Shorty'\.$"):
        tools.parse("weapon_use", '{"round_set":"R1","action":"had","gun":"not a gun"}')


@pytest.mark.parametrize(
    "tool,filters",
    [
        ("weapon_use", {"action": "kill", "gun": "Operator", "split_by": "player"}),
        ("spike", {"action": "plant", "split_by": "area"}),
        ("position_heat", {"area": "B Site", "part": "before_plant"}),
    ],
)
def test_compare_parses_filters_for_the_chosen_count(tool, filters):
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    game = runner.run("find_games", game_id=GAME).games[0]
    tools = ToolList(game, "blue", {key: name for name, key in TEAM_IDS.items()})
    args = {"tool": tool, "first": "R1", "second": "R2", "filters": filters}
    assert tools.parse("compare", json.dumps(args)) == args
