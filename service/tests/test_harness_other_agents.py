"""Options with an agent one of our players played in another invented game."""

import re
from dataclasses import replace
from datetime import datetime
from threading import Event

import pytest
from scripted_model import ScriptedModel, call
from test_harness_answer import CASES, GAME, ask, last_reply
from test_harness_checker import OPEN, add_game, judge, rules
from test_harness_checker import runner as runner

from scouter.catalog import Catalog, sample_catalog
from scouter.harness import other_agents
from scouter.harness.draft import Draft, Option
from scouter.harness.other_agents import MAX_OTHER_GAMES, ONE_OTHER, game_name
from scouter.harness.reference import agent_abilities
from scouter.harness.results import PlayerAgent
from scouter.harness.source import CatalogGameSource, read_entry
from scouter.models import Team

DRILL = "practice.1.ascent"
CASE = CASES["other-agent-option"]
HAUNT = {"agent": "Fade", "ability": "Haunt", "text": "Haunt can reveal players on site."}
UPDRAFT = {"agent": "Jett", "ability": "Updraft", "text": "Updraft can lift a player high into the air."}
OFFERED = "Not played by us in this game, but in another one: "


def ask_for_options(options=(HAUNT, UPDRAFT), *, replies=1, question=CASE["question"], source=None):
    draft = call("write_answer", rows=["C1.1", "C2.1"], options=list(options))
    # A model can only write the agents it is offered, so a reply with another one isn't checked against the schema.
    model = ScriptedModel([draft] * replies, validate=False)
    return ask(model, question=question, highlighted=["B Site"], source=source), model


def library(*others, reader=read_entry):
    entries = [sample_catalog().entries[GAME], *others]
    return CatalogGameSource(Catalog({entry.game.id: entry for entry in entries}, []), reader=reader)


def drill(game_id=DRILL, **changes):
    entry = sample_catalog().entries[DRILL]
    if isinstance(started := changes.get("started_at"), str):
        changes["started_at"] = datetime.fromisoformat(started)
    return replace(entry, game=entry.game.model_copy(update={"id": game_id, **changes}))


def offered(model):
    return OFFERED in model.turns[0].messages[0]["content"]


def written_agents(model):
    schema = next(tool["function"] for tool in model.turns[0].tools if tool["function"]["name"] == "write_answer")
    return schema["parameters"]["$defs"]["WrittenOption"]["properties"]["agent"]["enum"]


def test_the_option_says_who_played_the_agent_and_in_which_game():
    answer, model = ask_for_options()
    ours, other = answer.options
    assert (ours.game_id, ours.game_name, ours.player_id, ours.player_name) == (None, None, None, None)
    assert (other.game_id, other.player_id, other.player_name) == (DRILL, "kite", "Kite")
    assert other.game_name == "Cloud9 vs Team Liquid - Ascent, 1 Jan 2026"
    assert other.plan
    assert offered(model) and "Jett" in written_agents(model)
    # The counts and the agents to look up stay those of the open game.
    find = next(tool["function"] for tool in model.turns[0].tools if tool["function"]["name"] == "agent_abilities")
    assert "Jett" not in find["parameters"]["properties"]["agents"]["items"]["enum"]
    assert {ref.game_id for claim in answer.claims for ref in claim.rounds} == {GAME}


@pytest.mark.parametrize(
    "player_id, agent, passes",
    [
        ("kite", "Sage", True),
        # Another of our players played it there, someone who isn't ours did, or the player had another agent there.
        ("quill", "Sage", False),
        ("fern", "Omen", False),
        ("kite", "Omen", False),
    ],
)
def test_the_checker_holds_the_option_to_the_player_the_agent_and_the_game(runner, player_id, agent, passes):
    names = [("kite", "blue", "Sage"), ("quill", "blue", "Sova"), ("fern", "red", "Omen")]
    here = [PlayerAgent(player_id=key, player_name=key, team_id="blue", agent="Jett") for key in ("kite", "quill")]
    there = [PlayerAgent(player_id=key, player_name=key, team_id=team, agent=played) for key, team, played in names]
    results = (
        *runner.results,
        add_game(runner, OPEN, players=here),
        add_game(runner, "other", players=there),
        agent_abilities([agent]),
    )
    option = Option(
        agent=agent,
        ability="Barrier Orb" if agent == "Sage" else "Dark Cover",
        text="It can hide the entrance.",
        game_id="other",
        player_id=player_id,
    )
    assert rules(judge(Draft(options=[option]), results)) == (set() if passes else {5})


@pytest.mark.parametrize(
    "text",
    [
        "Updraft would work better here.",
        "Updraft is a stronger pick.",
        "You should use Updraft here.",
        "Updraft is ideal here.",
        "Updraft is a great choice.",
        "Updraft is more useful than what we have.",
    ],
)
def test_the_option_is_never_called_the_better_pick(text):
    answer, model = ask_for_options([HAUNT, UPDRAFT | {"text": text}], replies=3)
    assert "not that this agent is a better pick" in last_reply(model)
    assert [option.agent for option in answer.options] == ["Fade"]


def test_only_one_option_uses_another_agent():
    cloudburst = UPDRAFT | {"ability": "Cloudburst", "text": "Cloudburst can hide the entrance."}
    answer, model = ask_for_options([UPDRAFT, cloudburst], replies=3)
    assert f"option 2: {ONE_OTHER}" in last_reply(model)
    assert [option.ability for option in answer.options] == ["Updraft"]


def test_a_bad_option_with_another_agent_does_not_take_the_place_of_a_good_one():
    better = UPDRAFT | {"text": "Updraft is a better way in."}
    cloudburst = UPDRAFT | {"ability": "Cloudburst", "text": "Cloudburst can hide the entrance."}
    answer, _ = ask_for_options([better, cloudburst], replies=3)
    assert [option.ability for option in answer.options] == ["Cloudburst"]


def test_without_a_highlight_it_comes_with_the_abilities_the_model_asks_for():
    counts = [
        call("position_heat", round_set="R1", area="B Site", part="before_plant"),
        call("agent_abilities", agents=["Fade"]),
    ]
    model = ScriptedModel([counts, call("write_answer", rows=["C1.1"], options=[HAUNT, UPDRAFT])])
    answer = ask(model, question="How do we get onto B?")
    assert not offered(model)
    assert OFFERED in model.turns[1].messages[-1]["content"]
    assert [option.player_name for option in answer.options] == [None, "Kite"]


@pytest.mark.parametrize("question", ["What utility do they use here?", "How many kills did we get here?"])
def test_a_question_that_asks_for_no_advice_reads_no_other_game(question):
    reads = []

    def reader(entry):
        reads.append(entry.game.id)
        return read_entry(entry)

    _, model = ask_for_options([], question=question, source=library(drill(), reader=reader))
    assert not offered(model)
    assert set(reads) == {GAME}


@pytest.mark.parametrize(
    "question", ["What do we do here?", "How can our team get past this?", "How to get past this setup?"]
)
def test_a_question_for_advice_is_offered_another_agent(question):
    _, model = ask_for_options([], question=question)
    assert offered(model)


def unreadable(entry):
    if entry.game.id != GAME:
        raise OSError("Invented unreadable game.")
    return read_entry(entry)


def rewritten(tmp_path, game_id, pattern, new):
    """The invented library with one game's match file saying something else."""
    listing = sample_catalog()
    entry = listing.entries[game_id]
    text, count = re.subn(pattern, new, entry.feed.read_text())
    assert count
    (feed := tmp_path / entry.feed.name).write_text(text)
    listing.entries[game_id] = replace(entry, feed=feed)
    return CatalogGameSource(listing)


@pytest.mark.parametrize(
    "game_id, pattern, new",
    [
        # The other game's Kite is someone else with the same name.
        (DRILL, r'"kite"', '"another-kite"'),
        # Kite's agent was not recorded in the other game.
        (DRILL, r'"Jett"', "null"),
        # An agent of ours was not recorded in this game: it may have been Jett.
        (GAME, r'("name":\s*"Orrin","character":\s*\{"name":\s*)"Breach"', r"\1null"),
    ],
    ids=["same name", "agent not recorded there", "agent not recorded here"],
)
def test_an_agent_the_records_do_not_give_our_player_is_not_offered(tmp_path, game_id, pattern, new):
    answer, model = ask_for_options([HAUNT], source=rewritten(tmp_path, game_id, pattern, new))
    assert answer.status == "answered" and not offered(model)


CLOUD9, LIQUID = Team(id="blue", name="Cloud9", rounds_won=None), Team(id="red", name="Team Liquid", rounds_won=None)


@pytest.mark.parametrize(
    "source",
    [
        library(),
        library(drill(), reader=unreadable),
        library(drill(teams=[LIQUID, Team(id="green", name="Cloud9", rounds_won=None)])),
    ],
    ids=["no other game", "unreadable other game", "another team with our name"],
)
def test_without_another_agent_nothing_changes(source):
    answer, model = ask_for_options([HAUNT], source=source)
    assert not offered(model) and "Jett" not in written_agents(model)
    assert [option.agent for option in answer.options] == ["Fade"]
    assert [entry.arguments for entry in answer.calls if entry.tool == "agent_abilities"] == [
        {"agents": ["Cypher", "Fade", "Viper", "Raze", "Breach"]}
    ]


def test_an_unreadable_game_does_not_hide_the_next_one():
    broken = drill("invented.newer", started_at="2026-02-01T00:00:00Z")

    def reader(entry):
        if entry.game.id == "invented.newer":
            raise OSError("Invented unreadable game.")
        return read_entry(entry)

    answer, _ = ask_for_options(source=library(broken, drill(), reader=reader))
    assert answer.options[1].game_id == DRILL


def test_games_on_this_map_come_first_and_only_so_many_are_read():
    reads = []

    def reader(entry):
        if entry.game.id == GAME:
            return read_entry(entry)
        reads.append(entry.game.id)
        raise OSError("Invented unreadable game.")

    bind = [drill(f"bind.{day}", map="Bind", started_at=f"2026-03-0{day}T00:00:00Z") for day in (1, 2, 3)]
    ask_for_options([], source=library(*bind, drill(), reader=reader))
    assert list(dict.fromkeys(reads)) == [DRILL, "bind.3", "bind.2"]
    assert MAX_OTHER_GAMES == 3


def test_a_slow_game_is_left_out_and_the_question_goes_on(monkeypatch):
    monkeypatch.setattr(other_agents, "OTHER_GAMES_SECONDS", 0.05)
    release = Event()

    def reader(entry):
        if entry.game.id != GAME:
            release.wait(10)
        return read_entry(entry)

    try:
        answer, model = ask_for_options([HAUNT], source=library(drill(), reader=reader))
    finally:
        release.set()
    assert answer.status == "answered" and not offered(model)


@pytest.mark.parametrize(
    "teams, started_at, map_name, name",
    [
        ([CLOUD9, LIQUID], "2026-09-05T23:30:00-02:00", "Ascent", "Cloud9 vs Team Liquid - Ascent, 6 Sept 2026"),
        ([CLOUD9, LIQUID.model_copy(update={"name": " "})], None, "Bind", "Cloud9 vs Unknown team - Bind"),
        ([CLOUD9], None, None, "Cloud9 vs Unknown team"),
    ],
)
def test_a_game_is_named_as_the_review_names_it(teams, started_at, map_name, name):
    game = sample_catalog().entries[DRILL].game
    fields = game.model_dump(exclude={"missing"}) | {"teams": teams, "started_at": started_at, "map": map_name}
    assert game_name(type(game).model_validate(fields)) == name
