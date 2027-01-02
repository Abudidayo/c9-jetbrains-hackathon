"""Questions that look beyond the open game (docs/research/assistant-harness.md, section 7), on an invented library."""

import json
from dataclasses import replace
from datetime import UTC, datetime
from functools import cache

import pytest
from invented_library import OPEN, write_library
from scripted_model import ScriptedModel, call

from scouter.catalog import Catalog, catalog
from scouter.harness.answer import NO_ANSWER, ONE_GAME, answer_question
from scouter.harness.prompt import Asked
from scouter.harness.reach import MAX_OTHER_GAMES, read_reach
from scouter.harness.source import CatalogGameSource, read_entry

THIEVES, PAPER_1, PAPER_2 = "ex2-thieves.1.ascent", "ex2-paper-1.1.ascent", "ex2-paper-2.1.ascent"
HAVEN, OTHERS = "ex2-haven.1.haven", "ex2-others.1.ascent"
EXAMPLE_2 = "What does Sentinels usually do during eco rounds?"
IN_B_SITE = call("position_heat", round_set="R1", area="B Site", part="before_plant")
ABILITIES = call("ability_use", round_set="R1")


@pytest.fixture(scope="module")
def library(tmp_path_factory):
    return CatalogGameSource(catalog(write_library(tmp_path_factory.mktemp("library"))), cache(read_entry))


def ask(library, question, *calls, rows=("C1.1",), team="100-thieves", game=OPEN, **options):
    model = ScriptedModel([*calls, *[call("write_answer", rows=list(rows))] * 3])
    asked = Asked(question=question, **options)
    return answer_question(asked, model, library, game, team, seconds=300), model


def looked(answer):
    return [(item.game.game_id, item.round_count) for item in answer.looked_at]


def left(answer):
    return [(item.kind, item.game_ids, item.look) for item in answer.not_looked_at]


def test_example_2_counts_this_game_and_each_opponent_on_their_own(library):
    answer, model = ask(library, EXAMPLE_2, IN_B_SITE)
    line = "Sentinels were recorded in B Site before the plant in"
    assert answer.status == "answered"
    assert [claim.text for claim in answer.claims] == [
        f"{line} 2 of 2 defense eco rounds in this game. Only a few rounds.",
        f"{line} 2 of 2 defense eco rounds against 100 Thieves. Only a few rounds.",
        f"{line} 4 of 4 defense eco rounds across 2 games against 100 Thieves.",
        f"{line} 5 of 5 defense eco rounds across 2 games against Paper Rex.",
    ]
    assert [(claim.scope.this_game, claim.scope.with_this_game, claim.scope.opponent) for claim in answer.claims] == [
        (True, False, "100 Thieves"),
        (False, False, "100 Thieves"),
        (False, True, "100 Thieves"),
        (False, False, "Paper Rex"),
    ]
    # Every claim names its games and the rounds in each, which the coach can open.
    assert [(ref.game_id, ref.round_number) for ref in answer.claims[3].rounds] == [
        *((PAPER_1, number) for number in (5, 7, 9)),
        *((PAPER_2, number) for number in (2, 4)),
    ]
    for claim in answer.claims:
        assert {ref.game_id for ref in claim.rounds} <= {game.game_id for game in claim.scope.games}
        assert claim.counted_over == "Sentinels on defense, eco rounds"
    assert looked(answer) == [(OPEN, 2), (PAPER_1, 3), (THIEVES, 2), (PAPER_2, 2)]
    assert left(answer) == [("other_maps", [HAVEN], "other_maps")]
    assert answer.not_looked_at[0].text == "Sentinels on other maps"
    assert answer.notes[0] == "Small sample: 9 rounds in 4 games."
    # The model never sees the coach's choices or another game's raw rounds, only the counts.
    assert json.loads(model.turns[0].messages[1]["content"]) == {"question": EXAMPLE_2, "highlighted": []}
    offered = {tool["function"]["name"] for tool in model.turns[0].tools}
    assert "position_heat" in offered and not offered & {"find_rounds", "compare"}


def test_only_the_open_games_claim_opens_a_panel_and_it_shows_that_game_alone(library):
    answer, _ = ask(library, EXAMPLE_2, IN_B_SITE)
    here, *others = answer.claims
    assert (here.view.kind, here.view.heatmap.other_games) == ("heat_map", [])
    assert (
        here.view.heatmap.rounds
        == [ref.round_number for ref in here.ticks]
        == [ref.round_number for ref in here.rounds]
    )
    assert [(claim.view, claim.marks, claim.opens_in) for claim in others] == [(None, [], "chat")] * 3
    assert here.marks
    assert {tick.game_id for tick in others[-1].ticks} == {PAPER_1, PAPER_2}
    # A place on another map is never drawn on the open one.
    answer, _ = ask(library, "What do Sentinels usually do on Haven?", ABILITIES)
    assert answer.claims and all(not claim.marks for claim in answer.claims if claim.scope.weaker)


def test_a_removed_game_is_left_out_of_every_count(library):
    answer, _ = ask(library, EXAMPLE_2, IN_B_SITE, leave_out=[PAPER_1])
    assert answer.claims[-1].text.endswith("2 of 2 defense eco rounds against Paper Rex. Only a few rounds.")
    assert PAPER_1 not in dict(looked(answer))
    assert ("removed", [PAPER_1], None) in left(answer)
    assert all(ref.game_id != PAPER_1 for claim in answer.claims for ref in claim.rounds)


def test_this_game_only_says_that_one_game_shows_no_habit(library):
    economy = call("economy", round_set="R1")
    answer, _ = ask(library, "How often do Sentinels usually save?", economy, rows=["C1.2"], look="this_game")
    assert [claim.text for claim in answer.claims] == ["Sentinels played an eco in 2 of 12 defense rounds."]
    assert (answer.looked_at, ONE_GAME in answer.notes) == ([], True)
    assert left(answer) == [("same_map", [PAPER_1, THIEVES, PAPER_2], "same_map")]


@pytest.mark.parametrize("others", [(), (HAVEN,)])
def test_no_other_game_on_the_map_says_so_and_names_what_to_load(library, others):
    kept = {game_id: library.entries[game_id] for game_id in (OPEN, *others)}
    answer, _ = ask(CatalogGameSource(Catalog(kept, []), library._reader), EXAMPLE_2, ABILITIES)
    assert "No other Sentinels games on Ascent here. Load one to compare." in answer.notes
    assert answer.claims[0].text.endswith("in this game. Only a few rounds.")
    # With nothing more on this map, other maps are read and marked as weaker.
    assert [claim.scope.weaker for claim in answer.claims] == [False, *[True for _ in others]]
    assert (ONE_GAME in answer.notes) == (not others)


def test_other_maps_are_read_only_when_asked_and_are_marked_weaker(library):
    question = "Which abilities do Sentinels usually use on ecos on other maps?"
    answer, _ = ask(library, question, ABILITIES)
    last = answer.claims[-1]
    assert last.scope.weaker
    # It wasn't used in the one eco round there, which is a count of 0 and not a gap.
    assert last.text == "Jett used Updraft in 0 of 1 defense eco round on Haven against Paper Rex. Only a few rounds."
    assert [item.game.game_id for item in answer.looked_at if item.weaker] == [HAVEN]
    # A place on this map isn't a place on that one, so it stays out and says why.
    answer, _ = ask(library, EXAMPLE_2, IN_B_SITE, look="other_maps")
    assert not any(claim.scope.weaker for claim in answer.claims)
    assert any(note.startswith("Other maps have other places") for note in answer.notes)


def test_a_place_nobody_was_in_is_counted_as_none_of_that_games_rounds(library):
    kills = call("count_kills", round_set="R1", kind="kills")
    answer, _ = ask(library, "Where do Sentinels usually get kills on ecos?", kills, rows=["C1.2"])
    assert answer.claims[0].text == "Sentinels got a kill in A Tree in 0 of 2 defense eco rounds in this game. " + (
        "Only a few rounds."
    )


def test_another_team_is_answered_from_its_own_games(library):
    question = "How would Paper Rex play defense on this part of the map?"
    answer, model = ask(library, question, call("ability_use", round_set="R1"), highlighted=["B Site"])
    assert dict(looked(answer)).keys() == {PAPER_1, PAPER_2, OTHERS}
    assert not any(claim.scope.this_game for claim in answer.claims)
    assert "Already counted in the highlighted places" in model.turns[0].messages[0]["content"]
    assert any("names no buy level, so these are full buy rounds" in note for note in answer.notes)


@pytest.mark.parametrize(
    "question, count, row, ending",
    [
        ("How often do they usually save?", call("economy", round_set="R2"), "C1.2", "defense rounds in this game."),
        ("Who usually wins the fights?", call("duels", round_set="R1"), "C1.2", "in this game."),
        (
            "Where do they usually defuse?",
            call("spike", round_set="R1", action="defuse", split_by="area"),
            "C1.1",
            "with a plant in this game. Only a few rounds.",
        ),
        (
            "Which guns do they usually have on ecos?",
            call("weapon_use", round_set="R1", action="had"),
            "C1.2",
            "eco rounds in this game. Only a few rounds.",
        ),
        (
            "Which abilities do they usually use together on ecos?",
            call("ability_order", round_set="R1"),
            "C1.1",
            "eco rounds in this game. Only a few rounds.",
        ),
    ],
)
def test_every_count_can_be_split_by_game(library, question, count, row, ending):
    answer, model = ask(library, question, count, rows=[row])
    assert answer.status == "answered", model.turns[-1].messages[-1]
    assert answer.claims[0].text.endswith(ending)
    assert len(answer.claims) > 1


@pytest.mark.parametrize(
    "question, said",
    [("in the games we lost", True), ("in every match where we lost", True), ("in our other games", False)],
)
def test_a_question_about_the_games_someone_won_or_lost_says_all_were_counted(library, question, said):
    answer, _ = ask(library, f"How did we hold B {question}?", IN_B_SITE)
    assert (answer.status, len(answer.looked_at) > 1) == ("answered", True)
    assert ("This counts every game looked at, won or lost." in answer.notes) is said


def test_a_round_number_says_nothing_about_other_games(library):
    answer, _ = ask(library, f"{EXAMPLE_2} Like in round 5?", IN_B_SITE)
    assert answer.status == "answered" and len(answer.claims) == 4
    assert not any("round 5" in note for note in answer.notes)


def test_a_question_that_only_points_here_names_a_wider_look(library):
    economy = call("economy", round_set="R1")
    answer, _ = ask(library, "How often do Sentinels save on defense?", economy, rows=["C1.2"])
    assert (answer.looked_at, left(answer)) == ([], [("same_map", [PAPER_1, THIEVES, PAPER_2], "same_map")])
    answer, _ = ask(library, "How often do Sentinels save like this?", economy, rows=["C1.2"])
    assert answer.not_looked_at == []


def test_no_round_that_fits_says_what_it_looked_for(library):
    # Round 1 alone is left in the open game, so there is no eco to count.
    def reader(entry):
        detail, rounds = library.read_game(entry.game.id)
        first = [record for record in detail.rounds if record.number == 1]
        return detail.model_copy(update={"rounds": first}), {1: rounds[1]}

    only = Catalog({OPEN: library.entries[OPEN]}, [])
    answer, _ = ask(CatalogGameSource(only, reader), EXAMPLE_2, rows=[])
    assert answer.status == "no_answer"
    assert answer.message == "I found no rounds of Sentinels on defense, eco rounds in the games I looked at."


def test_removing_every_game_says_so(library):
    question = "How would Paper Rex play defense?"
    answer, model = ask(library, question, leave_out=[PAPER_1, PAPER_2, OTHERS, HAVEN])
    assert (answer.status, answer.message) == ("no_answer", "Every game I could look at was removed.")
    assert model.turns == []


def test_running_out_of_time_still_says_which_games_were_looked_at(library):
    class SlowModel(ScriptedModel):
        def reply(self, *args, **kwargs):
            # The time runs out while it writes the answer, after its count.
            nonlocal now
            now = 60 * len(self.turns)
            return super().reply(*args, **kwargs)

    now = 0
    model = SlowModel([IN_B_SITE, call("write_answer", rows=["C1.1"])])
    answer = answer_question(Asked(question=EXAMPLE_2), model, library, OPEN, "100-thieves", clock=lambda: now)
    assert answer.status == "ran_out" and answer.message != NO_ANSWER
    assert len(answer.looked_at) > 1 and answer.claims


def test_invented_games_and_the_coachs_own_are_never_read_together(library):
    entries = dict(library.entries)
    entries[THIEVES] = replace(entries[THIEVES], game=entries[THIEVES].game.model_copy(update={"source": "local"}))
    answer, _ = ask(CatalogGameSource(Catalog(entries, []), library._reader), EXAMPLE_2, IN_B_SITE)
    assert THIEVES not in dict(looked(answer))


def test_only_the_newest_games_are_read_and_the_rest_are_named(library):
    entries = dict(library.entries)
    for number in range(MAX_OTHER_GAMES):
        started = datetime(2026, 1, number + 1, tzinfo=UTC)
        game = entries[THIEVES].game.model_copy(update={"id": f"old-{number}", "started_at": started})
        entries[game.id] = replace(entries[THIEVES], game=game)

    def reader(entry):
        detail, rounds = library.read_game(THIEVES if entry.game.id.startswith("old-") else entry.game.id)
        return detail.model_copy(update={"game": entry.game}), rounds

    answer, _ = ask(CatalogGameSource(Catalog(entries, []), reader), EXAMPLE_2, ABILITIES)
    assert len(answer.looked_at) == MAX_OTHER_GAMES + 1
    assert ("older", ["old-2", "old-1", "old-0"], None) in left(answer)


def reach(library, question, look=None, their_side=None, coach="100-thieves"):
    return read_reach(question, look, library.entries, OPEN, coach, their_side, {"Baxley": "sentinels"})


@pytest.mark.parametrize(
    "question, team, opponent",
    [
        (EXAMPLE_2, "sentinels", None),
        ("Do they always stack B?", "sentinels", None),
        ("What do we usually do on ecos?", "100-thieves", None),
        ("What do they usually do against us?", "sentinels", "100-thieves"),
        ("What do we tend to do against them?", "100-thieves", "sentinels"),
        ("How did Sentinels play against Paper Rex?", "sentinels", "paper-rex"),
        ("How would Paper Rex play defense here?", "paper-rex", None),
        ("What do they usually do against other teams?", "sentinels", None),
        ("What should we expect against Paper Rex?", "paper-rex", None),
        ("What should we look out for against Paper Rex?", "paper-rex", None),
        ("In the other Sentinels games, how often did Juno play on B?", "sentinels", None),
        ("How does our attack here compare with our other Ascent games?", "100-thieves", None),
        ("Across all the Ascent games we have, how often do Sentinels plant on A?", "sentinels", None),
        ("How often do they save after we plant on B? All games please.", "sentinels", None),
        ("How many of our deaths were on Catwalk over every game we have?", "100-thieves", None),
        ("Do they plant on A or B more, from the games we have?", "sentinels", None),
        ("How did we hold B in the games we lost?", "100-thieves", None),
        ("In the last few games we have lost pistol, what happened?", "100-thieves", None),
        ("From the games we've played how often do they save?", "sentinels", None),
        ("How do they hold B in the matches we have?", "sentinels", None),
        ("Is it normal for Baxley to be in A Main this early?", "sentinels", None),
        ("Is it normal for us to lose the pistol?", "100-thieves", None),
        ("Do they always hold B like this, or only this game?", "sentinels", None),
        ("Is Baxley dying more in this game than usual?", "sentinels", None),
        ("When do they usually push mid, this game and the others?", "sentinels", None),
        ("Every time we play Sentinels, do they rush B?", "sentinels", None),
        ("Every time we play them they rush B", "sentinels", None),
        ("Every time we play them, how do we lose pistol?", "sentinels", None),
        ("When we play them they usually rush B", "sentinels", None),
        ("What went wrong last time we played Sentinels?", "100-thieves", None),
        ("Last time we played Paper Rex how many pistols did we win?", "100-thieves", None),
        ("What did they do in their last match on Sunday?", "sentinels", None),
        ("How have they played in their other games this week?", "sentinels", None),
        ("In the last Paper Rex vs Sentinels match, what did Sentinels do on pistols?", "sentinels", "paper-rex"),
        ("In the last Paper Rex vs Sentinels match, what did Paper Rex do on pistols?", "paper-rex", "sentinels"),
        ("In the last PRX vs SEN match, what did SEN do on pistols?", "sentinels", "paper-rex"),
        # The two teams of the open game say which match we prepare for, not which games to read.
        ("100 Thieves vs Sentinels: what do Sentinels usually do on ecos?", "sentinels", None),
    ],
)
def test_the_question_says_whose_games_are_read(library, question, team, opponent):
    found = reach(library, question)
    assert (found.team_id, found.opponent_id) == (team, opponent)


@pytest.mark.parametrize(
    "question",
    [
        "How do they hold B?",
        "What do they do like this?",
        "What do they do every round?",
        "What do they usually do in this game?",
        "How do we get onto B against Sentinels?",
        "They have been pushing A Main all game, how do we stop it?",
        "What do they do in the game we have open?",
        "What is the other team's game plan on B? Any game plan for A?",
        "How did we play every match point?",
        "Did we win each match-up on B?",
        "What do they usually do in this game and where do they plant?",
        "Did they play mind games with us on B?",
        "What should we change for our next games?",
        "We have two games on Friday, what should we fix?",
        "Every time we play slow, what happens?",
        "Is it normal for a team to stack B?",
        "Which round matches this one?",
        "How do they hold the library?",
        "What does the other team do this game on ecos?",
    ],
)
def test_other_questions_stay_in_the_open_game(library, question):
    assert reach(library, question) is None


def test_the_open_round_gives_the_side_the_question_leaves_out(library):
    assert reach(library, EXAMPLE_2, their_side="attacker").side == "attacker"
    assert reach(library, "What do we usually do on ecos?", their_side="attacker").side == "defender"
    named = reach(library, "What do Sentinels usually do on defense ecos?", their_side="attacker")
    assert (named.side, named.buy, named.side_note, named.buy_note) == ("defender", "eco", None, None)


@pytest.mark.parametrize(
    "question, team, side",
    [
        ("How do they usually attack B?", "sentinels", "attacker"),
        ("Where do they usually plant?", "sentinels", "attacker"),
        ("Where do they usually defuse?", "sentinels", "defender"),
        ("What do they usually do when we're on attack?", "sentinels", "defender"),
        ("When we attack B, where do they usually play?", "sentinels", "defender"),
        ("How do Sentinels usually play defense?", "sentinels", "defender"),
        ("How would Paper Rex play defense on this part of the map?", "paper-rex", "defender"),
        ("How do they usually defend B?", "sentinels", "defender"),
        ("How do we usually defend B?", "100-thieves", "defender"),
        ("How do they usually get onto B?", "sentinels", "attacker"),
        ("How do they usually hold B after we plant?", "sentinels", "defender"),
        ("When 100 Thieves attack B, what do Sentinels usually do?", "sentinels", "defender"),
        ("How should we attack B against Paper Rex?", "paper-rex", "defender"),
        ("How do we get onto B against Paper Rex?", "paper-rex", "defender"),
        ("Where do we usually die when they stack B?", "100-thieves", "attacker"),
        ("How does Paper Rex hold B when they save?", "paper-rex", "defender"),
        ("What does Baxley usually do on attack?", "sentinels", "attacker"),
        ("Do we know what they usually do on attack?", "sentinels", "attacker"),
        ("How do they usually split onto B?", "sentinels", "attacker"),
        ("How do our opponents usually defend B?", "sentinels", "defender"),
        ("I think they usually stack B, is that right?", "sentinels", "defender"),
        ("I'd like to see how they usually attack B", "sentinels", "attacker"),
        ("We'd like to know where they usually plant", "sentinels", "attacker"),
        ("What do we know about how Sentinels usually defend B?", "sentinels", "defender"),
        ("Where should I expect Sentinels to usually play on defense?", "sentinels", "defender"),
        ("How do I beat their usual B stack?", "sentinels", "defender"),
        ("My team struggles on B, how do they usually hold it?", "sentinels", "defender"),
        ("Where do they usually expect us on attack?", "sentinels", "defender"),
        ("Where do enemies usually come from when we defend A?", "sentinels", "attacker"),
        ("How should our team attack B against Paper Rex?", "paper-rex", "defender"),
        ("How should I attack B against Paper Rex?", "paper-rex", "defender"),
        ("What can we expect from them on defense usually?", "sentinels", "defender"),
        ("What should we expect from them on defense in their other games?", "sentinels", "defender"),
        ("How do retakes usually go on B?", "sentinels", "defender"),
        ("What should we expect when we attack B against Paper Rex?", "paper-rex", "defender"),
        ("What should we usually expect when we attack B?", "sentinels", "defender"),
        ("Where should I expect them on defense, usually?", "sentinels", "defender"),
        ("Tell me about their usual B hold and how we can beat it", "sentinels", "defender"),
        ("Where do we usually get killed by them on attack?", "100-thieves", "attacker"),
        ("Where do we usually kill enemies on defense?", "100-thieves", "defender"),
        ("Do we usually look for picks on attack?", "100-thieves", "attacker"),
        ("Can we see how we usually attack B?", "100-thieves", "attacker"),
        ("Where do my players usually die when they stack B?", "100-thieves", "attacker"),
        ("We struggle on B how do they usually hold it?", "sentinels", "defender"),
        ("How does attack usually go on B?", "sentinels", "attacker"),
        ("How does defense usually go on B?", "sentinels", "defender"),
        ("How do teams usually get onto B against Paper Rex?", "paper-rex", "defender"),
        ("How do Paper Rex and Sentinels usually differ on defense?", "paper-rex", "defender"),
    ],
)
@pytest.mark.parametrize("their_side", [None, "attacker", "defender"])
def test_a_side_is_read_as_the_side_of_the_team_named_with_it(library, question, team, side, their_side):
    found = reach(library, question, their_side=their_side)
    assert (found.team_id, found.side, found.map, found.problem) == (team, side, "Ascent", None)


@pytest.mark.parametrize("plant", ["after they plant", "after the plant", "post-plant"])
def test_holding_after_their_own_plant_says_which_side_is_counted(library, plant):
    found = reach(library, f"How do they usually hold B {plant}?")
    assert found.side == "attacker" and found.side_note.startswith("These are attack rounds only.")


@pytest.mark.parametrize("what", ["fights", "kills", "retakes", "smokes", "ecos", "enemies"])
def test_an_ordinary_word_is_not_taken_for_a_name(library, what):
    assert reach(library, f"Where do {what} usually happen on B?").problem is None


@pytest.mark.parametrize(
    "question, team, buy",
    [
        ("What do they usually do on ecos when we attack B?", "sentinels", "eco"),
        ("What do they usually do against us on ecos?", "sentinels", "eco"),
        ("What do Paper Rex usually do when they save?", "paper-rex", "eco"),
        ("What do they usually do when we win our pistol?", "sentinels", "pistol"),
        ("How do they usually force us off B?", "sentinels", "full buy"),
        ("What does PRX usually do on ecos?", "paper-rex", "eco"),
        ("What does prx usually do on ecos?", "paper-rex", "eco"),
        ("What does Thieves usually do on ecos?", "100-thieves", "eco"),
        ("What do 100T usually do on ecos?", "100-thieves", "eco"),
        ("What does the other team usually do on ecos?", "sentinels", "eco"),
        ("What does KAY/O usually do on ecos?", "sentinels", "eco"),
        ("I want to know what they usually do on ecos", "sentinels", "eco"),
        ("Do they usually save smokes for the retake?", "sentinels", "full buy"),
        ("Do they usually save both smokes for the retake?", "sentinels", "full buy"),
        ("Did they usually save both rounds after losing the pistol?", "sentinels", "eco"),
    ],
)
def test_a_buy_is_read_as_the_buy_of_the_team_named_with_it(library, question, team, buy):
    found = reach(library, question)
    assert (found.team_id, found.buy, found.problem) == (team, buy, None)


@pytest.mark.parametrize(
    "question, problem",
    [
        ("What do they usually do when we save?", "I can only pick rounds by what Sentinels bought"),
        ("What do they usually do on anti-ecos?", "I can only pick rounds by what Sentinels bought"),
        ("What do they usually do against our eco?", "I can only pick rounds by what Sentinels bought"),
        ("How do they usually play B against ecos?", "I can only pick rounds by what Sentinels bought"),
        ("How do they usually handle an eco?", "I can only pick rounds by what Sentinels bought"),
        ("Do they usually lose to teams on ecos?", "I can only pick rounds by what Sentinels bought"),
        ("What does Fnatic usually do on ecos?", "I don't know Fnatic. Name a team in the Library"),
    ],
)
def test_a_question_these_games_cant_answer_says_why(library, question, problem):
    answer, model = ask(library, question)
    assert answer.status == "no_answer" and answer.message.startswith(problem)
    assert model.turns == []


def test_naming_another_map_looks_there(library):
    for question in ("Which abilities do Sentinels use on Haven?", "Which abilities do they use on other maps?"):
        answer, _ = ask(library, question, ABILITIES)
        assert HAVEN in dict(looked(answer)), question
        assert any(claim.scope.weaker or claim.scope.games[0].map == "Haven" for claim in answer.claims)
    assert reach(library, "Which abilities do they usually use on Split?").map == "Split"


def without(library, game_ids, first_round_only=()):
    """The library without some games, and with others cut to their first round."""

    def reader(entry):
        detail, rounds = library.read_game(entry.game.id)
        if entry.game.id not in first_round_only:
            return detail, rounds
        first = [record for record in detail.rounds if record.number == 1]
        return detail.model_copy(update={"rounds": first}), {1: rounds[1]}

    return CatalogGameSource(
        Catalog({key: entry for key, entry in library.entries.items() if key not in game_ids}, []), reader
    )


def test_other_maps_answer_when_this_one_has_none_of_the_rounds(library):
    few = without(library, {THIEVES, PAPER_1, PAPER_2}, first_round_only={OPEN})
    answer, model = ask(few, EXAMPLE_2, call("ability_use", round_set="R3"))
    assert answer.status == "answered", model.turns[-1].messages[-1]
    assert {game.game_id for claim in answer.claims for game in claim.scope.games} == {HAVEN}
    assert "I found none of these rounds on Ascent, so they are from other maps." in answer.notes
    # Finding no answer doesn't mean there were no such rounds.
    answer, _ = ask(few, EXAMPLE_2, *[call("write_answer", cannot_answer=True)] * 2, rows=[])
    assert (answer.status, answer.message) == ("no_answer", "I couldn't find an answer in these games.")


def test_how_often_they_save_includes_other_maps_and_every_round_there(library):
    # R1 holds only the rounds they saved in, so the count goes over all of their rounds.
    answer, _ = ask(
        library, "How often do they usually save on other maps?", call("economy", round_set="R1"), rows=["C1.2"]
    )
    assert answer.claims[0].text == "Sentinels played an eco in 2 of 12 defense rounds in this game."
    assert answer.claims[-1].scope.weaker and answer.claims[-1].scope.games[0].game_id == HAVEN
    assert dict(looked(answer))[OPEN] == 12


def test_the_games_to_load_are_named_as_they_are(library):
    answer, _ = ask(library, EXAMPLE_2, IN_B_SITE, leave_out=[PAPER_1, PAPER_2, THIEVES])
    assert not any("Load one" in note for note in answer.notes)
    others = without(library, {THIEVES})
    answer, _ = ask(others, "What do Sentinels usually do against us on ecos?", ABILITIES)
    assert "No other Sentinels games against 100 Thieves on Ascent here. Load one to compare." in answer.notes
    none = without(library, {PAPER_1, PAPER_2, HAVEN})
    answer, _ = ask(none, "What do Sentinels usually do against Paper Rex on ecos?")
    assert answer.message == "There are no Sentinels games against Paper Rex on Ascent here. Load one to compare."


def test_a_wider_look_is_named_for_the_team_it_would_read(library):
    answer, _ = ask(library, "How often do we save on defense?", call("economy", round_set="R1"), rows=["C1.1"])
    (offered,) = answer.not_looked_at
    assert offered.text == "100 Thieves in other games on Ascent"
    assert set(offered.game_ids) == {THIEVES, OTHERS}
    assert reach(library, "How often do we save on defense?", look=offered.look).team_id == "100-thieves"


def test_a_game_that_cant_be_read_has_no_round_count_and_is_named(library):
    def reader(entry):
        if entry.game.id == PAPER_1:
            raise OSError("invented")
        return library.read_game(entry.game.id)

    answer, _ = ask(CatalogGameSource(Catalog(dict(library.entries), []), reader), EXAMPLE_2, IN_B_SITE)
    (unread,) = (item for item in answer.looked_at if item.problem)
    assert (unread.game.game_id, unread.round_count) == (PAPER_1, None)
    assert "vs Paper Rex, 30 Oct has no counted round: The game's round records could not be read." in answer.notes


def changed(library, edit):
    """The library with each game's details changed, as `edit(game_id, detail)` returns them."""

    def reader(entry):
        detail, rounds = library.read_game(entry.game.id)
        return edit(entry.game.id, detail), rounds

    return CatalogGameSource(Catalog(dict(library.entries), []), reader)


def without_buys(game_id, numbers):
    def edit(this_id, detail):
        if this_id != game_id:
            return detail
        unknown = {"credits": None, "loadout_value": None}
        return detail.model_copy(
            update={
                "rounds": [
                    record.model_copy(update={"teams": [team.model_copy(update=unknown) for team in record.teams]})
                    if record.number in numbers
                    else record
                    for record in detail.rounds
                ]
            }
        )

    return edit


def test_a_game_with_no_recorded_buys_is_not_one_with_no_such_rounds(library):
    answer, _ = ask(changed(library, without_buys(PAPER_1, range(1, 99))), EXAMPLE_2, IN_B_SITE)
    (unknown,) = (item for item in answer.looked_at if item.game.game_id == PAPER_1)
    assert (unknown.round_count, unknown.problem) == (None, "buy level not recorded in rounds 2-12")
    assert "vs Paper Rex, 30 Oct has no counted round: buy level not recorded in rounds 2-12." in answer.notes
    question = "What do Sentinels usually do on force buys?"
    answer, _ = ask(changed(library, without_buys(PAPER_2, {3})), question, IN_B_SITE)
    problems = {item.game.game_id: (item.round_count, item.problem) for item in answer.looked_at}
    assert problems[PAPER_2] == (None, "buy level not recorded in round 3")


def test_no_answer_names_the_game_of_each_round_a_count_left_out(library):
    def edit(game_id, detail):
        return without_buys(game_id, range(1, 99))(game_id, detail)

    answer, _ = ask(changed(library, edit), EXAMPLE_2, IN_B_SITE, rows=[])
    assert answer.message == "I found no rounds of Sentinels on defense, eco rounds in the games I looked at."
    (note,) = answer.notes
    start = "Positions in B Site before the plant - Sentinels on defense, eco rounds: no round could be counted."
    assert note.startswith(f"{start} This game: Left out rounds 2-12: buy level not recorded.")
    assert " vs Paper Rex, 30 Oct: Left out rounds 2-12: buy level not recorded." in note


def test_a_game_that_is_only_partly_read_shows_the_rounds_it_was_counted_for(library):
    entries = dict(library.entries)
    entries[PAPER_1] = replace(entries[PAPER_1], finished=False)
    answer, _ = ask(CatalogGameSource(Catalog(entries, []), library._reader), EXAMPLE_2, IN_B_SITE)
    assert dict(looked(answer))[PAPER_1] == 3
    assert "vs Paper Rex, 30 Oct may miss some rounds: This game is marked as unfinished." in answer.notes


def test_this_game_only_can_always_be_widened_again(library):
    def this_game(source, **options):
        return left(ask(source, EXAMPLE_2, ABILITIES, look="this_game", **options)[0])

    # With no other game on this map, a wider look reads other maps.
    assert this_game(without(library, {THIEVES, PAPER_1, PAPER_2})) == [("other_maps", [HAVEN], "other_maps")]
    # Games the coach took out aren't offered as if they could be included. They can be put back.
    every = [PAPER_1, THIEVES, PAPER_2]
    assert this_game(library, leave_out=every) == [("other_maps", [HAVEN], "other_maps"), ("removed", every, None)]
    assert this_game(library, leave_out=[PAPER_1]) == [
        ("same_map", [THIEVES, PAPER_2], "same_map"),
        ("removed", [PAPER_1], None),
    ]


def test_a_wider_look_that_cant_be_answered_is_not_offered(library):
    question = "Where do Sentinels stand when we save?"
    assert reach(library, question, look="same_map").problem
    answer, _ = ask(library, question, IN_B_SITE)
    assert answer.not_looked_at == []


def test_other_games_are_read_once_when_this_games_map_is_not_recorded(library):
    entries = dict(library.entries)
    entries[OPEN] = replace(entries[OPEN], game=entries[OPEN].game.model_copy(update={"map": None}))
    source = CatalogGameSource(Catalog(entries, []), library._reader)
    answer, _ = ask(source, EXAMPLE_2, ABILITIES, look="this_game")
    (offered,) = answer.not_looked_at
    assert (offered.text, offered.look) == ("Sentinels in other games", "same_map")
    answer, _ = ask(source, EXAMPLE_2, ABILITIES, look=offered.look)
    games = [item.game.game_id for item in answer.looked_at]
    assert sorted(games) == sorted([OPEN, *offered.game_ids])
    assert "This game's map isn't recorded, so the other games may be on other maps." in answer.notes


def test_questions_about_their_other_games_look_there_and_one_game_says_it_is_one(library):
    for question in ("How does this game compare to their other games?", "What did they do in their last game?"):
        assert reach(library, question) is not None, question
    economy = call("economy", round_set="R1")
    answer, _ = ask(library, "How often do Sentinels usually save in this game?", economy, rows=["C1.2"])
    assert ONE_GAME in answer.notes


def test_round_wins_split_across_games_and_player_totals_are_open_game_only(library):
    answer, model = ask(
        library, "What's Sentinels' record on defense ecos?", call("rounds_won", round_set="R1"), look="same_map"
    )
    assert answer.status == "answered"
    assert len(answer.claims) == 4
    assert answer.claims[0].text.endswith("defense eco rounds in this game. Only a few rounds.")
    assert answer.claims[-1].text.endswith("defense eco rounds across 2 games against Paper Rex.")
    assert {"rounds_won"} <= {tool["function"]["name"] for tool in model.turns[0].tools}
    assert "kill_totals" not in {tool["function"]["name"] for tool in model.turns[0].tools}


@pytest.mark.parametrize(
    "question",
    ["How many kills do they usually get on defense?", "Where do they usually get the most kills on defense?"],
)
def test_wide_kill_questions_keep_the_existing_count(library, question):
    answer, model = ask(library, question, call("count_kills", round_set="R1", kind="kills"), look="same_map")
    assert answer.status == "answered" and all(claim.tool == "count_kills" for claim in answer.claims)
    assert len(model.turns) == 2


def test_wide_round_win_question_may_say_usually(library):
    answer, model = ask(
        library, "How many rounds do they usually win on defense?", call("rounds_won", round_set="R1"), look="same_map"
    )
    assert answer.status == "answered" and all(item.tool == "rounds_won" for item in answer.claims)
    assert len(model.turns) == 2
