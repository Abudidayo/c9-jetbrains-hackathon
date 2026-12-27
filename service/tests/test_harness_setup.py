"""How teams play against a setup (docs/research/assistant-harness.md, sections 5 to 7), on an invented library.

Round 5 of the open game is the setup: Sentinels hold B Site with Killjoy's Turret, Alarmbot and Nanoswarm and two
players. The near-matches are copies of that invented round with one thing changed."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from functools import cache
from types import SimpleNamespace

import pytest
from invented_library import OPEN, write_library
from scripted_model import ScriptedModel, call

from scouter.catalog import Catalog, catalog
from scouter.harness.answer import ONE_GAME, RAN_OUT, answer_question
from scouter.harness.checker import check_draft
from scouter.harness.draft import Claim, Draft
from scouter.harness.prompt import Asked
from scouter.harness.reach import MAX_OTHER_GAMES
from scouter.harness.runner import ToolRunner
from scouter.harness.setup_answer import read_setup, with_every_team
from scouter.harness.source import CatalogGameSource, read_entry
from scouter.models import Cast, Spike
from scouter.places import places_for_map
from scouter.store import ReplayMapView

THIEVES, PAPER_1, PAPER_2 = "ex2-thieves.1.ascent", "ex2-paper-1.1.ascent", "ex2-paper-2.1.ascent"
HAVEN, OTHERS = "ex2-haven.1.haven", "ex2-others.1.ascent"
TWIN = "twin"
ONTO_B = "How do teams get onto B against this?"
PLACES = {place.name: place for place in places_for_map("Ascent")}
SETUP = ("turret", "alarmbot", "nanoswarm")
LIKE = (
    "A round counts as like round 5 when its defense used at least 2 of Turret, Alarmbot and Nanoswarm from B Site "
    "within 10 seconds of when round 5 did, and had 1 to 3 players recorded there before the plant."
)


@pytest.fixture(scope="module")
def library(tmp_path_factory):
    return CatalogGameSource(catalog(write_library(tmp_path_factory.mktemp("library"))), cache(read_entry))


def view(number):
    return ReplayMapView(kind="replay_map", round_number=number, seconds=40, region=None, drawings=[])


def ask(library, question=ONTO_B, rows=("C1.1",), number=5, replies=None, clock=None, seconds=300, **options):
    model = ScriptedModel(replies or [call("write_answer", rows=list(rows))] * 3)
    asked = Asked(question=question, view=view(number) if number else None, **options)
    timing = {"clock": clock} if clock else {}
    return answer_question(asked, model, library, OPEN, "100-thieves", seconds=seconds, **timing), model


def same(detail, info):
    return detail, info


def twins(library, edit=same, number=5, open_edit=same):
    """The open round alone, and a copy of it as another game with one thing changed."""
    entry = library.entries[OPEN]
    twin = entry.game.model_copy(update={"id": TWIN, "started_at": datetime(2026, 9, 1, tzinfo=UTC)})

    def reader(asked):
        detail, rounds = library.read_game(OPEN)
        detail = detail.model_copy(
            update={"game": asked.game, "rounds": [record for record in detail.rounds if record.number == number]}
        )
        info = rounds[number]
        detail, info = (edit if asked.game.id == TWIN else open_edit)(detail, info)
        return detail, {number: info}

    return CatalogGameSource(Catalog({OPEN: entry, TWIN: replace(entry, game=twin)}, []), reader)


def casts(change, abilities=SETUP):
    """Change the setup's own uses, or drop them when `change` gives None."""

    def edit(detail, info):
        frames = [
            replace(frame, action=change(frame.action))
            if isinstance(frame.action, Cast) and frame.action.ability_id in abilities
            else frame
            for frame in info.frames
        ]
        return detail, replace(info, frames=frames)

    return edit


def later(seconds):
    return lambda cast: cast.model_copy(update={"at": cast.at + timedelta(seconds=seconds)})


def stood(place, names):
    """Put these players in one place whenever the records say where they were."""
    where = {"x": PLACES[place].x, "y": PLACES[place].y} if place else {"x": None, "y": None}

    def edit(detail, info):
        frames = [
            replace(
                frame,
                players=[
                    replace(
                        update,
                        edits=tuple(
                            replace(item, value=where[item.key]) if item.field == "position" else item
                            for item in update.edits
                        ),
                    )
                    if update.player_id in names
                    else update
                    for update in frame.players
                ],
            )
            for frame in info.frames
        ]
        return detail, replace(info, frames=frames)

    return edit


def sides(change):
    def edit(detail, info):
        record = detail.rounds[0]
        teams = [team.model_copy(update={"side": change(team.side)}) for team in record.teams]
        return detail.model_copy(update={"rounds": [record.model_copy(update={"teams": teams})]}), info

    return edit


def similar(source, number=5, area="B Site", team="100-thieves", side="attack", part="before_plant"):
    runner = ToolRunner(source, OPEN, "100-thieves", seconds=300)
    games = runner.prepare("find_games", map="Ascent")
    found = runner.prepare(
        "find_similar_rounds", game_set=games.name, team=team, side=side, round_number=number, area=area, part=part
    )
    return found, runner


def refs(rounds):
    return [(ref.game_id, ref.round_number) for ref in rounds]


def reasons(rounds, game_id=TWIN):
    return [ref.reason for ref in rounds.excluded_rounds if ref.game_id == game_id]


def left(answer):
    return [(item.kind, item.game_ids, item.look) for item in answer.not_looked_at]


# The whole question, with a scripted model.


def test_each_teams_way_onto_b_is_counted_on_its_own(library):
    # C1 is 100 Thieves and C2 is Paper Rex, and row 1 of each is an ability used from B Main.
    answer, model = ask(library, rows=["C1.1", "C2.1"])
    assert answer.status == "answered", model.turns[-1].messages[-1]
    texts = [claim.text for claim in answer.claims]
    assert texts[0].startswith("100 Thieves used Breach's Fault Line from B Main, facing B Site, before the plant in ")
    assert texts[0].endswith("attack rounds in this game.")
    assert all(text.split(" used ")[0] in ("100 Thieves", "Paper Rex") for text in texts)
    assert {claim.scope.opponent for claim in answer.claims if claim.text.startswith("Paper Rex")} == {
        "Sentinels",
        "100 Thieves",
    }
    for claim in answer.claims:
        team = claim.text.split(" used ")[0]
        named = {game.game_id for game in claim.scope.games}
        assert {ref.game_id for ref in claim.rounds} <= named
        assert all(team in (game.team_one, game.team_two) for game in claim.scope.games)
        assert claim.counted_over == f"{team} on attack, in rounds with a defense in B Site like round 5's"
        assert (claim.opens_in, claim.tool) == ("chat", "responses_to")
        assert (OPEN, 5) not in refs(claim.rounds)
        # A round opens from its tick. No panel shows this count, so nothing else opens.
        assert (claim.view, claim.marks) == (None, [])
        assert len(claim.ticks) == claim.out_of
        assert refs(tick for tick in claim.ticks if tick.found) == refs(claim.rounds)
    assert {ref.game_id for claim in answer.claims for ref in claim.rounds} >= {OPEN, THIEVES, PAPER_1, PAPER_2}
    assert LIKE in answer.notes
    assert [item.game.game_id for item in answer.looked_at] == [OPEN, PAPER_1, THIEVES, PAPER_2, OTHERS]
    assert all(item.round_count and item.opponent is None for item in answer.looked_at)
    assert left(answer) == [("other_maps", [HAVEN], None)]
    # The model picks rows. It has no tool to pick the rounds or count with.
    assert {tool["function"]["name"] for tool in model.turns[0].tools} == {"agent_abilities", "write_answer"}
    assert "C1.1 100 Thieves used Breach's Fault Line" in model.turns[0].messages[0]["content"]


def test_a_draft_with_one_teams_rows_gets_the_other_teams_too(library):
    answer, model = ask(library, rows=[f"C1.{i}" for i in range(1, 6)])
    assert len(model.turns) == 1 and answer.status == "answered"
    said = {
        team: {claim.text.split(" in ")[0].removeprefix(team) for claim in answer.claims if claim.text.startswith(team)}
        for team in ("100 Thieves", "Paper Rex")
    }
    assert len(said["100 Thieves"]) == len(said["Paper Rex"]) == 3
    assert " used Breach's Fault Line from B Main, facing B Site, before the plant" in set.intersection(*said.values())


SPLIT, ALL_IN = "had 2 players recorded in B Site", "had 5 players recorded in B Site"
NOBODY, SMOKE, WALL = "had no player recorded in B Site", "used Omen's Dark Cover", "used Sage's Barrier Orb"
WON, ELIMINATED, DEFUSED = "won the round", "lost the round by elimination", "lost the round with a defuse"
FOUR, ALL_FOUR = {SMOKE: 5, WALL: 4, WON: 3, DEFUSED: 2}, ["C1.1", "C1.2", "C1.3", "C1.4"]


@pytest.mark.parametrize(
    "teams, sent, shown",
    [
        # The same row, or else the most common of the same kind.
        ([{SMOKE: 5}, {WALL: 6, SMOKE: 4}], ["C1.1"], ["C1.1", "C2.2"]),
        ([{SPLIT: 5}, {WALL: 9, ALL_IN: 2, NOBODY: 7, WON: 8}], ["C1.1"], ["C1.1", "C2.3"]),
        ([{WALL: 5}, {NOBODY: 9, SMOKE: 4, WON: 8}], ["C1.1"], ["C1.1", "C2.2"]),
        ([{DEFUSED: 5}, {WALL: 9, WON: 8, "planted the spike": 7, ELIMINATED: 1}], ["C1.1"], ["C1.1", "C2.4"]),
        ([{"planted the spike": 5}, {WALL: 9, WON: 8, ELIMINATED: 7}], ["C1.1"], ["C1.1"]),
        ([{WALL: 5, SMOKE: 4}, {SMOKE: 6}], ["C1.1", "C1.2"], ["C1.1", "C1.2", "C2.1"]),
        # A team the model did pick keeps its own rows, and a row nobody has goes back to the model.
        ([{SMOKE: 5}, {SMOKE: 6, WALL: 4}], ["C1.1", "C2.2"], ["C1.1", "C2.2"]),
        ([{SMOKE: 5}, {SMOKE: 6}], ["C1.1", "C1.9", "C3.1"], ["C1.1", "C1.9", "C3.1", "C2.1"]),
        ([{SMOKE: 5}, {SMOKE: 6}], ["C1.9"], ["C1.9"]),
        # A row sent twice counts once.
        ([{SMOKE: 5, WALL: 4, WON: 3}, {WON: 1}], ["C1.1", "C1.1", "C1.2", "C1.3"], ["C1.1", "C1.2", "C1.3", "C2.1"]),
        # Three rows each for two teams and two each for more, but never without the most common number of players.
        (
            [FOUR, FOUR],
            ALL_FOUR,
            ["C1.1", "C1.2", "C1.3", "C2.1", "C2.2", "C2.3"],
        ),
        (
            [{SMOKE: 5, WALL: 4, WON: 3}, {SMOKE: 5, WALL: 4, WON: 3}, {WON: 3}],
            ["C1.1", "C1.2", "C1.3"],
            ["C1.1", "C1.2", "C2.1", "C2.2", "C3.1"],
        ),
        ([{SPLIT: 2, ALL_IN: 1, NOBODY: 9}, {WON: 1}, {WON: 1}], ["C1.1", "C1.2", "C1.3"], ["C1.1", "C1.3"]),
        # One team alone, and a team with no name or nothing the records can tell.
        ([FOUR], ALL_FOUR, ALL_FOUR),
        ([FOUR, {None: 6}], ALL_FOUR, ALL_FOUR),
        ([{SMOKE: 5}, {SMOKE: None, WALL: 6}], ["C1.1"], ["C1.1", "C2.2"]),
    ],
)
def test_every_counted_team_gets_rows_about_what_the_model_picked(teams, sent, shown):
    counts = [
        SimpleNamespace(
            name=f"C{n}",
            rows=[SimpleNamespace(names=["Team", said] if said else [], count=found) for said, found in team.items()],
        )
        for n, team in enumerate(teams, 1)
    ]
    assert with_every_team(sent, counts) == shown


def test_unknown_rows_still_go_back_and_giving_up_explains_the_counts(library):
    bad = call("write_answer", rows=["C1.1", "C9.1"])
    gave_up = call("write_answer", cannot_answer=True)
    good = call("write_answer", rows=["C1.1"])
    answer, model = ask(library, replies=[bad, gave_up, good])
    assert "C9.1: Unknown row" in model.turns[1].messages[-1]["content"]
    assert "The rows of C1 (100 Thieves) and C2 (Paper Rex)" in model.turns[2].messages[-1]["content"]
    assert answer.status == "answered"
    # It can't count here, so it is asked only once.
    answer, model = ask(library, replies=[gave_up, gave_up, good])
    assert (answer.status, len(model.turns)) == ("no_answer", 2)


def test_each_part_of_a_row_adds_up_to_the_whole(library):
    found, runner = similar(library, team="paper-rex")
    count = runner.prepare("responses_to", round_set=found.name, area="B Site")
    assert {split.opponent for split in count.by_opponent} == {"Sentinels", "100 Thieves"}
    for row in count.rows:
        same = [part for split in count.by_opponent for part in split.rows if part.names == row.names]
        assert (sum(part.count for part in same), sum(part.out_of for part in same)) == (row.count, row.out_of)
    phrases = [row.names[1] for row in count.rows]
    # How many players, and how each round ended, are counted next to the abilities.
    assert "had no player recorded in B Site before the plant" in phrases
    assert {"planted the spike", "won the round", "won the round when the spike exploded"} <= set(phrases)
    ends = [row.count for row in count.rows if row.names[1].startswith(("won the round ", "lost the round "))]
    assert sum(ends) == found.sample.round_count


def test_how_rounds_ended_comes_with_a_note_that_it_shows_no_cause(library):
    found, runner = similar(library)
    count = runner.prepare("responses_to", round_set=found.name, area="B Site")
    won = next(i for i, row in enumerate(count.rows, 1) if row.names[1] == "won the round")
    answer, _ = ask(library, rows=[f"C1.{won}"])
    assert answer.claims[0].text.startswith("100 Thieves won the round in ")
    assert "How a round ended is counted on its own. It doesn't show what decided the round." in answer.notes


# Which rounds look like the open one.


def test_a_round_that_shows_the_same_play_matches(library):
    found, _ = similar(twins(library))
    assert refs(found.rounds) == [(TWIN, 5)]
    assert (found.like, found.side, found.team_id) == (LIKE, "attacker", "100-thieves")
    # The open round is what the others are compared with, so it is no round like itself.
    assert reasons(found, OPEN) == ["the open round itself"]


def test_a_little_earlier_or_later_with_most_of_the_abilities_still_matches(library):
    for edit in (casts(later(9)), casts(lambda cast: None, ["turret"]), stood("B Site", ["solace", "wrenna"])):
        assert refs(similar(twins(library, edit))[0].rounds) == [(TWIN, 5)]


def test_what_was_set_up_in_the_buy_phase_is_there_whenever_it_was_placed(library):
    source = twins(library, casts(later(-43)), open_edit=casts(later(-22)))
    assert refs(similar(source)[0].rounds) == [(TWIN, 5)]


def test_a_game_on_another_map_is_not_compared(library):
    runner = ToolRunner(library, OPEN, "100-thieves", seconds=300)
    runner.prepare("find_games", game_id=HAVEN)
    args = {"team": "paper-rex", "side": "attack", "round_number": 5, "area": "B Site"}
    found = runner.prepare("find_similar_rounds", game_set="G1", **args)
    assert found.rounds == []
    assert [game.reason for game in found.unavailable_games] == ["the game is not known to be on the open map"]


@pytest.mark.parametrize(
    "edit",
    [
        pytest.param(casts(later(11)), id="outside the window"),
        pytest.param(casts(lambda cast: None, SETUP[:2]), id="too few of the abilities"),
        pytest.param(
            casts(
                lambda cast: cast.model_copy(
                    update={
                        "cast_position": cast.cast_position.model_copy(
                            update={"x": PLACES["A Site"].x, "y": PLACES["A Site"].y}
                        )
                    }
                )
            ),
            id="wrong area",
        ),
        pytest.param(stood("A Site", ["juno", "solace"]), id="too few players"),
        pytest.param(stood("B Site", ["juno", "solace", "wrenna", "pell"]), id="too many players"),
    ],
)
def test_a_round_that_nearly_shows_it_does_not_match(library, edit):
    found, _ = similar(twins(library, edit))
    assert (found.rounds, reasons(found)) == ([], ["not like the open round"])


def test_the_same_play_on_the_other_side_does_not_match(library):
    swap = {"attacker": "defender", "defender": "attacker"}
    for team in ("100-thieves", "sentinels"):
        found, _ = similar(twins(library, sides(swap.get)), team=team)
        assert found.rounds == []
    found, _ = similar(twins(library, sides(swap.get)))
    assert reasons(found) == ["different side"]


@pytest.mark.parametrize(
    "edit, reason",
    [
        (sides(lambda side: None), "side not recorded"),
        (lambda detail, info: (detail, replace(info, barriers_dropped_at=None)), "the barrier drop was not recorded"),
        (lambda detail, info: (detail, replace(info, frames=[])), "round timeline not recorded"),
        (lambda detail, info: (detail, replace(info, times_unusable=True)), "round times could not be used"),
        (
            casts(lambda cast: cast.model_copy(update={"cast_position": None})),
            "a use has no recorded caster position",
        ),
        (casts(lambda cast: cast.model_copy(update={"ability_id": " "})), "a use does not say which ability it was"),
        (casts(lambda cast: cast.model_copy(update={"player_id": "x"})), "a use does not say which team used it"),
        (stood(None, ["juno", "solace"]), "some moments have no recorded place"),
    ],
)
def test_a_round_that_misses_what_is_needed_is_left_out_with_the_reason(library, edit, reason):
    source = twins(library, edit)
    found, _ = similar(source)
    assert (found.rounds, reasons(found)) == ([], [reason])
    answer, model = ask(source)
    assert (answer.status, model.turns) == ("no_answer", [])
    assert f"Not compared, {reason}: 100 Thieves vs Sentinels, 1 Sep, round 5." in answer.notes


@pytest.mark.parametrize(
    "open_edit, said",
    [
        (
            casts(lambda cast: cast.model_copy(update={"cast_position": None})),
            "No ability can be placed there in round 5, so none was compared. There may be more to compare in round 5: "
            "a use has no recorded caster position.",
        ),
        (
            casts(lambda cast: cast.model_copy(update={"cast_position": None}), SETUP[:2]),
            "There may be more to compare in round 5: a use has no recorded caster position.",
        ),
        (
            stood(None, ["juno"]),
            "had 1 to 3 players recorded there before the plant. There may be more to compare in round 5: a player has "
            "no recorded place.",
        ),
    ],
)
def test_what_the_open_round_itself_misses_is_named(library, open_edit, said):
    found, _ = similar(twins(library, open_edit=open_edit))
    assert found.like.endswith(said)


def test_an_open_round_with_nothing_but_gaps_is_not_compared(library):
    def edit(detail, info):
        lost = casts(lambda cast: cast.model_copy(update={"cast_position": None}))(detail, info)
        return stood("A Site", ["juno", "solace", "wrenna", "pell", "baxley"])(*lost)

    with pytest.raises(ValueError, match="I can't compare round 5 with other rounds: a use has no recorded caster"):
        similar(twins(library, open_edit=edit))


def test_a_missing_inventory_is_not_a_missing_ability(library):
    def no_inventory(detail, info):
        detail, info = casts(lambda cast: None)(detail, info)
        return detail, replace(info, reported_inventory=set())

    # Killjoy's abilities are recorded elsewhere in the game, so nothing shows they weren't used in this round.
    source = twins(library, no_inventory)
    assert reasons(similar(source)[0]) == ["a player's ability inventory was not recorded"]


def test_a_retake_compares_what_happened_after_the_plant(library):
    found, runner = similar(library, number=6, side="defense", part="after_plant")
    assert found.like == (
        "A round counts as like round 6 when its attack used Snake Bite from B Site within 10 seconds of when round 6 "
        "did, and had 2 to 4 players recorded there after the plant."
    )
    # A round that ended without a plant is no retake, and isn't one with missing records either.
    assert {ref.reason for ref in found.excluded_rounds} == {
        "not like the open round",
        "different side",
        "the open round itself",
    }
    count = runner.prepare("responses_to", round_set=found.name, area="B Site", part="after_plant")
    assert not any("plant" in row.names[1] and "after the plant" not in row.names[1] for row in count.rows)

    def no_plant(detail, info):
        frames = [replace(f, action=None) if isinstance(f.action, Spike) else f for f in info.frames]
        return detail, replace(info, frames=frames)

    lost, _ = similar(
        twins(library, no_plant, number=6), number=6, team="sentinels", side="defense", part="after_plant"
    )
    assert reasons(lost) == ["spike plant not recorded"]


def test_a_use_before_the_plant_is_not_one_after_it(library):
    asked = {"number": 6, "team": "sentinels", "side": "defense", "part": "after_plant"}
    assert refs(similar(twins(library, number=6), **asked)[0].rounds) == [(TWIN, 6)]
    # Round 6's Snake Bite came 6 seconds after the plant, and this one came before it.
    earlier = twins(library, casts(later(-8), ["snake-bite"]), number=6)
    assert reasons(similar(earlier, **asked)[0]) == ["not like the open round"]


@pytest.mark.parametrize("winner", [None, "someone-else"])
def test_a_round_with_no_known_winner_is_neither_won_nor_lost(library, winner):
    def unknown(detail, info):
        return detail.model_copy(
            update={"rounds": [detail.rounds[0].model_copy(update={"winner_team_id": winner})]}
        ), info

    found, runner = similar(twins(library, unknown))
    count = runner.prepare("responses_to", round_set=found.name, area="B Site")
    won = next(row for row in count.rows if row.names[1] == "won the round")
    assert (won.count, won.out_of, [ref.reason for ref in won.left_out]) == (None, 0, ["winner not recorded"])
    assert not any(row.names[1].startswith("lost the round") for row in count.rows)


# What the answer says about its games.


def test_one_game_only_says_so(library):
    kept = {game_id: library.entries[game_id] for game_id in (OPEN, HAVEN)}
    answer, _ = ask(CatalogGameSource(Catalog(kept, []), library._reader))
    assert ONE_GAME in answer.notes
    assert [claim.scope.this_game for claim in answer.claims] == [True]


def test_each_team_with_one_game_says_so(library):
    kept = {game_id: library.entries[game_id] for game_id in (OPEN, PAPER_1)}
    source = CatalogGameSource(Catalog(kept, []), library._reader)
    answer, _ = ask(source, rows=["C1.1", "C2.1"])
    for team in ("100 Thieves", "Paper Rex"):
        assert f"{team} - {ONE_GAME[0].lower()}{ONE_GAME[1:]}" in answer.notes
    # Paper Rex have 10 such rounds, and theirs don't make up for the 9 of 100 Thieves.
    assert answer.notes[0] == "100 Thieves - small sample: 9 rounds in 1 game."


def test_this_game_only_names_the_games_it_left(library):
    answer, _ = ask(library, look="this_game")
    assert ONE_GAME in answer.notes
    assert [item.game.game_id for item in answer.looked_at] == [OPEN]
    assert ("same_map", [PAPER_1, THIEVES, PAPER_2, OTHERS], "same_map") in left(answer)


def test_a_removed_game_is_left_out_of_every_count(library):
    answer, _ = ask(library, leave_out=[THIEVES])
    assert THIEVES not in {item.game.game_id for item in answer.looked_at}
    assert ("removed", [THIEVES], None) in left(answer)
    assert all(ref.game_id != THIEVES for claim in answer.claims for ref in claim.rounds)


def test_only_the_newest_games_are_read_and_the_rest_are_named(library):
    entries = dict(library.entries)
    for number in range(MAX_OTHER_GAMES):
        started = datetime(2026, 1, number + 1, tzinfo=UTC)
        game = entries[THIEVES].game.model_copy(update={"id": f"old-{number}", "started_at": started})
        entries[game.id] = replace(entries[THIEVES], game=game)

    def reader(entry):
        detail, rounds = library.read_game(THIEVES if entry.game.id.startswith("old-") else entry.game.id)
        return detail.model_copy(update={"game": entry.game}), rounds

    answer, _ = ask(CatalogGameSource(Catalog(entries, []), reader))
    assert len(answer.looked_at) == MAX_OTHER_GAMES + 1
    assert ("older", ["old-3", "old-2", "old-1", "old-0"], None) in left(answer)


def test_invented_games_and_the_coachs_own_are_never_read_together(library):
    entries = dict(library.entries)
    entries[THIEVES] = replace(entries[THIEVES], game=entries[THIEVES].game.model_copy(update={"source": "local"}))
    answer, _ = ask(CatalogGameSource(Catalog(entries, []), library._reader))
    assert THIEVES not in {item.game.game_id for item in answer.looked_at}


def test_other_maps_are_named_as_places_that_cannot_be_compared(library):
    answer, _ = ask(library, "How do teams get onto B against this on other maps?")
    assert "Other maps have other places, so B Site can only be compared on Ascent." in answer.notes
    assert HAVEN not in {item.game.game_id for item in answer.looked_at}


# When there is nothing to compare.


@pytest.mark.parametrize(
    "options, message",
    [
        ({"number": None}, "No round is open, so I can't tell which setup you mean. Open the round and ask again."),
        ({"number": 99}, "Round 99 is not in this game's record."),
        (
            {"question": "How do teams take B Main against this?", "number": 1},
            "Nothing was recorded for the defense in B Main before the plant in round 1, so there is nothing to "
            "compare other rounds with.",
        ),
        (
            {"question": "How do teams retake B against this?", "number": 1},
            "I can't compare round 1 with other rounds: there was no plant in this round.",
        ),
    ],
)
def test_nothing_to_compare_says_what_is_missing(library, options, message):
    answer, model = ask(library, **options)
    assert (answer.status, answer.message, answer.claims, model.turns) == ("no_answer", message, [], [])


def test_no_round_like_it_says_so(library):
    answer, model = ask(twins(library, casts(later(40))))
    assert (answer.status, model.turns) == ("no_answer", [])
    assert answer.message == "I found no other round like round 5 in the games I looked at."
    assert LIKE in answer.notes
    assert [(item.game.game_id, item.round_count) for item in answer.looked_at] == [(OPEN, 0), (TWIN, 0)]


def test_a_game_that_cant_be_read_has_no_round_count_and_is_named(library):
    def reader(entry):
        if entry.game.id == PAPER_1:
            raise OSError("invented")
        return library.read_game(entry.game.id)

    answer, model = ask(CatalogGameSource(Catalog(dict(library.entries), []), reader))
    (unread,) = (item for item in answer.looked_at if item.problem)
    assert (answer.status, unread.game.game_id, unread.round_count) == ("answered", PAPER_1, None)
    assert [note for note in answer.notes if "Paper Rex" in note] == [
        "Paper Rex vs Sentinels, 30 Oct has no counted round: The game's round records could not be read."
    ]
    assert "None rounds" not in model.turns[0].messages[0]["content"]


def test_running_out_of_calls_or_time_shows_only_checked_rows(library):
    lookups = [call("agent_abilities", agents=["Fade"])] * 12
    answer, model = ask(library, replies=[lookups, *[call("write_answer", rows=["C9.1"])] * 3])
    assert len(model.turns) == 4
    assert (answer.status, answer.message) == ("ran_out", RAN_OUT)
    assert answer.claims and all(claim.tool == "responses_to" for claim in answer.claims)
    # Out of time before anything was counted.
    ticks = iter(range(0, 100000))
    answer, _ = ask(library, clock=lambda: next(ticks) / 1000, seconds=0.5)
    assert (answer.status, answer.claims) == ("ran_out", [])


# The checker.


def test_the_checker_turns_down_a_row_that_was_not_counted_so(library):
    found, runner = similar(library)
    runner.prepare("check_coverage", team="100-thieves", map="Ascent")
    count = runner.prepare("responses_to", round_set=found.name, area="B Site")
    row = count.rows[0]
    rounds = [{"game_id": ref.game_id, "round_number": ref.round_number} for ref in row.rounds]

    def problems(text, results=runner.results):
        draft = Draft(claims=[Claim(text=text, result=count.name, rounds=rounds)])
        verdict = check_draft(draft, results, question=ONTO_B, open_game_id=OPEN, coach_team_id="100-thieves")
        return {problem.rule for problem in verdict.problems}

    right = f"100 Thieves {row.names[1]} in {row.count} of {row.out_of} attack rounds across 2 games."
    assert problems(right) == set()
    assert problems(right.replace(f"in {row.count} of", f"in {row.count + 1} of"))
    assert problems(right.replace("100 Thieves", "Sentinels"))
    assert problems(right.replace("attack rounds", "defense rounds"))
    assert problems(right.replace("B Main", "A Main"))
    assert problems(right.replace(".", ", because it works."))
    # Only rounds picked for looking like the open one may be counted at every buy level.
    plain = [found.model_copy(update={"like": None}) if item is found else item for item in runner.results]
    assert problems(right, plain) == {14}


# Which questions ask this.


@pytest.mark.parametrize(
    "question, highlighted, area, side, part",
    [
        (ONTO_B, [], "B Site", "defender", "before_plant"),
        ("How do teams usually get onto B Site against this?", [], "B Site", "defender", "before_plant"),
        ("What do other teams do against this?", ["B Main"], "B Main", None, "before_plant"),
        ("How does everyone take this?", ["A Site"], "A Site", "defender", "before_plant"),
        ("How do teams stop this?", ["B Main"], "B Main", "attacker", "before_plant"),
        ("How do the other teams hold B Main like this?", [], "B Main", "attacker", "before_plant"),
        ("How do teams play against this push?", ["B Main"], "B Main", "attacker", "before_plant"),
        ("How do teams play against this setup on attack?", ["B Site"], "B Site", "defender", "before_plant"),
        ("How do people retake B against this?", [], "B Site", "attacker", "after_plant"),
        ("How do teams get from B Main onto B Site against this?", [], "B Site", "defender", "before_plant"),
        ("How do teams get onto a site like this?", ["B Site"], "B Site", "defender", "before_plant"),
        ("How do teams stop a push like this?", ["B Main"], "B Main", "attacker", "before_plant"),
        ("How do teams stop others who take B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams get onto B when they hold it like this?", [], "B Site", "defender", "before_plant"),
        ("When they hold B like this, how do teams take it?", [], "B Site", "defender", "before_plant"),
        ("How do teams hold B after the plant against this?", [], "B Site", "defender", "after_plant"),
        ("How do teams plant on B against this?", [], "B Site", "defender", "before_plant"),
        ("What do teams do when Sentinels hold B like this?", [], "B Site", "defender", "before_plant"),
        ("What do teams do when we hold B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams respond when we take B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams do when they attack B against this?", [], "B Site", "defender", "before_plant"),
        ("How do teams play against this fast B rush?", [], "B Site", "attacker", "before_plant"),
        ("How do teams play against this aggressive B hold?", [], "B Site", "defender", "before_plant"),
        ("How do teams deal with this five man B push?", [], "B Site", "attacker", "before_plant"),
        ("Show me how teams get onto B against this", [], "B Site", "defender", "before_plant"),
        ("How do teams take B against this, do they rush or go slow?", [], "B Site", "defender", "before_plant"),
        ("How do teams get onto B against this when they rush?", [], "B Site", "defender", "before_plant"),
        ("How do teams hold B against this, do they stack or retake?", [], "B Site", "attacker", "before_plant"),
        ("We want to take B, how do teams do it against this?", [], "B Site", None, "before_plant"),
        ("How do teams play B against this if they execute?", [], "B Site", None, "before_plant"),
        ("How do teams take B against this using a B rush?", [], "B Site", "defender", "before_plant"),
        ("How do teams retake B when they hold it like this?", [], "B Site", "attacker", "after_plant"),
        ("How do teams retake B when Sentinels hold it like this?", [], "B Site", "attacker", "after_plant"),
        ("How do teams retake B against this hold?", [], "B Site", "attacker", "after_plant"),
        ("How do teams play B against this retake?", [], "B Site", "defender", "after_plant"),
        ("What do teams do when defenders push B Main like this?", [], "B Main", "defender", "before_plant"),
        ("What do teams do when the attackers hold B like this?", [], "B Site", "attacker", "before_plant"),
        ("How are teams getting onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How do pro teams get onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How do the best teams get onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How do any other good teams get onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How do other teams play against Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("What is the best way for teams to get onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How many teams get onto B against this?", [], "B Site", "defender", "before_plant"),
        ("How do teams play against this A push?", [], "A Site", "attacker", "before_plant"),
        ("How do teams deal with this A rush?", [], "A Site", "attacker", "before_plant"),
        ("How do teams play against this A execute?", [], "A Site", "attacker", "before_plant"),
        ("How do teams play against this A Main push?", [], "A Main", "attacker", "before_plant"),
        ("How do teams stop this on B?", [], "B Site", "attacker", "before_plant"),
        ("How do teams stop this B push?", [], "B Site", "attacker", "before_plant"),
        ("How do teams stop Sentinels pushing B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams respond to Sentinels rushing B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams play B when we're on attack like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams handle a team rushing B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams hold B against this?", [], "B Site", "attacker", "before_plant"),
        ("On defense, how do teams play B against this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams play B on defense against this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams stop us when we push B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams deal with how Sentinels rush B like this?", [], "B Site", "attacker", "before_plant"),
        ("How do teams get onto A against this A hold?", [], "A Site", "defender", "before_plant"),
        ("How do teams play against this A hold?", [], "A Site", "defender", "before_plant"),
        ("How do teams play against this A stack?", [], "A Site", "defender", "before_plant"),
        ("How do teams play against this A defense?", [], "A Site", "defender", "before_plant"),
        ("How do teams deal with Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams beat Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams counter Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams handle Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams stop Sentinels holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams beat a team holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams deal with them holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams beat defenders holding B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams play B when Sentinels are on defense like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams run a B execute against a setup like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams get onto B against this - rush or slow?", [], "B Site", "defender", "before_plant"),
        ("How do teams get onto B against this, rush or slow?", [], "B Site", "defender", "before_plant"),
        ("How do teams get onto A against this?", [], "A Site", "defender", "before_plant"),
        ("How do teams deal with the way Sentinels hold B like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams play B against Sentinels' defense like this?", [], "B Site", "defender", "before_plant"),
        ("How do teams break Sentinels stacking B like this?", [], "B Site", "defender", "before_plant"),
        ("When Sentinels hold B like this, how do teams get on?", [], "B Site", "defender", "before_plant"),
        ("On attack, how do teams play B against this?", [], "B Site", "defender", "before_plant"),
    ],
)
def test_a_question_about_teams_against_a_setup(question, highlighted, area, side, part):
    found = read_setup(question, highlighted, list(PLACES))
    assert (found.area, found.setup_side, found.part) == (area, side, part)


@pytest.mark.parametrize(
    "question",
    [
        "How do Sentinels usually play against other teams?",
        "How do Sentinels usually play B against other teams like this?",
        "How do they hold B?",
        "How do we get onto B against this?",
        "How do we stop teams that take B like this?",
        "How do teams usually defend B?",
        "How do teams play B on this map?",
        "What do both teams do on B like this?",
        "How do the teams play B this game?",
        "How do teams get onto B?",
        "How do teams play against this?",
        "How many people do they have on B this round?",
        "Where is everyone on B this round?",
        "How do we get people onto B against this?",
        "Do Sentinels usually keep people on B like this?",
        "How do Sentinels hold B like this compared to other teams?",
        "How do teams get onto B this round?",
        "Does everyone on Sentinels hold B like this?",
        "How did everyone die on B like this?",
        "How do teams defend B on this eco?",
        "How do teams get onto B with this comp?",
        "How do teams defend B with this full buy?",
    ],
)
def test_other_questions_are_not_about_a_setup(question):
    assert read_setup(question, [], list(PLACES)) is None


def test_a_question_about_one_team_keeps_the_wider_look(library):
    question = "How do Sentinels usually play against other teams?"
    answer, _ = ask(
        library, question, replies=[call("ability_use", round_set="R1"), call("write_answer", rows=["C1.1"])]
    )
    assert answer.claims[0].tool == "ability_use"


def test_a_question_that_names_no_side_takes_the_other_teams_and_says_so(library):
    answer, _ = ask(library, "What do teams do against this?", highlighted=["B Site", "B Main"])
    assert "The question doesn't say which side it means, so this is Sentinels on defense in round 5." in answer.notes
    assert "Only B Site was compared. Ask about another place on its own." in answer.notes
    assert answer.claims[0].text.startswith("100 Thieves used ")
