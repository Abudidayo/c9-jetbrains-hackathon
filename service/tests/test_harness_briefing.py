"""The briefing card on the invented full match."""

from dataclasses import replace

import pytest
from scripted_model import ScriptedModel
from test_harness_answer import GAME, ask
from test_harness_find import EditedRound
from test_harness_runner import Clock
from test_harness_spike import edit

from scouter.catalog import Catalog, sample_catalog
from scouter.harness.answer import RAN_OUT
from scouter.harness.briefing import MAX_FACTS, briefing_card
from scouter.harness.runner import MAX_TOOL_CALLS
from scouter.harness.source import CatalogGameSource, read_entry
from scouter.places import places_for_map


def brief(question, *, highlighted=(), **kwargs):
    """No reply is scripted, so the model being asked fails the test."""
    return ask(ScriptedModel(), question=question, highlighted=highlighted, **kwargs)


def edited_source(edit_round=lambda data: data, *, end_reason=None):
    def reader(entry):
        detail, rounds = read_entry(entry)
        if end_reason:
            records = [record.model_copy(update={"end_reason": end_reason}) for record in detail.rounds]
            detail = detail.model_copy(update={"rounds": records})
        return detail, {number: edit_round(data) for number, data in rounds.items()}

    return CatalogGameSource(sample_catalog(), reader=reader)


def test_every_fact_can_be_shown_and_none_repeats():
    answer = brief("Give me a briefing on Sentinels")
    assert len(answer.claims) == MAX_FACTS == len({claim.text for claim in answer.claims})
    assert len(answer.calls) <= MAX_TOOL_CALLS
    for claim in answer.claims:
        assert claim.count and claim.view and claim.marks
        assert len(claim.ticks) == claim.out_of
        assert sum(tick.found for tick in claim.ticks) == claim.count
        assert {ref.game_id for ref in claim.rounds} == {GAME}


@pytest.mark.parametrize(
    "question, title",
    [
        ("I need a briefing", "Briefing on Sentinels"),
        ("Can we get an overview for our next game against them?", "Briefing on Sentinels"),
        ("Summary of Cloud9 vs Sentinels", "Briefing on Sentinels"),
        ("Give me a briefing before we attack B", "Briefing on Sentinels at B Site"),
        ("a briefing on b main please", "Briefing on Sentinels at B Main"),
        ("Give me a summary of Sentinels on attack", "Briefing on Sentinels on attack"),
        ("Summary of Sentinels\u2019 defence on B", "Briefing on Sentinels at B Site on defense"),
        ("Brief us on Cloud9", "Briefing on Cloud9"),
        ("Summarise how we play against them", "Briefing on Cloud9"),
        ("Summarise how they play against us", "Briefing on Sentinels"),
        ("Summarise how we play against them on B", "Briefing on Cloud9 at B Site"),
        ("give me a briefing on b", "Briefing on Sentinels at B Site"),
        ("Give me a briefing on A", "Briefing on Sentinels at A Site"),
        ("GIVE ME A BRIEFING", "Briefing on Sentinels"),
        ("BRIEFING ON A PLEASE", "Briefing on Sentinels at A Site"),
        ("give me a briefing on a for our next game", "Briefing on Sentinels at A Site"),
        ("Summarise their a defense", "Briefing on Sentinels at A Site on defense"),
        ("Give me an A briefing", "Briefing on Sentinels at A Site"),
        ("Give me a briefing on site B", "Briefing on Sentinels at B Site"),
        ("Hi. A quick summary of Sentinels please", "Briefing on Sentinels"),
        ("Give Me A Briefing On Sentinels", "Briefing on Sentinels"),
        ("Give me a brief on Sentinels", "Briefing on Sentinels"),
        ("Write a briefing for our team on B", "Briefing on Sentinels at B Site"),
        ("Give our team a summary", "Briefing on Sentinels"),
        ("Give Cloud9 a briefing", "Briefing on Sentinels"),
        ("Can you prepare us a briefing on B?", "Briefing on Sentinels at B Site"),
        ("Create a summary for us", "Briefing on Sentinels"),
        ("Give me a Sentinels briefing", "Briefing on Sentinels"),
        ("Give me a quick Cloud9 summary", "Briefing on Cloud9"),
        ("Give me a defense summary", "Briefing on Sentinels on defense"),
        ("Give me a B briefing", "Briefing on Sentinels at B Site"),
        ("Give me a Sentinels briefing on A", "Briefing on Sentinels at A Site"),
        ("Give me a briefing before we play defense", "Briefing on Sentinels"),
        ("Summarise how we attack B", "Briefing on Cloud9 at B Site on attack"),
        ("A quick summary of Sentinels, please", "Briefing on Sentinels"),
        ("B briefing", "Briefing on Sentinels at B Site"),
        ("Summarise their B defense", "Briefing on Sentinels at B Site on defense"),
        ("Summarise how they attack and defend", "Briefing on Sentinels"),
        ("Give me a summary of their defense and their attack", "Briefing on Sentinels"),
    ],
)
def test_the_card_is_about_the_team_place_and_side_asked_for(question, title):
    answer = brief(question)
    assert (answer.status, answer.title) == ("answered", f"{title} - this game only")
    if title.endswith(("attack", "defense")):
        side = title.rsplit(" ", 1)[1]
        assert {claim.counted_over for claim in answer.claims} == {f"{title.split()[2]} on {side}"}


def test_a_highlighted_place_limits_the_card_unless_the_question_names_one():
    assert "at A Main" in brief("Give me a briefing.", highlighted=["A Main"]).title
    answer = brief("Give me a briefing on B Main.", highlighted=["A Main"])
    assert "at B Main" in answer.title
    assert all(" B Main " in claim.text for claim in answer.claims)


@pytest.mark.parametrize(
    "question",
    [
        "Where did they plant?",
        "Give me a summary of where they plant",
        "Summarise their buys",
        "Give me an overview of their eco rounds",
        "Summary of the rounds we lost",
        "Summarise round 7",
        "Briefing on Killjoy",
        "Give me a briefing on Juno",
        # Teams that aren't in this game: one in the library, one nobody here has.
        "Give me a briefing on Team Liquid",
        "Give me a briefing on Fnatic",
        "give me a briefing on fnatic",
        "Fnatic briefing",
        "c9 briefing",
        # Advice for us, not a card about us.
        "How do we get onto B? Give me a short summary",
        "Give me an overview of our options on B",
        "Give me a summary of how we should attack B",
        "Give me a briefing we can use on B",
        "Give me a briefing on attacking B",
        "Give me a briefing for our attack on B",
        "We attack B next. Briefing please",
        "Give me a summary of the defense we need on B",
        "Summarise their other game",
        # One thing, or one part of the game.
        "Summarise their smokes",
        "Summarise their retakes",
        "Give me a summary of the second half",
        "Summarise the last few rounds",
        "Give me a summary with a main focus on Sentinels",
        # Two places, two teams, or a site this map doesn't have.
        "Give me a briefing on A and B",
        "Summarise our attack and their defense",
        "Give me a briefing on C",
    ],
)
def test_other_questions_still_go_to_the_model(question):
    with pytest.raises(AssertionError, match="Unexpected model turn"):
        brief(question)


def test_here_is_the_one_place_highlighted():
    assert "at B Site" in brief("Summarise how they play here", highlighted=["B Site"]).title
    for highlighted in ((), ["A Site", "B Site"]):
        with pytest.raises(AssertionError, match="Unexpected model turn"):
            brief("Summarise how they play here", highlighted=highlighted)


def test_a_look_at_other_games_is_not_a_card():
    assert brief("Give me a briefing on Sentinels", look="this_game").title
    with pytest.raises(AssertionError, match="Unexpected model turn"):
        brief("Give me a briefing on Sentinels", look="other_maps")


def test_sites_with_as_many_plants_are_both_shown():
    texts = [claim.text for claim in brief("Brief us on Cloud9").claims]
    assert len(texts) == MAX_FACTS
    assert texts[-2:] == [
        "Cloud9 planted the spike at A Site in 3 of 12 attack rounds.",
        "Cloud9 planted the spike at B Site in 3 of 12 attack rounds.",
    ]


@pytest.mark.parametrize("team, words", [("blue", "our team"), ("sentinels", "the other team")])
def test_a_team_without_a_name(team, words):
    listing = sample_catalog()
    entry = listing.entries[GAME]
    teams = [item.model_copy(update={"name": None}) if item.id == team else item for item in entry.game.teams]
    game = entry.game.model_copy(update={"teams": teams})

    def reader(_):
        detail, rounds = read_entry(entry)
        return detail.model_copy(update={"game": game}), rounds

    source = CatalogGameSource(Catalog({GAME: replace(entry, game=game)}, []), reader=reader)
    answer = brief("Brief me on how we play" if team == "blue" else "Give me a briefing", source=source)
    assert answer.title == f"Briefing on {words} - this game only"
    assert answer.claims[0].text.startswith(f"{words.capitalize()} were recorded in ")
    assert not any(team in claim.text.split() + claim.counted_over.split() for claim in answer.claims)


def test_a_team_whose_name_starts_with_ours_is_not_us():
    teams = {"us": "T1", "them": "T1 Academy"}
    for question, team in (
        ("Briefing on T1 Academy", "them"),
        ("T1 Academy's attack, a summary", "them"),
        ("Brief us on T1", "us"),
    ):
        assert briefing_card(question, teams, "us", (), places_for_map("Ascent"), "Ascent").team_id == team


def test_no_plants_leaves_the_plant_fact_out():
    source = edited_source(edit, end_reason="opponentEliminated")
    answer = brief("Give me a briefing on Sentinels", source=source)
    assert len(answer.claims) == 4
    assert not any("spike" in claim.text for claim in answer.claims)


def test_records_that_cannot_say_who_planted_or_where_give_no_plant_fact():
    # The rounds say the spike went off, but the plant itself was not recorded: unknown, never "no plants".
    answer = brief("Give me a briefing on Sentinels", source=edited_source(edit, end_reason="bombExploded"))
    assert answer.claims and not any("spike" in claim.text for claim in answer.claims)


def test_a_place_with_nothing_to_say_gets_no_card():
    answer = brief("Write a briefing for Attacker Side Spawn on defense")
    assert (answer.status, answer.title, answer.claims) == ("no_answer", None, [])
    assert answer.ask_instead


def test_time_running_out_keeps_the_facts_found():
    clock = Clock()
    reads = []

    def slow(data):
        return EditedRound(data, lambda timeline: timeline)

    def reader(entry):
        reads.append(entry)
        # Invented: the read for the third fact comes after the question's time.
        if len(reads) == 10:
            clock.now += 60
        detail, rounds = read_entry(entry)
        return detail, {number: slow(data) for number, data in rounds.items()}

    answer = brief(
        "Give me a briefing on Sentinels", source=CatalogGameSource(sample_catalog(), reader=reader), clock=clock
    )
    assert (answer.status, answer.message) == ("ran_out", RAN_OUT)
    assert answer.title == "Briefing on Sentinels - this game only"
    assert 0 < len(answer.claims) < MAX_FACTS
