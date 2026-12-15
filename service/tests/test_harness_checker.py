from datetime import date

import pytest
from pydantic import BaseModel, Field

from scouter.agents import AGENT_NAMES
from scouter.harness.checker import NOT_IN_DATA, check_draft, data_gap
from scouter.harness.draft import Claim, Draft, NotInData, Option
from scouter.harness.find import DOES_NOT_HAVE
from scouter.harness.results import (
    Coverage,
    CoverageRow,
    ExcludedRound,
    GameLabel,
    GameRow,
    GameSet,
    PlayerAgent,
    RoundMention,
    RoundSet,
    Sample,
)
from scouter.harness.runner import ToolRunner
from scouter.harness.source import sample_source
from scouter.models import RoundRef
from scouter.places import _maps

OPEN = "practice.1.ascent"
QUESTION = "What did they do on B?"
R1 = RoundMention(game_id=OPEN, round_number=1)
R2 = RoundMention(game_id=OPEN, round_number=2)


class CountRow(BaseModel):
    """Invented evidence in the shape a Count tool can return."""

    label: str = "Recorded on B"
    count: int | None
    out_of: int
    rounds: list[RoundMention] = Field(default_factory=list)
    sample: Sample | None = None
    share: float | None = None


class CountResult(BaseModel):
    name: str = "C1"
    round_set: str = "R1"
    rows: list[CountRow]
    sample: Sample
    detail: dict = Field(default_factory=dict)


@pytest.fixture
def runner():
    runner = ToolRunner(sample_source(), OPEN, "blue")
    runner.run("check_coverage", team="blue")
    games = runner.run("find_games")
    runner.run("find_rounds", game_set=games.name, team="blue")
    runner.run("map_areas", map="Ascent")
    return runner


def judge(draft, results, question=QUESTION):
    return check_draft(draft, results, question=question, open_game_id=OPEN, coach_team_id="blue")


def claim(text, result="V1", rounds=(R1,)):
    return Claim(text=text, result=result, rounds=list(rounds))


def check_claim(text, results, result="V1", rounds=(R1,)):
    return judge(Draft(claims=[claim(text, result, rounds)]), results)


def check_option(text, results, agent="Jett", ability="Cloudburst", game_id=None):
    return judge(Draft(options=[Option(agent=agent, ability=ability, text=text, game_id=game_id)]), results)


def rules(verdict):
    assert verdict.passed == (not verdict.problems)
    assert verdict.model_dump()["passed"] == verdict.passed
    return {problem.rule for problem in verdict.problems}


def sample(*games):
    """Each tuple gives an invented game ID and how many rounds it had."""
    return Sample(
        game_ids=[game_id for game_id, _ in games],
        rounds=[RoundRef(game_id=game_id, round_number=i) for game_id, n in games for i in range(1, n + 1)],
    )


def count_row(over, count, *, rounds=(), share=None):
    return CountRow(sample=over, count=count, out_of=over.round_count, rounds=list(rounds), share=share)


def count_results(runner, over, *rows, side="defender", buy_level="eco", pistol=None, detail=None):
    round_set = RoundSet(
        name="R1",
        game_set="G1",
        definition="Team A on defense in invented games",
        rounds=over.rounds,
        excluded_rounds=[],
        unavailable_games=[],
        sample=over,
        side=side,
        buy_level=buy_level,
        pistol=pistol,
    )
    count = CountResult(rows=list(rows), sample=over, detail=detail or {})
    return (*runner.results[:2], round_set, count)


def add_game(runner, game_id, *, opponent="Team B", players=(), played=date(2026, 10, 30)) -> GameSet:
    games = runner.results[1]
    row = GameRow(
        label=GameLabel(
            game_id=game_id, team_one="Team A", team_two=opponent, map="Ascent", date=played, source="invented"
        ),
        players=list(players),
        rounds=[],
    )
    return games.model_copy(update={"games": [*games.games, row]})


@pytest.mark.parametrize(
    "text",
    [
        "Kite cast 91 times.",
        "Kite cast nine times.",
        "Kite got a 3K.",
        "Kite cast at 0:34.",
        "Kite cast thirty seconds into the round.",
        "Kite cast on 30th October.",
        "Kite cast on Jan 1, 2027.",
        "Kite cast in round 7.",
        "Kite cast in rounds 1, 2 and 7.",
        "Kite cast in R7.",
        "Kite cast in the 7th round.",
        "Kite cast in 1 of 1 rounds.",
        "Kite cast in 1 of 2 rounds, across 2 games, only a few rounds.",
        "At least 7 players were on B.",
        "Kite had 1.5 charges.",
        "Kite cast a dozen times.",
        "Kite got the third kill.",
        "Kite got a triple kill on B.",
        "Kite got an ace.",
        "Kite cast in the seventh round.",
        "Kite dealt 2026 damage.",
        "Kite cast " + "9" * 5000 + " times.",
    ],
)
def test_numbers_must_come_from_the_cited_result(runner, text):
    assert rules(check_claim(text, runner.results, result="R1")) == {1}


@pytest.mark.parametrize(
    "text",
    [
        "R1 and Round 2 were played.",
        "Rounds 1, 2 were played.",
        "Rounds 1 to 2 were played.",
        "From round 1 to round 2 they played.",
        "Rounds 1-2 were played.",
        "The 2nd round ended.",
        "The second round ended.",
    ],
)
def test_round_numbers_in_text_can_come_from_the_result(runner, text):
    assert check_claim(text, runner.results, result="R1").passed


@pytest.mark.parametrize(
    "text",
    [
        "Kite cast on 1 Jan.",
        "Kite cast on 1st January.",
        "Kite cast on 1 Jan 2026.",
        "Kite cast on Jan 1, 2026.",
        "Kite cast on 2026-01-01.",
        "Kite cast in 2026.",
        "Kite cast in their 2026 games.",
        "Kite cast in one out of those two rounds, only a few rounds.",
        "Kite held a one-way and no one crossed.",
        "Kite set up a one way.",
        "Kite cast in 1 game.",
        "Kite cast from B Main in the first half.",
        "At first, Kite cast from B Main.",
        "Kite waited a second before the cast.",
    ],
)
def test_supported_numbers_and_number_word_exceptions(runner, text):
    assert check_claim(text, runner.results).passed


def test_supported_unsampled_count_is_a_rule_three_problem(runner):
    verdict = check_claim("Kite cast twice.", runner.results)
    assert rules(verdict) == {3}
    assert "twice" in verdict.problems[0].reason


def test_a_label_from_an_unrelated_game_cannot_back_a_date(runner):
    extra_games = add_game(runner, "other")
    assert rules(check_claim("Kite cast on Oct 30.", (*runner.results, extra_games))) == {1}


@pytest.mark.parametrize(
    "rounds", [(), (RoundMention(game_id=OPEN, round_number=7),), (R1.model_copy(update={"game_id": "other"}),)]
)
def test_claims_need_round_chips_from_the_result(runner, rounds):
    assert rules(check_claim("Kite cast from B Main.", runner.results, rounds=rounds)) == {2}


@pytest.mark.parametrize(
    ("text", "rule"),
    [
        ("In this game 2 of 2 eco rounds.", 3),
        ("Typically, in this game 2 of 2 eco rounds, only a few rounds.", 3),
        ("Always, in this game 2 of 2 eco rounds, only a few rounds.", 3),
        ("In this game 2 of 2 eco rounds, only a few rounds.", None),
    ],
)
def test_few_rounds_are_called_few_and_cannot_describe_a_habit(runner, text, rule):
    assert rules(check_claim(text, runner.results)) == ({rule} if rule else set())


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("They held B in every round.", False),
        ("They always held B.", False),
        ("They held B on most rounds.", False),
        ("They held B every time, in 11 of 12 rounds.", False),
        ("They held B every time, in 12 of 12 rounds.", True),
        ("They held B in most rounds, 7 of 12.", True),
        ("They held B in most rounds, 6 of 12.", False),
        ("They held B in the majority of rounds, 7 of 12.", True),
        ("They held B in the majority of rounds, 6 of 12.", False),
        ("They held B in half the rounds, 6 of 12.", True),
        ("They often held B, 6 of 12.", True),
        ("They rarely held B, 3 of 12.", True),
        ("They seldom held B, 0 of 12.", False),
        ("They never held B, 0 of 12.", True),
        ("They held B in more than half the rounds, 7 of 12.", True),
        ("They held B in more than half the rounds, 6 of 12.", False),
        ("They held B in at least half the rounds, 7 of 12.", True),
        ("They held B in fewer than half the rounds, 3 of 12.", True),
        ("They held B in fewer than half the rounds, 6 of 12.", False),
        ("They held B in at most half the rounds, 6 of 12.", True),
        ("They held B in at most half the rounds, 7 of 12.", False),
        ("They held B in 11 of 12 rounds and held A every time, 12 of 12.", True),
        ("They held B every time, 11 of 12 rounds, and A in 12 of 12.", False),
        ("They normally held B.", False),
        ("They normally held B, 7 of 12.", True),
        ("They normally held B, 6 of 12.", False),
        ("They frequently held B, 6 of 12.", True),
        ("They sometimes held B, 3 of 12.", True),
        ("They sometimes held B, 12 of 12.", False),
        ("This is how often they held B: 7 of 12 rounds.", True),
        ("They held B on a half buy in 7 of 12 rounds.", True),
        ("They were on half-buy rounds in the first half, 7 of 12 rounds.", True),
        ("They held B in each half.", False),
        ("They did not hold B at all, 0 of 12 rounds.", True),
    ],
)
def test_count_words_need_the_nearest_backing_pair(runner, text, passes):
    over = sample((OPEN, 12))
    rows = (count_row(over, count) for count in (0, 3, 6, 7, 11, 12))
    results = count_results(runner, over, *rows, buy_level="half buy")
    assert rules(check_claim(text, results, result="C1")) == (set() if passes else {1})


@pytest.mark.parametrize(
    "text",
    [
        "They lost because Kite crossed.",
        "Kite crossed, so they won.",
        "Kite crossed, so they quickly took B.",
        "Kite's cast led to the win.",
        "Kite crossed, so they’ll win.",
        "They lose B because the Turret faces B Main.",
        "Their B setup won them the round.",
        "Their B stack cost them the site.",
        "The Turret helped them hold B.",
        "That's how they won B.",
        "The reason they won was the Turret.",
        "Their B stack paid off.",
        "The B split made the difference.",
        "Their B setup secured the round.",
        "The B stack got them the win.",
        "Their B stack sealed that game.",
        "The Turret was enough to hold B.",
        "Their B stack paved the way for the retake.",
        "The early B stack set them up to retake.",
        "Their B stack gave them an edge.",
        "Kite's cast was behind the round win.",
        "Their B stack is why they won the round.",
        "Stacking B won the round.",
        "Kite's crossing won the round.",
        "By stacking B, they won the round.",
        "The Turret helped win the round.",
    ],
)
def test_claims_reject_cause_and_promises(runner, text):
    verdict = check_claim(text, runner.results)
    assert rules(verdict) == {5}
    assert verdict.problems[0].part == "claim 1"
    assert "words of cause or promise" in verdict.problems[0].reason


@pytest.mark.parametrize(
    "text",
    [
        "Cloudburst counters this setup.",
        "Cloudburst will work.",
        "Fault Line wins the fight for the corner.",
        "Haunt beats this setup.",
        "Cloudburst blocks 2 angles.",
        "Cloudburst blocks two angles.",
        "Cloudburst blocks most angles.",
        "Cloudburst hides the approach at 0:34.",
        "Cloudburst hides the approach on 1 Jan.",
        "Cloudburst hides 34 percent of the approach.",
        "Cloudburst blocks the second angle from B Main.",
        "Cloudburst covers several angles.",
        "Cloudburst lingers for a second after it opens.",
        "Cloudburst gives you a second to cross B Main.",
    ],
)
def test_options_reject_promises_and_numbers(runner, text):
    verdict = check_option(text, runner.results)
    assert rules(verdict) == {5}
    assert verdict.problems[0].part == "option 1"


@pytest.mark.parametrize(
    ("game_id", "player_id", "team_id", "passes"),
    [
        (None, "kite", "blue", False),
        ("other", "kite", "blue", True),
        ("other", "kite", "old-team", True),
        ("other", None, "blue", True),
        ("other", None, "red", False),
        ("other", "fern", "red", False),
        ("unlisted", "kite", "blue", False),
    ],
)
def test_other_agents_need_a_game_where_one_of_the_coachs_players_played_them(
    runner, game_id, player_id, team_id, passes
):
    # The invented name is deliberately reused. A former teammate is identified by player ID, never by name.
    player = PlayerAgent(player_name="Kite", player_id=player_id, team_id=team_id, agent="Sage")
    games = add_game(runner, "other", players=[player])
    verdict = check_option("Barrier Orb blocks the entrance.", (*runner.results, games), "Sage", "Barrier Orb", game_id)
    assert rules(verdict) == (set() if passes else {5})


def test_options_need_players_from_find_games(runner):
    verdict = check_option("Cloudburst hides the entrance.", runner.results[:1])
    assert rules(verdict) == {5}
    assert "run find_games" in verdict.problems[0].reason.lower()


def test_ability_names_and_agent_spellings_are_recognised(runner):
    kay_o_id = next(agent_id for agent_id, name in AGENT_NAMES.items() if name == "KAY/O")
    player = PlayerAgent(player_name="Kite", player_id="kite", team_id="blue", agent=kay_o_id)
    games = add_game(runner, "other", players=[player])
    results = (*runner.results, games)
    assert check_option("ZERO/point reveals defenders.", results, "kayo", "ZERO/point", "other").passed


def test_teams_and_players_in_labels_are_treated_as_names(runner):
    game_set = runner.results[1]
    row = game_set.games[0]
    row = row.model_copy(
        update={
            "label": row.label.model_copy(update={"team_one": "100 Thieves"}),
            "players": [row.players[0].model_copy(update={"player_name": "Will"})],
        }
    )
    results = (game_set.model_copy(update={"games": [row]}), runner.results[0])
    assert check_claim("Will from 100 Thieves cast from B Site.", results, result="G1").passed
    # The model writes names as the results do, so "will" is still a promise.
    assert rules(check_claim("Kite will cast from B Site.", results, result="G1")) == {5}


@pytest.mark.parametrize(
    ("question", "entry"),
    [
        ("How did they walk onto B?", "Continuous movement"),
        ("Where did their Sova arrows land on B?", "Where an ability landed"),
        ("Who couldn’t see the player on B?", "Who could see whom, sound, or comms"),
        ("Was Kite visible from B Main?", "Who could see whom, sound, or comms"),
        ("Who spotted Kite on B?", "Who could see whom, sound, or comms"),
        ("Where did Sova's dart hit the wall?", "Where an ability landed"),
        ("Did the Shock Dart bounce off the ground?", "Where an ability landed"),
        ("Where did Sova's Recon Bolt end up?", "Where an ability landed"),
        ("Where did their smokes end up on B?", "Where an ability landed"),
        ("Where did Fade's Haunt end up?", "Where an ability landed"),
        ("What are Sova's lineups on B?", "Where an ability landed"),
        ("Show me their smoke lineups to B.", "Where an ability landed"),
        ("Which tournament was this?", "Tournament names, map picks and bans"),
        ("Where does Killjoy use her Turret in tournament matches?", "Tournament names, map picks and bans"),
        ("What was the map veto?", "Tournament names, map picks and bans"),
        ("Which maps were vetoed?", "Tournament names, map picks and bans"),
        ("Who was vetoing maps?", "Tournament names, map picks and bans"),
        ("Which map did they pick?", "Tournament names, map picks and bans"),
        ("Which map did they veto?", "Tournament names, map picks and bans"),
        ("What maps do they usually ban?", "Tournament names, map picks and bans"),
        ("How do their picks and bans look?", "Tournament names, map picks and bans"),
        ("Where's the VOD?", "Video"),
    ],
)
def test_data_gap_finds_each_entry(question, entry):
    assert entry in DOES_NOT_HAVE
    assert data_gap(question) == entry


def test_agent_and_place_names_do_not_trigger_data_gap():
    names = {*AGENT_NAMES.values(), *(place.name for places in _maps().values() for place in places)}
    for name in names:
        assert data_gap(name) is None, name


@pytest.mark.parametrize(
    "question",
    [
        "Where did Killjoy stand when she used the Turret on B?",
        "When did Sage use Slow Orb?",
        "When did Waylay use Convergent Paths?",
        "When did Veto use Interceptor?",
        "What did the Veto player do on B?",
        "Where did our Veto stand?",
        "Who won the fights on B Main?",
        "Who landed the first kill on B?",
        "Did Kite land a headshot on B?",
        "Did Kite hit his shots on B?",
        "Where did Kite end up after the plant?",
        "Where does their Turret cover?",
        "What did the Turret stop on B?",
        "Where did Killjoy use her Turret in this tournament match?",
        "Which agents were in our lineup in this game?",
        "What was their agent lineup?",
        "How do we get onto B against this?",
        "Which map did they play?",
        "Which agent did they pick?",
        "What map did Kite pick Jett on?",
    ],
)
def test_questions_about_recorded_facts_do_not_trigger_data_gap(question):
    assert data_gap(question) is None


@pytest.mark.parametrize("question", ["Where did their Sova arrows land on B?", "What was the map veto?"])
def test_questions_about_missing_data_need_a_gap_reply(runner, question):
    verdict = judge(Draft(claims=[claim("Kite cast from B Site.")]), runner.results, question)
    assert rules(verdict) == {4}
    assert verdict.problems[0].part == "draft"
    reply = NotInData(item=f" {data_gap(question).lower()} ", instead="Where did Sova stand when he used his ability?")
    assert judge(Draft(not_in_data=reply), runner.results, question).passed
    assert NOT_IN_DATA == "This isn't in the data."


@pytest.mark.parametrize(
    ("item", "instead"),
    [
        ("Weather", "Where did Sova stand when he cast?"),
        ("Where an ability landed", "Where did Sova stand when he cast"),
        ("Where an ability landed", "Where did Sova stand in round two?"),
        ("Where an ability landed", "Where did their abilities land?"),
    ],
)
def test_gap_reply_has_a_listed_item_and_an_answerable_unnumbered_question(item, instead):
    verdict = judge(Draft(not_in_data=NotInData(item=item, instead=instead)), ())
    assert rules(verdict) == {4}


@pytest.mark.parametrize(
    "text", ["Sova's arrow landed on B.", "Sova's Recon Bolt ended up on B Site.", "Fade's Haunt ended up on B Site."]
)
def test_claims_cannot_say_where_an_ability_landed(runner, text):
    assert rules(check_claim(text, runner.results)) == {4}


def test_spec_examples_for_turret_and_haunt(runner):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 5))
    text = "Killjoy used the Turret from B Site, facing B Main, in 5 of 12 defense rounds."
    assert check_claim(text, results, "C1").passed

    fade = PlayerAgent(player_id="kite", player_name="Kite", team_id="blue", agent="Fade")
    games = add_game(runner, OPEN, players=[fade])
    text = "Haunt over the B Main wall shows who is on site before anyone walks in."
    assert check_option(text, (*results, games), "Fade", "Haunt").passed


def other_games(runner):
    chips = [R1, *(RoundMention(game_id=game_id, round_number=1) for game_id in ("b", "c", "d"))]
    games = runner.results[1]
    for i, ref in enumerate(chips[1:], 1):
        extra = add_game(runner, ref.game_id, opponent=f"Team {ref.game_id.upper()}", played=date(2026, 10, i))
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    return chips, games


def test_split_spec_example_names_the_games_and_uses_the_overall_game_count(runner):
    chips, games = other_games(runner)
    against_b, against_c = sample((OPEN, 2), ("b", 2)), sample(("c", 3), ("d", 2))
    over = Sample(rounds=[*against_b.rounds, *against_c.rounds], game_ids=[])
    results = (*count_results(runner, over, count_row(against_b, 3), count_row(against_c, 1)), games)
    text = (
        "On defense eco rounds, Team A stacked B in 3 of 4 rounds against Team B "
        "and 1 of 5 against Team C, across 4 games."
    )
    draft = Draft(claims=[claim(text, "C1", chips), claim(text, "C1", chips)])
    verdict = judge(draft, results)
    assert verdict.passed, verdict.problems
    assert verdict.notes == ["Small sample: 4 rounds in 2 games.", "Small sample: 5 rounds in 2 games."]
    assert rules(check_claim("Team A always stacks B on eco.", results, "C1", chips)) == {1}


@pytest.mark.parametrize(
    ("side", "buy_level", "pistol", "include_other", "has_game_count", "rule"),
    [
        ("defender", "eco", None, True, True, None),
        ("defender", "eco", None, False, True, 15),
        (None, "eco", None, True, True, 14),
        ("defender", None, False, True, True, 14),
        ("defender", None, True, True, True, None),
        ("defender", "eco", None, True, False, 3),
    ],
)
def test_other_game_claims_need_chips_one_side_one_buy_level_and_a_game_count(
    runner, side, buy_level, pistol, include_other, has_game_count, rule
):
    other = RoundMention(game_id="other", round_number=1)
    over = sample((OPEN, 2), ("other", 2))
    results = (
        *count_results(runner, over, count_row(over, 3), side=side, buy_level=buy_level, pistol=pistol),
        add_game(runner, "other"),
    )
    text = "Team A held B in 3 of 4 rounds"
    if has_game_count:
        text += " across two Ascent games"
    verdict = check_claim(text + ".", results, "C1", [R1, other] if include_other else [R1])
    assert rules(verdict) == ({rule} if rule else set())
    if rule == 15:
        assert "Team A vs Team B, Ascent, 2026-10-30" in verdict.problems[0].reason


def test_rule_fourteen_also_applies_to_round_sets_cited_directly(runner):
    other = RoundMention(game_id="other", round_number=1)
    over = sample((OPEN, 2), ("other", 2))
    results = count_results(runner, over, side=None)
    assert rules(check_claim("They played 4 rounds.", results, "R1", [R1, other])) == {14}


def test_nine_rounds_in_four_games_are_called_a_small_sample(runner):
    chips, games = other_games(runner)
    over = sample((OPEN, 3), ("b", 2), ("c", 2), ("d", 2))
    results = (*count_results(runner, over, count_row(over, 7)), games)
    verdict = check_claim("They held B in 7 of 9 rounds across four games.", results, "C1", chips)
    assert verdict.passed, verdict.problems
    assert verdict.notes == ["Small sample: 9 rounds in 4 games."]


def test_uses_first_candidate_that_passes_its_row_checks(runner):
    two_games = sample((OPEN, 2), ("other", 2))
    one_game = sample((OPEN, 4))
    results = count_results(runner, two_games, count_row(two_games, 3), count_row(one_game, 3))
    verdict = check_claim("They held B in 3 of 4 rounds.", results, "C1")
    assert verdict.passed, verdict.problems
    assert verdict.notes == ["Small sample: 4 rounds."]


def test_coverage_row_games_exclude_left_out_rounds_and_their_games(runner):
    open_rounds = sample((OPEN, 2))
    over = sample((OPEN, 2), ("other", 1))
    coverage = runner.results[0]
    row = CoverageRow(
        count=2,
        out_of=2,
        rounds=open_rounds.rounds,
        left_out=[
            ExcludedRound(game_id="other", round_number=1, reason="Not recorded"),
        ],
    )
    assert isinstance(coverage, Coverage)
    coverage = coverage.model_copy(update={"sample": over, "kills": row})
    verdict = check_claim("Kills were recorded in 2 of 2 rounds, only a few rounds.", (coverage,))
    assert verdict.passed, verdict.problems
    assert check_claim(
        "The result lists Round 1 as excluded.", (coverage,), rounds=[RoundMention(game_id="other", round_number=1), R1]
    ).passed


def test_generic_rows_without_sample_use_the_result_sample_and_missing_counts_do_not_back_pairs(runner):
    over = sample((OPEN, 4))
    rows = [CountRow(count=2, out_of=4), CountRow(count=None, out_of=4)]
    results = count_results(runner, over, *rows)
    assert check_claim("They held B in 2 of 4 rounds.", results, "C1").passed
    assert rules(check_claim("They held B in 0 of 4 rounds.", results, "C1")) == {1}


@pytest.mark.parametrize(
    ("text", "chip", "expected"),
    [
        ("Kite cast at 0:34.", 34, set()),
        ("Kite cast at 35 secs.", 35, set()),
        ("Kite cast at 12 s.", None, set()),
        ("Kite cast at twelve seconds.", 34, set()),
        ("Kite cast at 37 s.", 34, {1}),
        ("Kite cast at 0:34.", 12, {2}),
        ("Kite cast at 0:34.", 34.6, set()),
        ("Kite cast at 34.6 seconds.", 35, set()),
        ("Kite cast at 34.60 seconds.", 34.6, set()),
        ("Kite cast at 35.4 seconds.", None, {1}),
        ("Kite cast at 34 seconds.", None, {1}),
        ("Kite cast at 0:34.", 35.4, {2}),
        ("Kite held the ones on B in 2 of 4 rounds.", None, set()),
        ("Kite cast at 0:34.", None, set()),
        ("Kite cast in the first 12 seconds.", None, set()),
    ],
)
def test_times_in_nested_results_and_chips_use_floor_or_round(runner, text, chip, expected):
    over = sample((OPEN, 4))
    timed = R1.model_copy(update={"seconds": 34.6})
    row = count_row(over, 2, rounds=[timed])
    results = count_results(runner, over, row, detail={"casts": [{"cast_seconds": [12.2], "duration": 37}]})
    assert rules(check_claim(text, results, "C1", [R1.model_copy(update={"seconds": chip})])) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("They held B in 34% of 12 rounds.", set()),
        ("They held B in 34.1% of 12 rounds.", set()),
        ("They held B in 34 percent of 12 rounds.", set()),
        ("They held B in 25 per cent of 12 rounds.", set()),
        ("They held B in 34%.", {3}),
        ("They held B in 37% of 12 rounds.", {1}),
        ("They held B in 34.6% of 12 rounds.", {1}),
        ("They held B in 34% of 7 rounds.", {1}),
        ("They held B in 34% of 19 rounds.", {1}),
        # A number the result gives for something else is not a percentage: 5 of 12 doesn't back 5% or 500%.
        ("They held B in 5% of 12 rounds.", {1}),
        ("They held B in 500% of 12 rounds.", {1}),
        ("At least 5 players were on B in 5 of 12 rounds.", set()),
        ("5+ players were on B in 5 of 12 rounds.", set()),
        ("At least 5 players were on B.", {3}),
        # Round 3 is in the result, but no count used 3 as its threshold.
        ("At least 3 players were on B in 5 of 12 rounds.", {1}),
    ],
)
def test_percentages_and_thresholds_come_from_their_own_fields(runner, text, expected):
    over = sample((OPEN, 12))
    detail = {"nested": [{"held_share": 0.341, "rows": [{"won_percent": 25}]}], "min_players": 5}
    results = count_results(runner, over, count_row(over, 5), detail=detail)
    assert rules(check_claim(text, results, "C1")) == expected


def test_booleans_are_not_numeric_evidence(runner):
    chips = [R2, RoundMention(game_id="other", round_number=2)]
    over = Sample(rounds=[RoundRef(game_id=chip.game_id, round_number=2) for chip in chips], game_ids=[])
    results = count_results(runner, over, detail={"nested": [{"min_players": True, "flag_share": True}]})
    assert rules(check_claim("At least one player was recorded.", results, "C1", chips)) == {1}
    assert rules(
        check_claim("They held B in 100% of 2 rounds across 2 games, only a few rounds.", results, "C1", chips)
    ) == {1}


def test_percentage_without_a_pair_still_needs_the_sample_game_count(runner):
    over = sample((OPEN, 3), ("other", 3))
    chips = [R1, RoundMention(game_id="other", round_number=1)]
    results = count_results(runner, over, detail={"share": 0.5})
    assert rules(check_claim("They held B in 50% of 6 rounds.", results, "C1", chips)) == {3}
    assert check_claim("They held B in 50% of 6 rounds across 2 games.", results, "C1", chips).passed


def test_unknown_results_skip_other_claim_checks_and_empty_drafts_are_refused(runner):
    verdict = judge(Draft(claims=[claim("They won because of 99 kills.", "C9", [])]), runner.results)
    assert [(p.part, p.rule) for p in verdict.problems] == [("claim 1", 12)]
    assert rules(judge(Draft(), runner.results)) == {12}


def test_draft_collects_independent_problems_and_requires_coverage_for_claims(runner):
    draft = Draft(
        claims=[claim("Kite landed on B because of 99 kills.", "R1", [])],
        options=[Option(agent="Sage", ability="Barrier Orb", text="It counters two angles.")],
        not_in_data=NotInData(item="Video", instead="Where did Kite stand?"),
    )
    verdict = judge(draft, runner.results[1:])
    assert [(p.part, p.rule) for p in verdict.problems] == [
        ("claim 1", 4),
        ("claim 1", 5),
        ("claim 1", 2),
        ("claim 1", 1),
        ("option 1", 5),
        ("option 1", 5),
        ("option 1", 5),
        ("draft", 4),
        ("draft", 4),
        ("draft", 4),
    ]
    assert "check_coverage" in verdict.problems[-1].reason


def test_find_rounds_records_the_filters_for_later_results(runner):
    default = runner.results[2]
    assert (default.side, default.buy_level, default.pistol) == (None, None, None)
    defense = runner.run("find_rounds", game_set="G1", team="blue", side="defense", buy_level="eco", pistol=False)
    assert (defense.side, defense.buy_level, defense.pistol) == ("defender", "eco", False)
    pistol = runner.run("find_rounds", game_set="G1", team="blue", side="attack", pistol=True)
    assert (pistol.side, pistol.buy_level, pistol.pistol) == ("attacker", None, True)


@pytest.mark.parametrize(
    ("result", "text", "expected"),
    [
        ("R1", "They played 2 rounds in 1 game.", set()),
        ("R1", "They played 1 round.", {3}),
        ("C1", "They held B in 12 rounds.", {3}),
        ("C1", "They held B in 5 of 12 rounds, and A in 12 rounds.", {3}),
        ("C1", "They held B in 5 of 12 rounds.", set()),
    ],
)
def test_a_sample_size_alone_is_only_the_whole_sample_of_a_result_without_counts(runner, result, text, expected):
    # The sample round set has 2 rounds in 1 game and no counts of its own. Next to counts, "12 rounds" could be read
    # as one, so a count result says "5 of 12 rounds".
    over = sample((OPEN, 12))
    results = runner.results if result == "R1" else count_results(runner, over, count_row(over, 5))
    assert rules(check_claim(text, results, result)) == expected


def test_a_count_word_reason_says_what_the_word_needs(runner):
    over = sample((OPEN, 12))
    verdict = check_claim("They mostly held B, 5 of 12 rounds.", count_results(runner, over, count_row(over, 5)), "C1")
    assert rules(verdict) == {1}
    assert "more than half, such as 7 of 12" in verdict.problems[0].reason


def test_a_gap_reply_may_end_with_spaces_after_its_question_mark(runner):
    reply = NotInData(item="Video", instead="Where did Kite stand in this round?  ")
    assert judge(Draft(not_in_data=reply), runner.results, "Where's the VOD?").passed


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Rounds 1 and 4 were played.", True),
        ("Rounds 1 to 4 were played.", False),
        ("Rounds 1-4 were played.", False),
        ("Rounds 1\u20134 were played.", False),
        ("Rounds 1 through 4 were played.", False),
        ("Rounds 4 to 1 were played.", False),
        ("From round 1 to round 4 they played.", False),
        ("Rounds 1 to " + "9" * 30 + " were played.", False),
    ],
)
def test_a_range_of_rounds_names_every_round_in_it(runner, text, passes):
    ends = Sample(game_ids=[OPEN], rounds=[RoundRef(game_id=OPEN, round_number=n) for n in (1, 4)])
    assert rules(check_claim(text, count_results(runner, ends), "C1")) == (set() if passes else {1})


@pytest.mark.parametrize(
    ("text", "expected", "notes"),
    [
        ("They held B in 50% of 2 rounds.", {3}, []),
        # "Typically" needs a count of more than half too.
        ("They typically held B, in 50% of 2 rounds, only a few rounds.", {1, 3}, []),
        ("They held B in 50% of 2 rounds, only a few rounds.", set(), []),
        ("They held B in 50% of 6 rounds.", set(), ["Small sample: 6 rounds."]),
        ("They held B in 1 of 2 rounds, 50% of 2 rounds.", {3}, []),
    ],
)
def test_a_percentage_over_a_few_rounds_says_so(runner, text, expected, notes):
    two, six = sample((OPEN, 2)), sample((OPEN, 6))
    results = count_results(runner, six, count_row(two, 1, share=0.5), count_row(six, 3, share=0.5))
    verdict = check_claim(text, results, "C1")
    assert rules(verdict) == expected
    assert verdict.notes == notes
    # A count and a percentage that need the same words ask for them once.
    assert len(verdict.problems) == len({problem.reason for problem in verdict.problems})


@pytest.mark.parametrize(
    "text",
    [
        "Kite cast many times.",
        "They stacked B in several rounds.",
        "Kite cast tens of times.",
        "Kite cast from multiple spots.",
        "They held B a lot.",
        "Kite got a multi-kill on B.",
    ],
)
def test_vague_amounts_are_turned_down(runner, text):
    verdict = check_claim(text, runner.results)
    assert rules(verdict) == {1}
    assert "with a count from the cited result" in verdict.problems[0].reason


@pytest.mark.parametrize(
    "text",
    [
        "Team A stacked B in 7 of 12 rounds and took the site in 5 of 12.",
        "Team A won 7 of 12 rounds and took the site in round 1.",
    ],
)
def test_round_results_counted_on_their_own_are_not_causes(runner, text):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 7), count_row(over, 5))
    assert check_claim(text, results, "C1").passed


def test_a_count_about_other_games_needs_a_round_set_but_coverage_does_not(runner):
    other = RoundMention(game_id="other", round_number=1)
    over = sample((OPEN, 2), ("other", 2))
    games = add_game(runner, "other")
    *found, count = count_results(runner, over, count_row(over, 3))
    text = "Team A held B in 3 of 4 rounds across two Ascent games."
    assert check_claim(text, (*found, count, games), "C1", [R1, other]).passed
    unnamed = count.model_copy(update={"round_set": "R9"})
    verdict = check_claim(text, (*found, unnamed, games), "C1", [R1, other])
    assert rules(verdict) == {14}
    assert "round set" in verdict.problems[0].reason

    # Coverage says what the library records, not what a team did, so it has no side or buy level to match.
    coverage = runner.results[0]
    kills = coverage.kills.model_copy(update={"count": 4, "out_of": 4, "rounds": [], "left_out": []})
    coverage = coverage.model_copy(update={"sample": over, "kills": kills})
    text = "Kills were recorded in 4 of 4 rounds across 2 games."
    assert check_claim(text, (coverage, games), "V1", [R1, other]).passed


@pytest.mark.parametrize(
    ("text", "rounds", "expected", "notes"),
    [
        ("They held B in 50% of 4 rounds and A in 1 of 2 rounds, only a few rounds.", [R1], {3, 15}, []),
        (
            "They held B in 50% of 4 rounds across 2 games and A in 1 of 2 rounds, only a few rounds.",
            [R1, RoundMention(game_id="other", round_number=1)],
            set(),
            ["Small sample: 4 rounds in 2 games."],
        ),
        ("They held B in 1 of 2 rounds (50%), only a few rounds.", [R1], {3}, []),
        # 50% is a share of the 4 rounds. The 2 rounds are another count's, so the share can't be over them, and
        # the claim then rests on the whole result, which has two games.
        ("They held B in 50% of 2 rounds, only a few rounds.", [R1], {1, 15}, []),
    ],
)
def test_a_percentage_names_the_games_it_was_counted_over(runner, text, rounds, expected, notes):
    # The 4 rounds are in two games. The count next to the percentage is in this game only.
    two_games, one_game = sample((OPEN, 2), ("other", 2)), sample((OPEN, 2))
    found = count_results(runner, two_games, count_row(one_game, 1), detail={"held_share": 0.5})
    verdict = check_claim(text, (*found, add_game(runner, "other")), "C1", rounds)
    assert rules(verdict) == expected
    assert verdict.notes == notes


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Kite cast at 34.6 seconds.", True),
        ("Kite cast at -34.6 seconds.", False),
        ("Kite cast at \u221234.6 seconds.", False),
        ("They held B in 2 of 4 rounds.", True),
        ("They held B in -2 of 4 rounds.", False),
        ("They held B in 2 of 4 rounds, from -0:34.", False),
    ],
)
def test_a_minus_sign_is_not_dropped(runner, text, passes):
    over = sample((OPEN, 4))
    timed = R1.model_copy(update={"seconds": 34.6})
    results = count_results(runner, over, count_row(over, 2, rounds=[timed]))
    assert rules(check_claim(text, results, "C1")) == (set() if passes else {1})


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("They held B in 5 of 12 rounds.", True),
        ("They held B in 5 of 12 defense rounds.", True),
        ("They held B in 5 of 12 rounds in 1 game.", True),
        ("They held B in 5 of 12 games.", False),
        ("They held B in 5 of 12 Ascent games.", False),
        ("They held B in 5 of 12 maps.", False),
        ("Kite got a kill in 5 of 12 fights.", False),
        ("They held B 5 of 12 times.", False),
        ("They held B in 5 of 12 retake rounds.", True),
    ],
)
def test_a_count_is_over_rounds(runner, text, passes):
    over = sample((OPEN, 12))
    assert rules(check_claim(text, count_results(runner, over, count_row(over, 5)), "C1")) == (set() if passes else {1})


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("At least 5 players were on B in 5 of 12 rounds.", True),
        ("5 or more players were on B in 5 of 12 rounds.", True),
        ("More than 4 players were on B in 5 of 12 rounds.", True),
        ("Fewer than 5 players were on B in 5 of 12 rounds.", False),
        ("At most 5 players were on B in 5 of 12 rounds.", False),
        ("At most 2 deaths were recorded in 5 of 12 rounds.", True),
        ("2 or fewer deaths were recorded in 5 of 12 rounds.", True),
        ("Fewer than 3 deaths were recorded in 5 of 12 rounds.", True),
        ("At least 2 deaths were recorded in 5 of 12 rounds.", False),
        ("No more than 2 deaths were recorded in 5 of 12 rounds.", True),
        ("No more than 5 players were on B in 5 of 12 rounds.", False),
        ("No fewer than 5 players were on B in 5 of 12 rounds.", True),
        ("No fewer than 2 deaths were recorded in 5 of 12 rounds.", False),
    ],
)
def test_a_threshold_keeps_its_direction(runner, text, passes):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 5), detail={"min_players": 5, "max_deaths": 2})
    assert rules(check_claim(text, results, "C1")) == (set() if passes else {1})


def test_an_option_may_say_first_for_an_order_of_steps(runner):
    fade = PlayerAgent(player_id="kite", player_name="Kite", team_id="blue", agent="Fade")
    results = (*runner.results, add_game(runner, OPEN, players=[fade]))
    assert check_option("Use Haunt over the B Main wall first, then go in.", results, "Fade", "Haunt").passed


@pytest.mark.parametrize(("item", "passes"), [("Where an ability landed", True), ("Video", False)])
def test_a_gap_reply_names_what_the_question_asks_about(runner, item, passes):
    reply = NotInData(item=item, instead="Where did Sova stand when he cast?")
    verdict = judge(Draft(not_in_data=reply), runner.results, "Where did Sova's arrow land?")
    assert rules(verdict) == (set() if passes else {4})


def test_tied_rows_follow_the_games_the_claim_names(runner):
    # Two opponents with the same count, 3 of 4 rounds, in different games.
    against_b, against_c = sample(("b", 2), ("c", 2)), sample(("d", 2), ("e", 2))
    games = runner.results[1]
    for game_id in "bcde":
        extra = add_game(runner, game_id, opponent=f"Team {game_id.upper()}")
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    over = Sample(rounds=[*against_b.rounds, *against_c.rounds], game_ids=[])
    results = (*count_results(runner, over, count_row(against_b, 3), count_row(against_c, 3)), games)
    text = "They held B in 3 of 4 rounds across 2 games."
    for game_ids in ("de", "bc"):
        chips = [RoundMention(game_id=game_id, round_number=1) for game_id in game_ids]
        verdict = check_claim(text, results, "C1", chips)
        assert verdict.passed, verdict.problems


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Their B setup won them 5 of 12 rounds.", False),
        ("Their B stack won 5 of 12 rounds.", False),
        ("Their retakes cost them 5 of 12 rounds.", False),
        ("Their B setup got them 5 of 12 rounds.", False),
        ("Team A won 5 of 12 rounds.", True),
        ("Their B execute took 20 seconds in 5 of 12 rounds.", True),
        # A price, not a round result.
        ("Their B execute cost them their smokes in 5 of 12 rounds.", True),
        ("They won 5 of 12 rounds by stacking B.", False),
        ("They held B with the Turret in 5 of 12 rounds.", False),
        ("The Turret secured the round.", False),
        ("They stacked B, which secured the round.", False),
        # What happened, as find_rounds records it.
        ("Cloud9 won the round.", True),
        ("Team A won 5 of 12 rounds by defusing the spike.", True),
        ("Stacking B won 5 of 12 rounds.", False),
        ("By stacking B, they won 5 of 12 rounds.", False),
        ("With the Turret on B, they held B in 5 of 12 rounds.", False),
        # Words ending in -ing that say when, or which rounds were counted.
        ("During round 4 they won the round.", True),
        ("Counting eco rounds only, they won 5 of 12 rounds.", True),
    ],
)
def test_a_count_of_round_results_is_not_given_a_cause(runner, text, passes):
    over = sample((OPEN, 12))
    timed = R1.model_copy(update={"seconds": 20})
    results = count_results(runner, over, count_row(over, 5, rounds=[timed]))
    assert rules(check_claim(text, results, "C1")) == (set() if passes else {5})


@pytest.mark.parametrize(
    ("text", "game_ids", "expected", "notes"),
    [
        ("They held B in 3 of 4 rounds.", ("b", "c"), {3}, []),
        ("They held B in 3 of 4 rounds across 2 games.", ("b", "c"), set(), ["Small sample: 4 rounds in 2 games."]),
        ("They held B in 3 of 4 rounds.", (OPEN,), set(), ["Small sample: 4 rounds."]),
    ],
)
def test_a_count_follows_the_games_the_claim_names(runner, text, game_ids, expected, notes):
    # The same count, 3 of 4 rounds, in this game and across two other games.
    home, away = sample((OPEN, 4)), sample(("b", 2), ("c", 2))
    games = runner.results[1]
    for game_id in "bc":
        extra = add_game(runner, game_id, opponent=f"Team {game_id.upper()}")
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    over = Sample(rounds=[*home.rounds, *away.rounds], game_ids=[])
    results = (*count_results(runner, over, count_row(home, 3), count_row(away, 3)), games)
    chips = [RoundMention(game_id=game_id, round_number=1) for game_id in game_ids]
    verdict = check_claim(text, results, "C1", chips)
    assert rules(verdict) == expected
    assert verdict.notes == notes


@pytest.mark.parametrize(
    ("text", "game_ids", "passes"),
    [
        ("They held B in 3 of 4 rounds across 4 games.", "bc", False),
        ("They held B in 3 of 4 rounds across 2 games.", "bc", True),
        ("They held B in 3 of 4 rounds against Team B and 1 of 4 against Team D, across 4 games.", "bcde", True),
    ],
)
def test_the_game_count_of_the_whole_result_is_only_for_counts_that_cover_it(runner, text, game_ids, passes):
    first, second = sample(("b", 2), ("c", 2)), sample(("d", 2), ("e", 2))
    games = runner.results[1]
    for game_id in "bcde":
        extra = add_game(runner, game_id, opponent=f"Team {game_id.upper()}")
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    over = Sample(rounds=[*first.rounds, *second.rounds], game_ids=[])
    results = (*count_results(runner, over, count_row(first, 3), count_row(second, 1)), games)
    chips = [RoundMention(game_id=game_id, round_number=1) for game_id in game_ids]
    assert rules(check_claim(text, results, "C1", chips)) == (set() if passes else {3})


def test_a_count_names_its_own_games(runner):
    # 5 of 12 rounds in the open game, and 1 of 4 rounds over two other games.
    over = sample((OPEN, 12), ("b", 2), ("c", 2))
    games = runner.results[1]
    for game_id in "bc":
        extra = add_game(runner, game_id, opponent=f"Team {game_id.upper()}")
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    rows = count_row(sample((OPEN, 12)), 5), count_row(sample(("b", 2), ("c", 2)), 1)
    results = (*count_results(runner, over, *rows), games)
    away = [RoundMention(game_id=game_id, round_number=1) for game_id in "bc"]
    assert check_claim("In this game they held B in 5 of 12 rounds.", results, "C1").passed
    verdict = check_claim("In this game they held B in 5 of 12 rounds.", results, "C1", away)
    assert rules(verdict) == {2}
    assert "not from Team A vs Team B, Ascent, 2026-10-30" in verdict.problems[0].reason
    verdict = check_claim("They held B in 5 of 12 rounds across 2 games.", results, "C1")
    assert rules(verdict) == {3}
    assert verdict.problems[0].reason == "Remove 'across 2 games'. The count covers one game."
    assert check_claim("They held B in 1 of 4 rounds across 2 games.", results, "C1", away).passed


def test_equal_counts_against_two_opponents_are_two_counts(runner):
    against_b, against_c = sample(("b", 2), ("bb", 2)), sample(("c", 2), ("cc", 2))
    games = runner.results[1]
    for game_id, opponent in (("b", "Team B"), ("bb", "Team B"), ("c", "Team C"), ("cc", "Team C")):
        extra = add_game(runner, game_id, opponent=opponent)
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    over = Sample(rounds=[*against_b.rounds, *against_c.rounds], game_ids=[])
    results = (*count_results(runner, over, count_row(against_b, 3), count_row(against_c, 3)), games)
    chips = [RoundMention(game_id=game_id, round_number=1) for game_id in ("b", "bb", "c", "cc")]
    text = (
        "On defense eco rounds, Team A stacked B in 3 of 4 rounds against Team B "
        "and 3 of 4 against Team C, across 4 games."
    )
    verdict = check_claim(text, results, "C1", chips)
    assert verdict.passed, verdict.problems


@pytest.mark.parametrize(
    ("text", "side", "buy_level", "pistol", "passes"),
    [
        ("On defense eco rounds, they held B in 3 of 4 rounds.", "defender", "eco", None, True),
        ("They held B in 3 of 4 defense eco rounds.", "defender", "eco", None, True),
        ("On attack rifle rounds, they held B in 3 of 4 rounds.", "defender", "eco", None, False),
        ("On defense, they held B in 3 of 4 rounds.", None, "eco", None, False),
        ("They held B in 3 of 4 full-buy rounds.", "defender", "eco", None, False),
        ("They held B in 3 of 4 pistol rounds.", "defender", None, True, True),
        ("They held B in 3 of 4 pistol rounds.", "defender", "eco", None, False),
        ("They held B in 3 of 4 non-pistol rounds.", "defender", None, False, True),
        ("They held B in 3 of 4 non-pistol rounds.", "defender", "eco", None, False),
        ("On defense eco rounds, Kite bought pistols in 3 of 4 rounds.", "defender", "eco", None, True),
    ],
)
def test_a_claim_says_the_rounds_its_round_set_has(runner, text, side, buy_level, pistol, passes):
    over = sample((OPEN, 4))
    results = count_results(runner, over, count_row(over, 3), side=side, buy_level=buy_level, pistol=pistol)
    verdict = check_claim(text, results, "C1")
    assert rules(verdict) == (set() if passes else {14})
    if not passes:
        assert (
            "Say the rounds as the round set does (Team A on defense in invented games)" in verdict.problems[0].reason
        )


def test_a_question_the_data_can_answer_gets_no_gap_reply(runner):
    reply = NotInData(item="Video", instead="Where did Kite stand?")
    verdict = judge(Draft(not_in_data=reply), runner.results, "Which agent did Kite play?")
    assert rules(verdict) == {4}
    assert "doesn't ask about something the data doesn't have" in verdict.problems[0].reason


def test_a_round_the_result_left_out_backs_no_claim(runner):
    won = runner.run("find_rounds", game_set="G1", team="blue", winner="team")
    left_out = won.excluded_rounds[0]
    chip = RoundMention(game_id=left_out.game_id, round_number=left_out.round_number)
    verdict = check_claim("Cloud9 won the round.", runner.results, won.name, [chip])
    assert rules(verdict) == {2}
    assert f"The cited result left it out: {left_out.reason}." in verdict.problems[0].reason
    included = RoundMention(game_id=won.rounds[0].game_id, round_number=won.rounds[0].round_number)
    assert check_claim("Cloud9 won the round.", runner.results, won.name, [included]).passed


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("They held B in 2 games.", {3}),
        ("They hold B on defense.", {3}),
        ("They held B in a few rounds.", {1}),
        ("They held B in some eco rounds.", {1}),
        ("They held B in 5 of 12 rounds across 2 games.", set()),
        ("Cloud9 won the round.", set()),
        ("Kite used the Turret from B Site in round 4.", set()),
    ],
)
def test_a_claim_on_a_count_gives_the_count(runner, text, expected):
    chips, games = other_games(runner)
    over = sample((OPEN, 6), ("b", 6))
    results = (*count_results(runner, over, count_row(over, 5)), games)
    assert rules(check_claim(text, results, "C1", chips[:2])) == expected


def test_a_claim_names_the_games_of_its_counts(runner):
    chips, games = other_games(runner)
    away, home = sample(("b", 12)), sample((OPEN, 12))
    away_results = (*count_results(runner, away, count_row(away, 5)), games)
    home_results = (*count_results(runner, home, count_row(home, 5)), games)
    # A count from each game, so both dates are in the result.
    both_results = (
        *count_results(runner, sample((OPEN, 12), ("b", 12)), count_row(home, 5), count_row(away, 4)),
        games,
    )
    for text, results, chip, passes in (
        ("In this game they held B in 5 of 12 rounds.", away_results, chips[1], False),
        ("In this game they held B in 5 of 12 rounds.", home_results, R1, True),
        ("In previous rounds this game they held B in 5 of 12 rounds.", home_results, R1, True),
        ("In their other games they held B in 5 of 12 rounds.", home_results, R1, False),
        ("In their other games they held B in 5 of 12 rounds.", away_results, chips[1], True),
        ("On Oct 1 they held B in 4 of 12 rounds.", both_results, chips[1], True),
        ("On Oct 1 they held B in 5 of 12 rounds.", both_results, R1, False),
        ("Against Team B they held B in 5 of 12 rounds.", away_results, chips[1], True),
        ("Against Team C they held B in 5 of 12 rounds.", away_results, chips[1], False),
    ):
        verdict = check_claim(text, results, "C1", [chip])
        assert rules(verdict) == (set() if passes else {15}), text
    # One claim with a count from each.
    both = sample((OPEN, 12), ("b", 2), ("c", 2))
    rows = count_row(home, 5), count_row(sample(("b", 2), ("c", 2)), 1)
    text = "In this game they held B in 5 of 12 rounds, and in their other games in 1 of 4 rounds across 2 games."
    assert check_claim(text, (*count_results(runner, both, *rows), games), "C1", chips[:3]).passed


@pytest.mark.parametrize(("side", "buy_level", "passes"), [("defender", "eco", True), ("attacker", "full buy", False)])
def test_an_answer_beyond_the_open_game_keeps_one_side_and_buy_level(runner, side, buy_level, passes):
    chips, games = other_games(runner)
    home, away = sample((OPEN, 12)), sample(("b", 2), ("c", 2))
    home_set, home_count = count_results(runner, home, count_row(home, 5))[-2:]
    away_set, away_count = count_results(runner, away, count_row(away, 3), side=side, buy_level=buy_level)[-2:]
    away_set = away_set.model_copy(update={"name": "R2", "definition": f"Team A, {side}, {buy_level}"})
    away_count = away_count.model_copy(update={"name": "C2", "round_set": "R2"})
    results = (*runner.results[:2], games, home_set, home_count, away_set, away_count)
    draft = Draft(
        claims=[
            claim("In this game they held B in 5 of 12 rounds.", "C1"),
            claim("In their other games they held B in 3 of 4 rounds across 2 games.", "C2", chips[1:3]),
        ]
    )
    verdict = judge(draft, results)
    assert rules(verdict) == (set() if passes else {14})
    if not passes:
        assert verdict.problems[0].part == "draft"
        assert "Team A on defense in invented games / Team A, attacker, full buy" in verdict.problems[0].reason


def test_a_map_named_with_a_pick_or_ban_is_a_map_pick(runner):
    reply = NotInData(item="Tournament names, map picks and bans", instead="Which map was played?")
    for question in ("Did they pick Haven?", "Which map did they veto?"):
        assert rules(judge(Draft(claims=[claim("Kite cast from B Site.")]), runner.results, question)) == {4}
        assert judge(Draft(not_in_data=reply), runner.results, question).passed
    assert rules(check_claim("They picked Ascent before the match.", runner.results)) == {4}
    assert check_claim("Kite picked Jett on Ascent.", runner.results, "G1").passed
