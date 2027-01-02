"""What the counts read of a game is kept with that read, and nothing else is."""

import gc
import json
import weakref
from copy import deepcopy

import pytest
from scripted_model import ScriptedModel, call

from scouter.catalog import SAMPLE, sample_catalog
from scouter.duels import collect_duel_evidence
from scouter.feed import RoundData
from scouter.harness import kept
from scouter.harness.answer import answer_question
from scouter.harness.kept import MAX_KEPT, duel_evidence, heat_evidence, keep, utility_evidence
from scouter.harness.prompt import Asked
from scouter.harness.source import CatalogGameSource
from scouter.harness.spike_count import with_listed_players
from scouter.heatmap import collect_heat_evidence
from scouter.library import read_playable_game
from scouter.utility import collect_utility_evidence

GAME = "showmatch.1.ascent"
CASES = json.loads((SAMPLE / "questions.json").read_text(encoding="utf-8"))
ENTRIES = sample_catalog().entries


def no_limit():
    pass


def fresh():
    return read_playable_game(ENTRIES[GAME], check_rounds=True)


def one_read():
    """A source that reads each game once, as the service does between two questions."""
    reads = {}

    def read(entry):
        if entry.game.id not in reads:
            reads[entry.game.id] = read_playable_game(entry, check_rounds=True)
        return reads[entry.game.id]

    return CatalogGameSource(sample_catalog(), read), reads


def ask(case, source):
    replies = [*case["expected_calls"], *(call("write_answer", **draft) for draft in case["drafts"])]
    model = ScriptedModel([*replies, *[call("write_answer", cannot_answer=True)] * 3])
    asked = Asked(question=case["question"], highlighted=case["highlighted"], view=case.get("view"))
    answer = answer_question(asked, model, source, GAME, "blue")
    return answer, [turn.messages for turn in model.turns], [turn.tools for turn in model.turns]


def everything_in(detail, rounds):
    return [
        collect_heat_evidence(detail, rounds),
        collect_duel_evidence(detail, rounds),
        collect_utility_evidence(detail, rounds),
    ]


@pytest.mark.parametrize("part", range(3))
def test_questions_on_one_read_answer_as_on_their_own(part):
    shared, reads = one_read()
    for case in [*CASES[part::3], *reversed(CASES[part::3])]:
        # The same facts, and the same words and tools for the model.
        assert ask(case, shared) == ask(case, one_read()[0]), case["id"]
    # None of them changed what the next one is given.
    (detail, rounds) = reads[GAME]
    found = kept._reads[id(detail)].found
    assert found["heat"] == collect_heat_evidence(*fresh())
    for what, evidence in found.items():
        if isinstance(what, tuple):
            kind, numbers = what
            collect = {"duels": collect_duel_evidence, "utility": collect_utility_evidence}[kind]
            assert evidence == collect(*fresh(), round_numbers=numbers), what


def test_the_next_question_doesnt_read_the_rounds_again(monkeypatch):
    shared, _ = one_read()
    case = next(case for case in CASES if case["question"] == "How do they hold A on defense?")
    first = ask(case, shared)
    monkeypatch.setattr(RoundData, "replay", lambda *_args, **_kwargs: pytest.fail("Read a round again"))
    assert ask(case, shared) == first


def test_a_replaced_game_is_counted_again():
    detail, rounds = fresh()
    before = heat_evidence(detail, rounds)
    assert heat_evidence(detail, rounds) is before
    # The same game with a round replaced, and a new read of it.
    changed = rounds | {1: deepcopy(rounds[2])}
    assert heat_evidence(detail, changed) == collect_heat_evidence(detail, changed) != before
    again = heat_evidence(*(read := fresh()))
    assert again is not before
    assert again == collect_heat_evidence(*read)
    # A round taken away.
    fewer = {number: data for number, data in rounds.items() if number != 3}
    assert heat_evidence(detail, fewer).rounds.keys() == fewer.keys()


def test_each_choice_of_rounds_is_kept_apart():
    detail, rounds = fresh()
    for numbers in ({1, 2}, {3}, {1, 2}):
        for find, collect in (
            (utility_evidence, collect_utility_evidence),
            (duel_evidence, collect_duel_evidence),
        ):
            found = find(detail, rounds, numbers, no_limit)
            assert found == collect(detail, rounds, round_numbers=numbers)
            assert found.scope.round_numbers == sorted(numbers)


def test_what_was_kept_goes_with_the_read():
    shared, reads = one_read()
    for case in CASES[:6]:
        ask(case, shared)
    detail = weakref.ref(reads[GAME][0])
    key = id(detail())
    assert key in kept._reads
    reads.clear()
    del shared
    gc.collect()
    assert detail() is None
    assert key not in kept._reads


def test_only_so_much_is_kept():
    detail, rounds = fresh()
    for number in range(MAX_KEPT + 5):
        keep(detail, rounds, number, lambda number=number: number)
        keep(detail, rounds, 0, lambda: pytest.fail("Dropped while in use"))
    assert len(kept._reads[id(detail)].found) == MAX_KEPT
    assert keep(detail, rounds, 1, lambda: "again") == "again"


def test_a_count_that_was_stopped_keeps_nothing():
    detail, rounds = fresh()
    left = iter(range(3))

    def check_time():
        if next(left, None) is None:
            raise TimeoutError

    with pytest.raises(TimeoutError):
        utility_evidence(detail, rounds, {1, 2}, check_time)
    found = utility_evidence(detail, rounds, {1, 2}, no_limit)
    assert found == collect_utility_evidence(detail, rounds, round_numbers={1, 2})


def test_players_from_the_games_own_list_are_added_to_a_copy():
    detail, rounds = fresh()
    teams = {team.id for team in detail.game.teams}
    evidence = utility_evidence(detail, rounds, rounds.keys(), no_limit)
    missing = next(iter(evidence.team_of))
    for what in (evidence.team_of, evidence.roster):
        for key in [key for key in what if missing in key or key == missing]:
            del what[key]
    before = deepcopy(evidence)
    added = with_listed_players(evidence, teams, rounds)
    assert missing in added.team_of
    assert evidence == before
