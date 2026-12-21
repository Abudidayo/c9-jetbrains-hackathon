import json
import re
from dataclasses import replace
from threading import Event, Thread
from time import monotonic

import pytest

from scouter.abilities import ABILITY_TEXT
from scouter.agents import AGENT_NAMES
from scouter.catalog import Catalog
from scouter.harness import source
from scouter.harness.find import FindTools
from scouter.harness.reference import AgentAbilities, MapAreas
from scouter.harness.runner import MAX_TOOL_CALLS, QUESTION_SECONDS, LimitReached, ToolRunner
from scouter.library import ReplayReadFallback
from scouter.places import MAP_DATA, PLACE_RADIUS, places_for_map

GAME_ID = "practice.1.ascent"


class Clock:
    now = 100.0

    def __call__(self):
        return self.now


def test_runner_refuses_unknown_tool_and_game_set():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    with pytest.raises(ValueError, match="Unknown tool"):
        runner.run("read_game", game_id=GAME_ID)
    # A game set is named by text, so anything else is refused as a name it does not know.
    for game_set in ({"game_set": "G99"}, {"game_set": []}, {}):
        with pytest.raises(ValueError, match="Unknown game set"):
            runner.run("find_rounds", team="blue", **game_set)
    assert runner.results == ()
    assert runner.run("find_games").name == "G1"


def test_calls_that_overlap_run_one_at_a_time_and_get_their_own_names(monkeypatch):
    find_games = FindTools.find_games
    first_started, second_started = Event(), Event()

    def find_games_waiting_for_another_call(self, name, /, **filters):
        if first_started.is_set():
            second_started.set()
        else:
            first_started.set()
            # If the runner let calls overlap, the second call would start here.
            second_started.wait(0.5)
        return find_games(self, name, **filters)

    monkeypatch.setattr(FindTools, "find_games", find_games_waiting_for_another_call)
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    found = {}

    def find_on(map_name):
        found[map_name] = runner.run("find_games", map=map_name)

    first = Thread(target=find_on, args=("Ascent",))
    first.start()
    first_started.wait(5)
    second = Thread(target=find_on, args=("Bind",))
    second.start()
    first.join(5)
    second.join(5)
    assert {map_name: games.name for map_name, games in found.items()} == {"Ascent": "G1", "Bind": "G2"}
    # Each name leads to its own games: the sample game is on Ascent.
    assert runner.run("find_rounds", game_set="G1", team="blue").rounds
    assert not runner.run("find_rounds", game_set="G2", team="blue").rounds


def test_steps_the_app_takes_itself_leave_the_call_limit_but_not_the_time_limit():
    clock = Clock()
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=clock)
    for _ in range(MAX_TOOL_CALLS + 1):
        runner.prepare("map_areas", map="Ascent")
    assert runner.remaining_calls == MAX_TOOL_CALLS
    assert runner.run("find_games").name == "G1"
    assert runner.remaining_calls == MAX_TOOL_CALLS - 1
    clock.now += QUESTION_SECONDS
    with pytest.raises(LimitReached, match="time"):
        runner.prepare("map_areas", map="Ascent")


def test_call_limit_carries_completed_results():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=Clock())
    results = tuple(runner.run("map_areas", map="Ascent") for _ in range(MAX_TOOL_CALLS))
    with pytest.raises(LimitReached, match="call limit") as error:
        runner.run("find_games")
    assert error.value.results == results


def test_time_limit_carries_completed_results_at_deadline():
    clock = Clock()
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=clock)
    games = runner.run("find_games")
    clock.now += QUESTION_SECONDS
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("map_areas", map="Ascent")
    assert error.value.results == (games,)


def test_time_limit_after_a_tool_keeps_its_result():
    times = iter([100.0, 100.0, 100.0, 100.0 + QUESTION_SECONDS])
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue", clock=lambda: next(times))
    with pytest.raises(LimitReached, match="ran out of time") as error:
        runner.run("map_areas", map="Ascent")
    (areas,) = error.value.results
    assert isinstance(areas, MapAreas) and areas.names


def test_time_limit_during_a_read_keeps_only_completed_results():
    clock = Clock()
    sample = source.sample_source()

    def slow_read(entry):
        replay = sample.read_game(entry.game.id)
        clock.now += QUESTION_SECONDS
        return replay

    listing = Catalog(dict(sample.entries), [])
    runner = ToolRunner(source.CatalogGameSource(listing, slow_read), GAME_ID, "blue", clock=clock)
    areas = runner.run("map_areas", map="Ascent")
    with pytest.raises(LimitReached) as error:
        runner.run("find_games")
    assert error.value.results == runner.results == (areas,)


def test_time_limit_does_not_wait_for_a_blocked_read():
    sample = source.sample_source()
    release = Event()

    def blocked_read(entry):
        release.wait(5)
        return sample.read_game(entry.game.id)

    listing = Catalog(dict(sample.entries), [])
    runner = ToolRunner(source.CatalogGameSource(listing, blocked_read), GAME_ID, "blue", seconds=0.5)
    started = monotonic()
    try:
        with pytest.raises(LimitReached, match="ran out of time") as error:
            runner.run("find_games")
    finally:
        release.set()
    assert monotonic() - started < 3
    assert error.value.results == ()


def test_map_areas_names_and_nearest_fallback():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    places = places_for_map("Ascent")
    all_places = runner.run("map_areas", map="Ascent")
    assert isinstance(all_places, MapAreas)
    assert all_places.names == list(dict.fromkeys(place.name for place in places))
    place = next(place for place in places if place.name == "B Main")
    box = {"x_min": place.x - 1, "y_min": place.y - 1, "x_max": place.x + 1, "y_max": place.y + 1}
    assert runner.run("map_areas", map="Ascent", box=box).names == ["B Main"]
    offset = (place.x + 1, place.y, place.x + 2, place.y + 1)
    assert not any(offset[0] <= p.x <= offset[2] and offset[1] <= p.y <= offset[3] for p in places)
    assert runner.run("map_areas", map="Ascent", box=offset).names == ["B Main"]
    far = max(p.x for p in places) + PLACE_RADIUS * 2
    elsewhere = runner.run("map_areas", map="Ascent", box=(far, 0, far + 1, 1))
    assert not elsewhere.names and "No named place is near" in elsewhere.reason
    unknown = runner.run("map_areas", map="Invented map")
    assert not unknown.names and "no recorded named places" in unknown.reason


def test_agent_abilities_lists_what_each_ability_does():
    runner = ToolRunner(source.sample_source(), GAME_ID, "blue")
    kay_o_id = next(agent_id for agent_id, name in AGENT_NAMES.items() if name == "KAY/O")
    result = runner.run("agent_abilities", agents=["kayo", "Killjoy", kay_o_id, "Invented agent"])
    assert isinstance(result, AgentAbilities) and result == runner.results[-1]
    kay_o, killjoy, invented = result.agents
    assert [(kit.agent, kit.reason) for kit in (kay_o, killjoy)] == [("KAY/O", None), ("Killjoy", None)]
    # The names are the Utility panel's.
    assert [(ability.name, ability.kind) for ability in killjoy.abilities] == [
        ("Nanoswarm", "ability"),
        ("Alarmbot", "ability"),
        ("Turret", "ability"),
        ("Lockdown", "ultimate"),
    ]
    zero_point = next(ability for ability in kay_o.abilities if ability.name == "ZERO/point")
    assert "suppressing enemies within range" in zero_point.description
    assert (invented.agent, invented.abilities) == ("Invented agent", []) and invented.reason
    with pytest.raises(ValueError):
        runner.run("agent_abilities", agents=[])


def test_ability_text_covers_the_same_abilities_as_the_catalog():
    """The two files come from one script. Each ability has its text, without the tags the public list writes in it."""
    catalog, texts = (json.loads(path.read_text(encoding="utf-8"))["agents"] for path in (MAP_DATA, ABILITY_TEXT))

    def abilities(agents):
        return [
            (agent["id"], agent["name"], ability["slot"], ability["name"])
            for agent in agents
            for ability in agent["abilities"]
        ]

    assert abilities(texts) == abilities(catalog)
    for agent in texts:
        for ability in agent["abilities"]:
            assert ability["description"] and not re.search(r"[<>\r\n]", ability["description"]), ability["name"]


def test_source_respects_catalog_and_reuses_validated_fallback(monkeypatch):
    sample = source.sample_source()
    with pytest.raises(KeyError):
        sample.read_game("not-in-the-library")

    entry = sample.entries[GAME_ID]
    detail, rounds = sample.read_game(GAME_ID)
    added_entry = replace(entry, game=entry.game.model_copy(update={"added": True}))

    def fallback(version):
        assert version.entry is added_entry
        raise ReplayReadFallback(detail, rounds)

    monkeypatch.setattr(source, "read_version", fallback)
    assert source.read_entry(added_entry) == (detail, rounds)
