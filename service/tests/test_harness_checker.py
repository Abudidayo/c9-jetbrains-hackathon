import re
from dataclasses import replace
from datetime import date
from time import process_time

import pytest
from pydantic import BaseModel, Field
from test_harness_ability_order import PAIR, drill, edited_casts
from test_harness_count import find_rounds, two_game_runner
from test_harness_find import EditedRound, variant_runner
from test_harness_spike import DEFUSE, spike
from test_harness_spike import drill as spike_drill
from test_harness_spike import edit as edit_spikes
from test_harness_weapon import edit_kills, kill, loadouts

from scouter.agents import AGENT_NAMES
from scouter.harness.checker import NOT_IN_DATA, check_draft, data_gap
from scouter.harness.draft import Claim, Draft, NotInData, Option
from scouter.harness.find import DOES_NOT_HAVE
from scouter.harness.reference import AgentAbilities, agent_abilities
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
from scouter.models import Cast, RoundRef
from scouter.places import _maps

OPEN = "practice.1.ascent"
QUESTION = "What did they do on B?"
R1 = RoundMention(game_id=OPEN, round_number=1)
R2 = RoundMention(game_id=OPEN, round_number=2)


class CountRow(BaseModel):
    """Invented evidence in the shape a Count tool can return. Like an Economy row, it gives the buy level among its
    names in buy_level."""

    label: str = "Recorded on B"
    names: list[str] = Field(default_factory=list)
    buy_level: str | None = None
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
    runner.run("agent_abilities", agents=list(AGENT_NAMES.values()))
    return runner


def judge(draft, results, question=QUESTION):
    return check_draft(draft, results, question=question, open_game_id=OPEN, coach_team_id="blue")


def claim(text, result="V1", rounds=(R1,)):
    return Claim(text=text, result=result, rounds=list(rounds))


def check_claim(text, results, result="V1", rounds=(R1,)):
    return judge(Draft(claims=[claim(text, result, rounds)]), results)


def check_option(text, results, agent="Jett", ability="Cloudburst", game_id=None):
    return judge(Draft(options=[Option(agent=agent, ability=ability, text=text, game_id=game_id)]), results)


def with_agent(runner, agent):
    """The results plus an invented game, "other", where the coach's own Kite played this agent."""
    player = PlayerAgent(player_name="Kite", player_id="kite", team_id="blue", agent=agent)
    return (*runner.results, add_game(runner, "other", players=[player]))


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


def buy_level_of(names):
    return next((name for name in names if name in {"pistol", "eco", "half buy", "full buy"}), None)


def count_row(over, count, *, rounds=(), share=None, names=()):
    return CountRow(
        label=", ".join(names) or "Recorded on B",
        names=list(names),
        buy_level=buy_level_of(names),
        sample=over,
        count=count,
        out_of=over.round_count,
        rounds=list(rounds),
        share=share,
    )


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
        "Rounds 1,2 were played.",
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
    # Naming the round keeps rule 3 out of it: a habit such as "their B stack" needs its count or its round.
    verdict = check_claim(f"In round 1, {text}", runner.results)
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
        "Cloudburst blocks \u00bd of the site.",
        "Cloudburst blocks \u2461 angles.",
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
    ("text", "found"),
    [
        ("Flash all players looking at it through the wall.", None),
        ("It slows down every enemy in the smoke.", None),
        ("Reveal the location of all the nearby enemies.", None),
        ("Deal damage to each of the defenders holding B Site.", None),
        ("Double flash all defenders near the box.", None),
        ("First flash all players looking at B Main, then walk in.", None),
        # Riot's text of Paint Shells.
        ("Explode, creating sub-munitions, each also dealing damage to all players.", None),
        ("It explodes into shells that each deal damage.", None),
        ("Each defender holds a corner of B Site.", "Each"),
        ("Resets every two kills.", "two, every"),
        # What they do and how often is for a count to say.
        ("All defenders hold B Site, so flash it.", "All"),
        ("Flash the box all defenders on B Site play behind.", "all"),
        ("Flash the wall with every defender on B Site close to it.", "every"),
        ("After the flash all defenders on B Site fall back.", "all"),
        ("After the first flash every defender turns away.", "every"),
        ("They pull all players off A Site, so flash it.", "all"),
        ("It is common for every enemy to hide on B Site.", "every"),
        ("Flash nearly all defenders on B Site.", "nearly all"),
        ("Given all defenders on B Site play close, flash the wall.", "all"),
        ("Flash all players looking at it every round.", "every"),
        ("Flash all five defenders.", "five, all"),
        ("Cloudburst hides all angles.", "all"),
    ],
)
def test_an_option_may_say_who_an_ability_reaches(runner, text, found):
    reasons = [f"Remove the numbers and count words found here ({found})."] if found else []
    assert count_words_in(text, runner) == reasons


def test_riots_words_for_who_an_ability_reaches_are_no_count(runner):
    kits = next(result for result in runner.results if isinstance(result, AgentAbilities)).agents
    texts = [ability.description or "" for kit in kits for ability in kit.abilities]
    reached = {phrase for text in texts for phrase in re.findall(r"(?:\w+ )?\w+ all players[^.]*\.", text)}
    assert "flashing all players looking at it." in reached
    assert [phrase for phrase in sorted(reached) if count_words_in(phrase, runner)] == []


def count_words_in(text, runner):
    """Only what the check says about numbers: these lines tell of more than a Cloudburst can do."""
    problems = check_option(text, runner.results).problems
    return [problem.reason for problem in problems if "count words" in problem.reason]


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
    results = with_agent(runner, kay_o_id)
    assert check_option("ZERO/point suppresses defenders.", results, "kayo", "ZERO/point", "other").passed


def test_an_option_needs_its_agents_abilities_looked_up(runner):
    without = [result for result in runner.results if not isinstance(result, AgentAbilities)]
    verdict = check_option("Cloudburst hides the entrance.", without)
    assert rules(verdict) == {5}
    assert "Run agent_abilities for Jett" in verdict.problems[0].reason
    # Another agent's abilities say nothing about Jett's.
    assert rules(check_option("Cloudburst hides the entrance.", [*without, agent_abilities(["Sage"])])) == {5}


@pytest.mark.parametrize(
    ("ability", "passes"),
    [
        ("Cloudburst", True),
        ("cloud-burst", True),
        ("Barrier Orb", False),
        ("Smoke Jump", False),
        # An ability's name is read as a name, so a made-up one can't hide a promise.
        ("will work", False),
    ],
)
def test_an_option_uses_one_of_its_agents_own_abilities(runner, ability, passes):
    verdict = check_option("It hides the entrance, as this will work.", runner.results, ability=ability)
    assert rules(verdict) == {5}
    unknown = [
        problem.reason
        for problem in verdict.problems
        if "isn't an ability agent_abilities describes for Jett" in problem.reason
    ]
    assert bool(unknown) != passes
    if unknown:
        assert "Cloudburst, Updraft, Tailwind, Blade Storm, Drift" in unknown[0]


def test_an_ability_with_no_description_gives_no_option(runner):
    (jett,) = (looked := agent_abilities(["Jett"])).agents
    abilities = [
        ability.model_copy(update={"description": None}) if ability.name == "Cloudburst" else ability
        for ability in jett.abilities
    ]
    looked = looked.model_copy(update={"agents": [jett.model_copy(update={"abilities": abilities})]})
    results = [*(result for result in runner.results if not isinstance(result, AgentAbilities)), looked]
    assert rules(check_option("Cloudburst hides the entrance.", results)) == {5}
    assert check_option("Updraft gives height over the wall.", results, ability="Updraft").passed


def test_an_agent_with_no_listed_abilities_gives_no_option(runner):
    player = PlayerAgent(player_name="Kite", player_id="kite", team_id="blue", agent="Invented agent")
    results = (*runner.results, add_game(runner, "other", players=[player]), agent_abilities(["Invented agent"]))
    verdict = check_option("Cloudburst hides the entrance.", results, "Invented agent", "Cloudburst", "other")
    assert [problem.reason for problem in verdict.problems] == [
        "What Invented agent's abilities do isn't known. Use another agent."
    ]


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Cloudburst hides the entrance after ZERO/point.", True),
        ("Cloudburst hides the entrance before the Double Tap.", True),
        ("Cloudburst hides the entrance before the Double tap.", True),
        ("Cloudburst hides the entrance while you double tap the defuse key.", False),
        ("Cloudburst hides zero angles.", False),
        ("Cloudburst hides double the angles.", False),
    ],
)
def test_numbers_in_ability_names_are_not_counts(runner, text, passes):
    assert rules(check_option(text, runner.results)) == (set() if passes else {5})
    reply = NotInData(item="Video", instead=f"{text[:-1]}?")
    verdict = judge(Draft(not_in_data=reply), runner.results, "Where is the VOD?")
    assert rules(verdict) == (set() if passes else {4})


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
        ("Did they walk through the smoke in round 5?", "Continuous movement"),
        ("Walk me through the route they took to B.", "Continuous movement"),
        ("Walk me through the path they took to B.", "Continuous movement"),
        ("When did they walk onto B?", "Continuous movement"),
        ("Their route to B, what was it?", "Continuous movement"),
        ("Can they see us if we walk up Catwalk?", "Who could see whom, sound, or comms"),
        ("Who can see us from Market?", "Who could see whom, sound, or comms"),
        ("Our comms in round 5. How were they?", "Who could see whom, sound, or comms"),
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
        ("In the last tournament, how did they hold B?", "Tournament names, map picks and bans"),
        ("We play them on Friday. Do they ban Haven?", "Tournament names, map picks and bans"),
        ("Which map should we ban in the playoffs?", "Tournament names, map picks and bans"),
        ("Who do we play in the playoffs?", "Tournament names, map picks and bans"),
        ("Where's the VOD?", "Video"),
        ("The VOD for round 3, where can I find it?", "Video"),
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
        "Walk me through both pistol rounds: what did we buy and who got the first kill?",
        "They lost this round, can you walk the team through the deaths in order?",
        "Give me a walk-through of round 5.",
        "Let's walk through the last eco round.",
        "Can we walk through what happened in round 5?",
        "Walk through our deaths in round 5.",
        "Can you walk everyone quickly through their B executes?",
        "How do we get Juno off Market before we walk in?",
        "Who killed us when we walked up A Main?",
        "What do they use before they walk onto B?",
        "We play Sentinels in the playoffs on Friday. What do they usually do on pistols?",
        "We've got a tournament this weekend, what do they do on ecos?",
        "How do we prepare for the tournament against Sentinels?",
        "In this playoff game, who died first most?",
        "They banned Haven so we're on Ascent, where do they plant?",
        "What should we fix before playoffs?",
        "How do we beat them in the playoffs?",
        "We play them in the playoffs on Friday what do they do on pistols",
        "At the tournament next week we face Sentinels, how do we break their B hold?",
        "Kite walked into our trap, which round was it?",
        "Did A see more hits than B?",
        "can u see which site they hit most",
        "Which site did they see the most success on?",
        "I watched the VOD, how often do they stack B?",
        "As you can see, they hold B. How do we get in?",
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
    assert check_option(text, (*results, games, agent_abilities(["Fade"])), "Fade", "Haunt").passed


def other_games(runner):
    chips = [R1, *(RoundMention(game_id=game_id, round_number=1) for game_id in ("b", "c", "d"))]
    games = runner.results[1]
    for i, ref in enumerate(chips[1:], 1):
        extra = add_game(runner, ref.game_id, opponent=f"Team {ref.game_id.upper()}", played=date(2026, 10, i))
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    return chips, games


def test_split_spec_example_names_the_games_and_uses_the_overall_game_count(runner):
    against_b, against_c = sample(("b", 2), ("bb", 2)), sample(("c", 3), ("cc", 2))
    games = runner.results[1]
    for game_id, opponent in (("b", "Team B"), ("bb", "Team B"), ("c", "Team C"), ("cc", "Team C")):
        extra = add_game(runner, game_id, opponent=opponent)
        games = games.model_copy(update={"games": [*games.games, extra.games[-1]]})
    chips = [RoundMention(game_id=game_id, round_number=1) for game_id in ("b", "bb", "c", "cc")]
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
    # A left-out round backs no claim, not even one saying it was left out. "Round 1" in the text is still the open
    # game's round 1.
    verdict = check_claim(
        "The result lists Round 1 as excluded.", (coverage,), rounds=[RoundMention(game_id="other", round_number=1), R1]
    )
    assert rules(verdict) == {2}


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
    # The first count is over two games against Team B, the second over two against Team D.
    for game_id, opponent in (("b", "Team B"), ("c", "Team B"), ("d", "Team D"), ("e", "Team D")):
        extra = add_game(runner, game_id, opponent=opponent)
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


@pytest.mark.parametrize("level", ["eco", "half buy", "full buy"])
def test_a_count_may_say_the_side_and_the_buy_level_of_its_rounds(runner, level):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 5), buy_level=level)
    verdict = check_claim(f"They held B in 5 of 12 defense {level} rounds.", results, "C1")
    assert verdict.passed, verdict.problems
    # These say what the other team bought.
    for words in (f"against an {level}", f"versus their {level}", f"facing a {level}"):
        assert rules(check_claim(f"They held B in 5 of 12 defense rounds {words}.", results, "C1")) == {14}, words
    # A count of buys is another count.
    assert rules(check_claim(f"They held B in 5 of 12 defense {level}s.", results, "C1")) == {1}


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


@pytest.mark.parametrize(
    ("text", "rounds", "expected"),
    [
        ("The spike was not planted in round 2.", (R2,), {1, 2}),
        ("The spike was not planted in round 2.", (R1,), {1}),
        ("The spike was not planted in the second round.", (R1,), {1}),
        ("The spike was not planted in rounds 1 to 2.", (R1,), {1}),
        # Saying the round is missing doesn't make it a round the count kept: the same words can come with a result.
        ("The spike plant was not recorded in round 2.", (R2,), {1, 2}),
        ("Round 2 could not be checked for the spike plant.", (R2,), {1, 2}),
        ("Round 2 was missing from the spike plant count.", (R2,), {1, 2}),
        ("There was no record of the spike plant in round 2.", (R2,), {1, 2}),
        ("The spike was not planted in round 2, which was missing a start.", (R2,), {1, 2}),
        ("The spike was not planted in the round with a missing start.", (R2,), {2}),
        ("No spike was planted in round 2, which was excluded.", (R2,), {1, 2}),
        ("The spike was not planted in round 2. Round 1 had a missing start.", (R1,), {1}),
        ("Round 2 was not recorded, and the spike was not planted in round 2.", (R2,), {1, 2}),
        (
            "Kills were recorded in 2 of 2 rounds, only a few rounds. The spike was not planted in round 2.",
            (R2,),
            {1, 2},
        ),
        ("Round 2 was not excluded.", (R2,), {1, 2}),
        ("The round was not recorded.", (R2,), {2}),
        ("Kills were recorded in 2 of 2 rounds, including round 2. It was only a few rounds.", (R2,), {1, 2}),
        ("Kills were recorded in 2 of 2 rounds, only a few rounds.", (R2,), {2}),
        ("Kills were recorded in 2 of 2 rounds, including round 2, only a few rounds.", (R1,), {1}),
        ("Kills were recorded in 2 of 2 rounds, including round 1, only a few rounds.", (R1,), set()),
        ("Spike plants were recorded in 1 of 1 rounds, only a few rounds, including round 2.", (R2,), {1, 2}),
    ],
)
def test_a_coverage_row_exclusion_applies_to_the_whole_result(runner, text, rounds, expected):
    coverage = runner.results[0]
    excluded = ExcludedRound(game_id=OPEN, round_number=2, reason="Its start is missing")
    open_rounds = sample((OPEN, 2)).rounds
    spike = CoverageRow(count=1, out_of=1, rounds=open_rounds[:1], left_out=[excluded])
    kills = CoverageRow(count=2, out_of=2, rounds=open_rounds, left_out=[])
    result = coverage.model_copy(update={"spike_plant": spike, "kills": kills})
    verdict = check_claim(text, (result,), rounds=rounds)
    assert rules(verdict) == expected
    if expected:
        assert any(
            "A count in the cited result left it out: Its start is missing." in problem.reason
            for problem in verdict.problems
        )


def test_result_exclusions_apply_even_when_a_sample_lists_the_round(runner):
    result = runner.run("find_rounds", game_set="G1", team="blue")
    excluded = ExcludedRound(game_id=OPEN, round_number=2, reason="Its start is missing")
    result = result.model_copy(update={"excluded_rounds": [excluded]})
    results = (*runner.results[:2], result)
    assert rules(check_claim("They won round 2.", results, result.name, (R2,))) == {1, 2}
    assert rules(check_claim("Round 2 was left out.", results, result.name, (R2,))) == {1, 2}


@pytest.mark.parametrize(
    ("number", "value"),
    [
        ("a thousand", 1000),
        ("two thousand", 2000),
        ("fifteen hundred", 1500),
        ("a hundred and fifty", 150),
        ("one million two thousand and five", 1002005),
        ("three hundred twenty-five", 325),
        ("ten", 10),
        ("5k", 5000),
        ("4.7K", 4700),
        ("17,500", 17500),
        ("2,000,000", 2000000),
        ("1,500.5", 1500.5),
    ],
)
def test_large_numbers_are_checked_as_one_number(runner, number, value):
    text = f"They saved {number} credits in round 1."
    over = sample((OPEN, 4))
    assert rules(check_claim(text, count_results(runner, over), "C1")) == {1}
    results = count_results(runner, over, detail={"credits": value})
    verdict = check_claim(text, results, "C1")
    assert rules(verdict) == {3}
    assert len(verdict.problems) == 1
    assert f"'{number}'" in verdict.problems[0].reason


def test_digits_after_a_thousands_comma_are_not_read_as_a_time(runner):
    results = count_results(runner, sample((OPEN, 4)), detail={"median_seconds": 45})
    verdict = check_claim("Their median plant came 1,045 seconds in.", results, "C1")
    assert [problem.rule for problem in verdict.problems] == [1]
    assert "'1,045'" in verdict.problems[0].reason


ECO = ("Cloud9", "eco")
FULL_BUY = ("Cloud9", "full buy")
LEAVE_LIQUID = "Leave Team Liquid out of this sentence, or name it only at its end, as in 'against Team Liquid'"


def buy_rows(over):
    """Invented: Cloud9 played an eco in round 2 and no full buy."""
    return count_row(over, 1, rounds=(R2,), names=ECO), count_row(over, 0, names=FULL_BUY)


def named_row(names, count, out_of, *, rounds=(), left_out=(), **fields):
    """An invented count row with names, written as a dict the way any Count tool's row reads."""
    mentions = [{"game_id": OPEN, "round_number": number, **fields} for number in rounds]
    return {
        "label": ", ".join(names),
        "names": list(names),
        "buy_level": buy_level_of(names),
        "count": count,
        "out_of": out_of,
        "rounds": mentions,
        "left_out": [
            {"game_id": OPEN, "round_number": number, "reason": "team loadout value not recorded"}
            for number in left_out
        ],
    }


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", set()),
        ("Cloud9 was on a save in 1 of 2 rounds, round 2, only a few rounds.", set()),
        # A count of 0 can cite a round its row was counted over.
        ("Cloud9 had a full buy in 0 of 2 rounds, only a few rounds.", set()),
        # Each count is in the result, but in the other row.
        ("Cloud9 played an eco in 0 of 2 rounds, round 2, only a few rounds.", {1}),
        ("Cloud9 was on a save in 0 of 2 rounds, round 2, only a few rounds.", {1}),
        # The full buy row counted no round, so round 2 doesn't back a claim about it either.
        ("Cloud9 had a full buy in 1 of 2 rounds, round 2, only a few rounds.", {1, 2}),
    ],
)
def test_a_claim_that_names_a_row_gives_that_rows_count(runner, text, expected):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", (R2,))
    assert rules(verdict) == expected
    if expected:
        named = "eco" if "eco" in text or "save" in text else "full buy"
        assert any(f"isn't the count of Cloud9, {named}, which" in problem.reason for problem in verdict.problems)


def test_a_claim_that_names_a_row_names_rounds_the_row_counted(runner):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *buy_rows(over), buy_level=None)
    # Round 1 is in the result, as a round the rows were counted over, but Cloud9's eco was round 2.
    verdict = check_claim("Cloud9 played an eco in 1 of 2 rounds, round 1, only a few rounds.", results, "C1", (R1,))
    assert rules(verdict) == {1, 2}
    assert all("a round that the count of Cloud9, eco counted" in problem.reason for problem in verdict.problems)
    assert rules(check_claim("Cloud9 played an eco in round 1.", results, "C1", (R1,))) == {1, 2}
    assert check_claim("Cloud9 played an eco in round 2.", results, "C1", (R2,)).passed


def test_a_count_of_0_names_no_round_in_its_text(runner):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *buy_rows(over), buy_level=None)
    # The count of 0 cites the rounds it was counted over, and the text names none of them.
    assert check_claim("Cloud9 had a full buy in 0 of 2 rounds, only a few rounds.", results, "C1", (R1, R2)).passed
    for text in (
        "Cloud9 had a full buy in 0 of 2 rounds, round 1, only a few rounds.",
        "Cloud9 had a full buy in 0 of 2 rounds, only a few rounds, and had a full buy in round 1.",
    ):
        verdict = check_claim(text, results, "C1", (R1,))
        assert rules(verdict) == {1}
        assert verdict.problems[0].reason.startswith(
            "Remove 'round 1' from the text: the count of Cloud9, full buy is 0"
        )


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        # Each says what Team Liquid bought, which the result doesn't count, without naming Team Liquid as the buyer.
        ("Cloud9's opponents played an eco in 1 of 2 rounds, round 2, only a few rounds.", "Write the team's name"),
        (
            "Their opponents played an eco against Cloud9 in 1 of 2 rounds, round 2, only a few rounds.",
            "Write the team",
        ),
        (
            "The opponents of Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Write the team's name",
        ),
        (
            "Cloud9 played an eco in round 2. Their opponents did so in 1 of 2 rounds, only a few rounds.",
            "Write the team",
        ),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, and their opponents played an eco too, only a few rounds.",
            "Write the team's name instead of 'opponents'. The cited result counts the buys of Cloud9.",
        ),
        ("The team facing Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", "Say which count"),
        (
            "The team facing Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Name the team whose 'eco' this is right before it. Cloud9 comes before it only as a team faced",
        ),
        ("Cloud9 played into an eco by Team Liquid in round 2.", "Remove 'eco', which says what Team Liquid bought"),
        (
            "Team Liquid, like Cloud9, played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Team Liquid, unlike Cloud9, played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        # A buy word right after a team that Cloud9 played against can say what that team bought.
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, against Team Liquid's eco, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, against Team Liquid on an eco, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Against Team Liquid's eco, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, against their opponents' eco, only a few rounds.",
            "Write the team's name instead of 'opponents'",
        ),
        (
            "Cloud9 played against Team Liquid (on an eco) in round 2.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        # Words that go on about the team Cloud9 played say what that team bought, and how often.
        (
            "Cloud9 played against Team Liquid, who were on an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        ("Cloud9 vs Team Liquid, whose eco came in round 2.", "Remove 'eco', which says what Team Liquid bought"),
        (
            "Cloud9 played against Team Liquid (who were on an eco) in round 2.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Cloud9 played against Team Liquid - who were on an eco - in round 2.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Cloud9 played against Team Liquid, the team on an eco in round 2.",
            "Remove 'eco', which says what Team Liquid bought",
        ),
        (
            "Cloud9 played against their opponents, who were on an eco in round 2.",
            "Write the team's name instead of 'opponents'",
        ),
        (
            "Cloud9 played an eco in round 2 against Team Liquid, who forced in 1 of 2 rounds, only a few rounds.",
            "'1 of 2 rounds' is about Team Liquid",
        ),
        # What a team faced is what the other team bought.
        ("Cloud9 faced an eco in round 2.", "'faced an eco' says what the other team bought"),
        (
            "Cloud9 played against an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "'against an eco' says what the other team bought",
        ),
        ("Cloud9 played an anti-eco in round 2.", "'anti-eco' says what the other team bought"),
        # A comparison says something about Team Liquid's buys too.
        (
            "Cloud9, unlike Team Liquid, played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'unlike Team Liquid': the cited result counts the buys of Cloud9 only",
        ),
        (
            "Like Team Liquid, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Remove 'Like Team Liquid'",
        ),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, compared with their opponents, only a few rounds.",
            "Remove 'compared with their opponents'",
        ),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, as did Team Liquid, only a few rounds.",
            "Remove 'as did Team Liquid'",
        ),
        # A team that Cloud9 played against is not the buyer. It can only end the sentence.
        ("Cloud9 played an eco in 1 of 2 rounds against their opponents, round 2, only a few rounds.", None),
        (
            "Against their opponents, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Write the team's name instead of 'opponents'",
        ),
        (
            "Cloud9 played an eco against Team Liquid in 1 of 2 rounds, round 2, only a few rounds.",
            "Leave Team Liquid out of this sentence, or name it only at its end",
        ),
        (
            "Facing Team Liquid, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.",
            "Leave Team Liquid out of this sentence, or name it only at its end",
        ),
        # "The pistol round" can say when, and "the other side" the half after the switch.
        ("Cloud9 played an eco in round 2 right after the pistol round.", None),
        ("After the pistol round, Cloud9 played an eco in round 2.", None),
        ("Cloud9 played an eco in round 2, after losing the pistol round.", None),
        ("Cloud9 played an eco in round 2 after their pistol round.", None),
        ("Cloud9 switched to the other side and played an eco in round 2.", None),
        ("Cloud9 played an eco in round 2 and held the other side of B site.", None),
        # Otherwise "the other side" is the team Cloud9 played.
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, and the other side was on an eco too, only a few rounds.",
            "Write the team's name instead of 'other side'",
        ),
        (
            "Cloud9 played an eco in round 2. The other side played an eco in 1 of 2 rounds too, only a few rounds.",
            "Write the team's name instead of 'other side'",
        ),
        ("Cloud9 played an eco in round 2, as did the opposing side.", "Remove 'as did the opposing side'"),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, and their rivals did too, only a few rounds.",
            "Write the team's name instead of 'rivals'",
        ),
        # More words that say what the team Cloud9 played bought.
        ("Cloud9 lost round 2 to an eco.", "'lost round 2 to an eco' says what the other team bought"),
        ("Cloud9 faced an opposing eco in round 2.", "'faced an opposing eco' says what the other team bought"),
        (
            "Cloud9 faced back-to-back ecos in 1 of 2 rounds, round 2, only a few rounds.",
            "'faced back-to-back ecos' says what the other team bought",
        ),
        ("Cloud9 took on an eco in round 2.", "'took on an eco' says what the other team bought"),
        # Words that go on about the team Cloud9 played say what it faced too.
        (
            "Cloud9 played against Team Liquid, who were up against an eco in 1 of 2 rounds, round 2, only a few "
            "rounds.",
            "'against an eco' says what the other team bought",
        ),
    ],
)
def test_a_buy_word_and_a_count_are_about_a_team_the_claim_names(runner, text, reason):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", (R2,))
    if reason is None:
        assert verdict.passed, verdict.problems
    else:
        assert rules(verdict) == {1}
        assert any(problem.reason.startswith(reason) for problem in verdict.problems), verdict.problems


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        (
            "Cloud9 played an eco in 1 of 2 rounds and a full buy in 0 of 2 rounds, round 2, only a few rounds.",
            "Give one count per claim. This claim names Cloud9, eco / Cloud9, full buy",
        ),
        # A claim that names no row, or only some of a row's names, doesn't say which count it gives.
        ("They played an eco in 1 of 2 rounds, round 2, only a few rounds.", "Say which count this claim gives"),
        ("Cloud9 played in 1 of 2 rounds, round 2, only a few rounds.", "Say which count this claim gives"),
    ],
)
def test_a_claim_names_one_row(runner, text, reason):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", (R2,))
    assert rules(verdict) == {1}
    assert verdict.problems[0].reason.startswith(reason)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", set()),
        # Inside the count, "eco rounds" says the 2 rounds were eco rounds. The round set holds every buy level.
        ("Cloud9 played an eco in 1 of 2 eco rounds, round 2, only a few rounds.", {14}),
        # A buy level that names no row is left for the repair, which names the row.
        ("They played an eco in 1 of 2 rounds, round 2, only a few rounds.", {1}),
        # Next to a count, "after the pistol round" says which rounds it is over, which the round set doesn't say.
        ("After the pistol round, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", {14}),
        ("Cloud9 played an eco in 1 of 2 rounds after the pistol round, round 2, only a few rounds.", {14}),
    ],
)
def test_a_buy_level_that_names_a_row_says_what_was_counted(runner, text, expected):
    over = sample((OPEN, 2))
    results = count_results(runner, over, count_row(over, 1, rounds=(R2,), names=ECO), buy_level=None)
    assert rules(check_claim(text, results, "C1", (R2,))) == expected


@pytest.mark.parametrize(
    "text",
    [
        "After the pistol round, Cloud9 played an eco in 50% of 2 rounds, round 2, only a few rounds.",
        "Cloud9 played an eco in 50% of 2 rounds after the pistol round, round 2, only a few rounds.",
    ],
)
def test_after_the_pistol_round_next_to_a_percentage_says_which_rounds_it_is_over(runner, text):
    over = sample((OPEN, 2))
    results = count_results(runner, over, count_row(over, 1, rounds=(R2,), share=0.5, names=ECO), buy_level=None)
    assert rules(check_claim(text, results, "C1", (R2,))) == {14}


def test_a_buy_level_inside_a_count_names_no_row(runner):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *buy_rows(over), buy_level="eco")
    assert check_claim("Cloud9 had a full buy in 0 of 2 eco rounds, only a few rounds.", results, "C1", (R2,)).passed


@pytest.mark.parametrize(
    ("team", "text", "rule", "reason"),
    [
        (
            "Cloud9",
            "On defense eco rounds, Cloud9 had a full buy in 0 of 2 rounds, only a few rounds.",
            None,
            "",
        ),
        (
            "Team Liquid",
            "Team Liquid played an eco in 1 of 2 rounds when Cloud9 was on a defense eco, round 2, only a few rounds.",
            None,
            "",
        ),
        (
            "Team Liquid",
            "In Cloud9's defense ecos, Team Liquid had a full buy in 0 of 2 rounds, only a few rounds.",
            None,
            "",
        ),
        (
            "Team Liquid",
            "On defense eco rounds, Team Liquid had a full buy in 0 of 2 rounds, only a few rounds.",
            None,
            "",
        ),
        (
            "Team Liquid",
            "Team Liquid had a full buy in 0 of 2 rounds against Cloud9's defense eco, only a few rounds.",
            None,
            "",
        ),
        # Cloud9's full buy is not the round set's buy level, so it says what Cloud9 bought.
        (
            "Team Liquid",
            "Team Liquid had a full buy in 0 of 2 rounds against Cloud9's full buy, only a few rounds.",
            1,
            "Remove 'full buy', which says what Cloud9 bought",
        ),
        # What Team Liquid faced is what Cloud9 bought, the round set's buy level. What Cloud9 faced is not.
        ("Team Liquid", "Team Liquid had a full buy in 0 of 2 rounds against an eco, only a few rounds.", None, ""),
        (
            "Cloud9",
            "Cloud9 had a full buy in 0 of 2 rounds against an eco, only a few rounds.",
            1,
            "'against an eco' says what the other team bought",
        ),
        # Words before every team say which rounds the claim is about, and these say other rounds.
        (
            "Cloud9",
            "On full buy rounds, Cloud9 had a full buy in 0 of 2 rounds, only a few rounds.",
            14,
            "Say the rounds as the round set does",
        ),
        # With a count before the team, the buy word says what the team bought.
        (
            "Cloud9",
            "Ecos: 0 of 2 rounds for Cloud9, and Cloud9 had a full buy in 0 of 2 rounds, only a few rounds.",
            1,
            "Give one count per claim",
        ),
        # Cloud9's eco is true of every round in the round set, but the result doesn't count it.
        (
            "Team Liquid",
            "In 0 of 2 rounds, Cloud9 played an eco, and Team Liquid had a full buy in 0 of 2 rounds, only a few "
            "rounds.",
            1,
            "'0 of 2 rounds' is about Cloud9",
        ),
        (
            "Team Liquid",
            "Cloud9 had a full buy in round 2, and Team Liquid played an eco in 1 of 2 rounds, only a few rounds.",
            1,
            "Remove 'full buy', which says what Cloud9 bought",
        ),
    ],
)
def test_a_buy_word_can_say_which_rounds_the_claim_is_about(runner, team, text, rule, reason):
    over = sample((OPEN, 2))
    # Invented: the round set holds Cloud9's defense ecos, rounds 1 and 2. Team Liquid was on an eco in round 2.
    if team == "Cloud9":
        rows = count_row(over, 2, rounds=(R1, R2), names=ECO), count_row(over, 0, names=FULL_BUY)
    else:
        rows = count_row(over, 1, rounds=(R2,), names=(team, "eco")), count_row(over, 0, names=(team, "full buy"))
    coverage, games, round_set, count = count_results(runner, over, *rows, buy_level="eco")
    round_set = round_set.model_copy(update={"team_id": "blue", "team_label": "Cloud9"})
    verdict = check_claim(text, (coverage, games, round_set, count), "C1", (R2,))
    if rule is None:
        assert verdict.passed, verdict.problems
    else:
        assert [problem.rule for problem in verdict.problems] == [rule]
        assert verdict.problems[0].reason.startswith(reason)


@pytest.mark.parametrize(
    ("text", "reasons"),
    [
        ("Cloud9 played an eco in 1 of 2 rounds against Team Liquid, round 2, only a few rounds.", []),
        # The result counts Cloud9's buys only, so a sentence about them names Team Liquid only at its end.
        ("Against Team Liquid, Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", [LEAVE_LIQUID]),
        ("Cloud9 played an eco against Team Liquid in 1 of 2 rounds, round 2, only a few rounds.", [LEAVE_LIQUID]),
        ("In 1 of 2 rounds against Team Liquid, Cloud9 played an eco (round 2), only a few rounds.", [LEAVE_LIQUID]),
        (
            "Cloud9 played an eco in 1 of 2 rounds, round 2, while Team Liquid was on a save, only a few rounds.",
            ["Remove 'on a save', which says what Team Liquid bought", LEAVE_LIQUID],
        ),
        # The eco is each listed team's: the sentence names Cloud9's eco row, and says what Team Liquid bought.
        (
            "Cloud9 and Team Liquid both played an eco in round 2.",
            ["Remove 'eco', which says what Team Liquid bought", LEAVE_LIQUID],
        ),
        (
            "Team Liquid forced in 1 of 2 rounds, round 2, while Cloud9 played an eco, only a few rounds.",
            [
                LEAVE_LIQUID,
                "'1 of 2 rounds' is about Team Liquid, and the cited result doesn't count Team Liquid's buys.",
            ],
        ),
    ],
)
def test_a_buy_word_and_a_count_are_about_the_team_named_before_them(runner, text, reasons):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", (R2,))
    assert [problem.rule for problem in verdict.problems] == [1] * len(reasons)
    for problem, reason in zip(verdict.problems, reasons, strict=True):
        assert problem.reason.startswith(reason)


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, against Team Liquid, only a few rounds.", True),
        ("Cloud9 played an eco in 1 of 2 rounds vs Team Liquid (round 2), only a few rounds.", True),
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, against their rivals Team Liquid, only a few rounds.", True),
        # Side words and "after the pistol round" say nothing about Team Liquid.
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, against Team Liquid on defense, only a few rounds.", True),
        ("Cloud9 played an eco in round 2 against Team Liquid, right after the pistol round.", True),
        # A sentence that says nothing about buys can name any team.
        ("Team Liquid were the other team. Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", True),
        # Anything after the team can say what it bought or did.
        ("Cloud9 played an eco in round 2 against Team Liquid, who forced.", False),
        ("Cloud9 played an eco in round 2 against Team Liquid's full buy.", False),
        ("Cloud9 played against Team Liquid, who, in round 2, were on an eco.", False),
        ("Cloud9 played against Team Liquid, which, like Cloud9, played an eco in round 2.", False),
        ("Team Liquid played against Cloud9, who faced an eco in round 2.", False),
        ("Team Liquid played against Cloud9 (who faced an eco) in round 2.", False),
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, as Team Liquid did, only a few rounds.", False),
        ("Cloud9 played an eco in 1 of 2 rounds, round 2, and Team Liquid did too, only a few rounds.", False),
        # A sentence with words such as "buy" or "bought" is about buys too.
        ("Cloud9 played an eco in round 2 against Team Liquid. Team Liquid had the same buy.", False),
        ("Cloud9 played an eco in round 2. Team Liquid bought rifles.", False),
        # True, but Team Liquid comes first.
        ("Team Liquid played against Cloud9, who were on an eco in 1 of 2 rounds, round 2, only a few rounds.", False),
    ],
)
def test_a_sentence_about_buys_names_another_team_only_at_its_end(runner, text, passes):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", (R2,))
    if passes:
        assert verdict.passed, verdict.problems
    else:
        assert rules(verdict) == {1}
        assert any(problem.reason.startswith(LEAVE_LIQUID) for problem in verdict.problems), verdict.problems


def test_a_buy_word_after_a_teams_name_and_s_is_that_teams(runner):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *buy_rows(over), buy_level=None)
    verdict = check_claim("Team Liquid faced Cloud9's eco in round 2.", results, "C1", (R2,))
    # It names Cloud9's eco, which the result counts. Team Liquid can only end the sentence.
    assert [problem.reason for problem in verdict.problems if problem.rule == 1] == [
        f"{LEAVE_LIQUID}, with nothing after it but round references: the cited result counts the buys of Cloud9 only."
    ]


def test_a_name_inside_a_longer_name_is_not_read(runner):
    over = sample((OPEN, 2))
    coverage, _, round_set, count = count_results(runner, over, *buy_rows(over), buy_level=None)
    games = add_game(runner, "practice.2.ascent", opponent="Cloud9 Blue")
    verdict = check_claim(
        "Cloud9 Blue played an eco in 1 of 2 rounds, round 2, only a few rounds.",
        (coverage, games, round_set, count),
        "C1",
        (R2,),
    )
    assert not verdict.passed
    assert verdict.problems[0].reason.startswith("Say which count this claim gives")


def test_the_game_check_reads_a_name_inside_a_longer_name_as_the_longer_name(runner):
    other = "practice.2.ascent"
    over = sample((other, 2))
    blue_round = RoundMention(game_id=other, round_number=2)
    row = count_row(over, 1, rounds=(blue_round,), names=("Cloud9 Blue", "eco"))
    coverage, _, round_set, count = count_results(runner, over, row)
    # Invented: Cloud9 Blue played the other game, and Cloud9 only the open game.
    results = (coverage, add_game(runner, other, opponent="Cloud9 Blue"), round_set, count)
    text = "Cloud9 Blue played an eco in 1 of 2 rounds, round 2, only a few rounds."
    assert check_claim(text, results, "C1", (blue_round,)).passed
    verdict = check_claim(
        "Cloud9 Blue played an eco in 1 of 2 rounds, round 2, against Cloud9, only a few rounds.",
        results,
        "C1",
        (blue_round,),
    )
    assert [(problem.rule, problem.reason.split(" (")[0]) for problem in verdict.problems] == [
        (15, "Cloud9 didn't play in the games this claim is about")
    ]


@pytest.mark.parametrize(
    ("text", "rounds", "passes"),
    [
        ("Cloud9 played an eco in round 2.", (R2,), True),
        ("Cloud9 did not play an eco in round 2.", (R2,), False),
        ("Cloud9 didn't play an eco in round 2.", (R2,), False),
        ("Cloud9 did not play an eco in 1 of 2 rounds, round 2, only a few rounds.", (R2,), False),
        ("Cloud9 played round 2 without an eco.", (R2,), False),
        ("Cloud9 failed to play an eco in round 2.", (R2,), False),
        # A count of 0 says that it never happened, and names no round.
        ("Cloud9 did not have a full buy at all, 0 of 2 rounds, only a few rounds.", (R1, R2), True),
        ("Cloud9 had no full buy in 0 of 2 rounds, including round 1, only a few rounds.", (R1, R2), False),
        ("Cloud9 did not have a full buy in that round, 0 of 2 rounds, only a few rounds.", (R1, R2), False),
    ],
)
def test_a_claim_on_a_count_says_what_happened(runner, text, rounds, passes):
    over = sample((OPEN, 2))
    verdict = check_claim(text, count_results(runner, over, *buy_rows(over), buy_level=None), "C1", rounds)
    assert verdict.passed == passes, verdict.problems
    if not passes:
        assert any(
            "and say what happened, as the cited result counts it" in problem.reason for problem in verdict.problems
        )


def test_a_count_of_0_backs_only_the_sentence_it_is_in(runner):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *buy_rows(over), buy_level=None)
    text = "Cloud9 did not have a full buy at all, 0 of 2 rounds, only a few rounds. Cloud9 didn't play an eco either."
    verdict = check_claim(text, results, "C1", (R1, R2))
    assert [
        problem.reason.split(" and say")[0] for problem in verdict.problems if "say what happened" in problem.reason
    ] == ["Remove 'didn't'"]


def test_a_round_a_named_row_left_out_backs_none_of_its_claims(runner):
    over = sample((OPEN, 2))
    # Invented: Team Liquid's loadout was not recorded in round 2, so its rows have no count.
    liquid = named_row(("Team Liquid", "eco"), None, 0, left_out=(2,))
    results = count_results(runner, over, *buy_rows(over), buy_level=None, detail={"rows": [liquid]})
    assert check_claim(
        "Cloud9 played an eco in 1 of 2 rounds, round 2, only a few rounds.", results, "C1", (R2,)
    ).passed
    # A claim about the row that left round 2 out, or about no row, can't use it.
    for text in (
        "Team Liquid played an eco in round 2.",
        "Cloud9 and Team Liquid both played an eco in round 2.",
        "Cloud9 won round 2.",
    ):
        verdict = check_claim(text, results, "C1", (R2,))
        assert 2 in rules(verdict)
        assert any("team loadout value not recorded" in problem.reason for problem in verdict.problems)


def test_a_time_from_another_rows_round_does_not_back_a_claim(runner):
    over = sample((OPEN, 2))
    # Invented: Fern killed Kite 34 seconds into round 2 and Sky 70 seconds in.
    rows = [
        named_row(("Fern", "Kite"), 1, 2, rounds=(2,), seconds=34.0),
        named_row(("Fern", "Sky"), 1, 2, rounds=(2,), seconds=70.0),
    ]
    results = count_results(runner, over, detail={"rows": rows})
    assert check_claim("Fern killed Kite at 0:34 in round 2.", results, "C1", (R2,)).passed
    verdict = check_claim("Fern killed Kite at 1:10 in round 2.", results, "C1", (R2,))
    assert rules(verdict) == {1}
    assert "'1:10'" in verdict.problems[0].reason


@pytest.mark.parametrize(
    ("word", "count", "total"),
    [
        ("a quarter of the rounds", 3, 12),
        ("one half of the rounds", 6, 12),
        ("a fourth of the rounds", 3, 12),
        ("one quarter of the rounds", 3, 12),
        ("three quarters of the rounds", 9, 12),
        ("a third of the rounds", 4, 12),
        ("two-thirds of the rounds", 8, 12),
        ("a fifth of the rounds", 2, 10),
        ("no rounds", 0, 12),
        ("not once", 0, 12),
        ("not even once", 0, 12),
        ("zero rounds", 0, 12),
        ("not a single round", 0, 12),
    ],
)
def test_fraction_and_zero_words_need_the_count_they_describe(runner, word, count, total):
    over = sample((OPEN, total))
    results = count_results(runner, over, count_row(over, count), count_row(over, count + 1))
    text = f"They held B {word}"
    assert rules(check_claim(text + ".", results, "C1")) == {1}
    assert rules(check_claim(f"{text}, {count + 1} of {total} rounds.", results, "C1")) == {1}
    assert check_claim(f"{text}, {count} of {total} rounds.", results, "C1").passed


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("They held a quarter of the map in round 4.", True),
        ("They held B in a quarter of them, 3 of 12 rounds.", True),
        ("They held B in a quarter of them.", False),
        ("They held B a third of the time.", False),
    ],
)
def test_a_fraction_is_a_count_only_when_it_is_a_share_of_rounds(runner, text, passes):
    over = sample((OPEN, 12))
    verdict = check_claim(text, count_results(runner, over, count_row(over, 3)), "C1")
    assert verdict.passed is passes, verdict.problems


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("They held B in 1 in 4 rounds.", set()),
        ("They held B one in four rounds.", set()),
        ("They held B two in four rounds.", {1}),
        ("They held B one in four games.", {1}),
        ("They held B in the third round.", set()),
        ("They got the third kill.", {3}),
    ],
)
def test_in_pairs_are_counts_and_ordinals_still_name_order(runner, text, expected):
    over = sample((OPEN, 4))
    assert rules(check_claim(text, count_results(runner, over, count_row(over, 1)), "C1")) == expected


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("Their B stack is what won the round.", False),
        ("What won the round was their B stack.", False),
        ("It was their B stack that won the round.", False),
        ("It's the Turret that wins them rounds.", False),
        ("The Turret was what clinched the round.", False),
        ("What swung the round in their favor was the flash.", False),
        ("Their B stack carried the round.", False),
        ("The Turret swung the round.", False),
        ("Their setup turned the round around.", False),
        ("Their B stack is responsible for the win.", False),
        ("The win came down to their B stack.", False),
        ("Holding B boils down to that flash.", False),
        ("The Turret was the deciding factor.", False),
        ("They won the round on the back of that setup.", False),
        ("On the back of that setup, they won the round.", False),
        ("Their win was on the back of that setup.", False),
        ("It came down to the Turret.", False),
        ("That's what won the round.", False),
        ("Their B stack's what won the round.", False),
        ("Their win came from the B stack.", False),
        ("The B stack earned the round.", False),
        ("Credit for the win goes to their B stack.", False),
        ("They won the round.", True),
        ("They won 5 of 12 rounds.", True),
        ("What they did in round 4 was stack B.", True),
        ("It was round 4 when they stacked B.", True),
        ("It was Cloud9 that won the round.", True),
        ("Cloud9 won the round and stacked B.", True),
        ("Cloud9 turned the corner in round 4.", True),
        ("Kite came down to B Main in round 4.", True),
        ("Kite stood on the back of the box in round 4.", True),
        ("On the back of B site, they won the round.", True),
        ("In round 4 their win came from an eco buy.", True),
        ("Kite was credited with the kill in round 4.", True),
        ("What won the round was unclear.", True),
    ],
)
def test_cause_phrases_distinguish_habits_from_plain_round_results(runner, text, passes):
    over = sample((OPEN, 12))
    verdict = check_claim(text, count_results(runner, over, count_row(over, 5)), "C1")
    assert verdict.passed if passes else 5 in rules(verdict)


@pytest.mark.parametrize(
    ("totals", "passes"),
    [
        ("3 of 4 rounds across 2 games and 7 of 12 rounds across 3 games", True),
        ("3 of 4 rounds across 3 games and 7 of 12 rounds across 2 games", False),
        ("3 of 4 rounds across 2 games and 7 of 12 rounds", False),
        ("3 of 4 rounds and 7 of 12 rounds across 3 games", True),
        ("3 of 4 rounds across 2 games and 7 of 12 rounds across 2 games", False),
        ("Across 2 games, 3 of 4 rounds. Across 3 games, 7 of 12 rounds.", True),
        # One total between two counts goes with the count it follows, not with both.
        ("3 of 4 rounds across 3 games and 7 of 12 rounds", False),
        ("Across 3 games, 3 of 4 rounds and 7 of 12 rounds", True),
    ],
)
def test_each_game_total_belongs_to_the_nearest_count(runner, totals, passes):
    chips, games = other_games(runner)
    two = sample(("b", 2), ("c", 2))
    three = sample(("b", 4), ("c", 4), ("d", 4))
    results = (*count_results(runner, three, count_row(two, 3), count_row(three, 7)), games)
    assert rules(check_claim(f"They held B: {totals}", results, "C1", chips[1:])) == (set() if passes else {3})


@pytest.mark.parametrize("row_kind", ["pair", "percent", "no count"])
@pytest.mark.parametrize("rounds_named", ["round 5", "rounds 3 to 5", "round 14", "rounds 11 to 14"])
def test_prose_rounds_are_checked_in_the_games_the_claim_covers(runner, row_kind, rounds_named):
    chips, games = other_games(runner)
    home = sample((OPEN, 12))
    over = sample((OPEN, 12), ("b", 16))
    results = (*count_results(runner, over, count_row(home, 6, share=0.5)), games)
    prefix = {
        "pair": "In this game they held B in 6 of 12 rounds, including",
        "percent": "In this game they held B in 50% of 12 rounds, including",
        "no count": "In this game they held B in",
    }[row_kind]
    # Without a count, this result still requires chips for its two-game sample.
    expected = {15} if row_kind == "no count" else set()
    if "14" in rounds_named:
        expected.add(1)
    assert rules(check_claim(f"{prefix} {rounds_named}.", results, "C1", chips[:1])) == expected


@pytest.mark.parametrize(
    ("text", "passes"),
    [
        ("In their other games: 3 of 4 rounds across 2 games. In this game: 3 of 4 rounds.", True),
        ("In this game: 3 of 4 rounds. In their other games: 3 of 4 rounds across 2 games.", True),
        ("3 of 4 rounds across 2 games, and 3 of 4 rounds.", True),
        ("3 of 4 rounds, and in this game 3 of 4 rounds, across 3 games.", True),
        ("On Oct 1, 3 of 4 rounds across 2 games. In this game: 3 of 4 rounds.", True),
        ("Against Team B and Team C, 3 of 4 rounds across 2 games. In this game: 3 of 4 rounds.", True),
        # The other games were against Team B and Team C.
        ("Against Team B, 3 of 4 rounds across 2 games. In this game: 3 of 4 rounds.", False),
        ("In this game: 3 of 4 rounds across 2 games. In their other games: 3 of 4 rounds across 1 game.", False),
        ("Against Team D, 3 of 4 rounds across 2 games. In this game: 3 of 4 rounds.", False),
        ("In this game on Oct 1: 3 of 4 rounds. In their other games: 3 of 4 rounds across 2 games.", False),
        ("In this game against Team B: 3 of 4 rounds. In their other games: 3 of 4 rounds across 2 games.", False),
    ],
)
def test_equal_counts_are_selected_by_nearby_scope_words(runner, text, passes):
    chips, games = other_games(runner)
    home, away = sample((OPEN, 4)), sample(("b", 2), ("c", 2))
    over = sample((OPEN, 4), ("b", 2), ("c", 2))
    results = (*count_results(runner, over, count_row(home, 3), count_row(away, 3)), games)
    assert check_claim(text, results, "C1", chips[:3]).passed is passes


@pytest.mark.parametrize(
    "map_name", ["Split", "Bind", "Breeze", "Haven", "Lotus", "Pearl", "Summit", "Sunset", "Abyss"]
)
def test_public_data_gap_recognises_map_picks_and_keeps_agent_picks(map_name):
    assert data_gap(f"Did they pick {map_name}?") == "Tournament names, map picks and bans"
    assert data_gap(f"{map_name} was picked.") == "Tournament names, map picks and bans"
    assert data_gap(f"Which agents did they pick on {map_name}?") is None


@pytest.mark.parametrize(
    "text", ["Do they split B on attack?", "Which map did they play?", "Did they pick a split setup on B?"]
)
def test_public_data_gap_keeps_ordinary_uses_of_map_words(text):
    assert data_gap(text) is None


def test_exclusion_feedback_comes_from_the_count_the_claim_cites(runner):
    coverage = runner.results[0]
    open_rounds = sample((OPEN, 2)).rounds
    kills = CoverageRow(
        count=1,
        out_of=1,
        rounds=open_rounds[:1],
        left_out=[ExcludedRound(game_id=OPEN, round_number=2, reason="Kills were not recorded")],
    )
    spike = CoverageRow(
        count=0,
        out_of=1,
        rounds=[],
        left_out=[ExcludedRound(game_id=OPEN, round_number=2, reason="The round start is missing")],
    )
    result = coverage.model_copy(update={"spike_plant": spike, "kills": kills})
    verdict = check_claim("Plant data was recorded in 0 of 1 rounds, only a few rounds.", (result,), rounds=[R2])
    assert rules(verdict) == {2}
    assert "A count in the cited result left it out: The round start is missing." in verdict.problems[0].reason


@pytest.mark.parametrize(
    ("phrase", "word", "value"),
    [
        ("a pair of kills", "pair", 2),
        ("a brace of kills", "brace", 2),
        ("a single kill", "single", 1),
        ("a quad kill", "quad", 4),
        ("a quad", "quad", 4),
        ("a penta", "penta", 5),
        ("a double kill", "double", 2),
    ],
)
def test_kill_count_words_are_numbers(runner, phrase, word, value):
    over = sample((OPEN, 1))
    results = count_results(runner, over, detail={"kill_count": value})
    verdict = check_claim(f"Kite got {phrase} in round 1.", results, "C1")
    assert rules(verdict) == {3}
    assert f"'{word}'" in verdict.problems[0].reason


def test_pair_as_a_verb_is_an_unnumbered_option(runner):
    assert check_option("Pair the flash with a smoke.", runner.results).passed


@pytest.mark.parametrize(
    ("word", "count"), [("both rounds", 2), ("both of the rounds", 2), ("both eco rounds", 2), ("neither round", 0)]
)
def test_both_and_neither_need_the_right_round_count(runner, word, count):
    over = sample((OPEN, 2))
    results = count_results(runner, over, *(count_row(over, n) for n in (0, 1, 2)))
    phrase = f"The spike was planted in {word}"
    assert rules(check_claim(f"{phrase} in round 1.", results, "C1")) == {1}
    assert rules(check_claim(f"{phrase}, 1 of 2, only a few rounds.", results, "C1")) == {1}
    assert check_claim(f"{phrase}, {count} of 2, only a few rounds.", results, "C1").passed


@pytest.mark.parametrize("group", ["both teams", "both sites", "both Sova and Killjoy"])
def test_both_only_counts_rounds(runner, group):
    assert check_claim(f"In round 1 they recorded positions for {group}.", runner.results).passed


@pytest.mark.parametrize("result", ["V1", "R1", "G1"])
@pytest.mark.parametrize("text", ["Their setup is a B stack.", "Their setup was a B split.", "Kite holds B Main."])
def test_find_claims_on_how_a_team_plays_give_a_count_or_name_the_round(runner, result, text):
    assert rules(check_claim(text, runner.results, result)) == {3}
    assert check_claim(f"{text[:-1]} in round 1.", runner.results, result).passed


@pytest.mark.parametrize("result", ["V1", "G1", "R1", "C1"])
@pytest.mark.parametrize("text", ["They stack B.", "They hold B, as in round 1.", "In round 1, they push A Main."])
def test_a_present_tense_habit_needs_the_count(runner, result, text):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 5))
    assert rules(check_claim(text, results, result)) == {3}
    assert check_claim("They stacked B in round 1.", results, result).passed
    assert check_claim("They stack B in 5 of 12 rounds.", results, "C1").passed


@pytest.mark.parametrize("result", ["V1", "R1", "G1"])
@pytest.mark.parametrize(
    "text", ["In this game, Kite played Jett.", "Kite played Jett.", "Kite cast from B Main.", "They stacked B."]
)
def test_find_claims_can_state_what_happened_in_their_round(runner, result, text):
    assert check_claim(text, runner.results, result).passed


def test_the_sample_size_answers_a_find_claim(runner):
    over = sample((OPEN, 12))
    results = count_results(runner, over)
    assert check_claim("There were 12 defense rounds in this game.", results, "R1").passed


@pytest.mark.parametrize(
    ("phrase", "minimum"),
    [
        *[(f"They {word} stack B", 7) for word in ("mainly", "primarily", "predominantly", "largely")],
        *[(f"They {word} to stack B", 7) for word in ("like", "love")],
        *[(f"Kite {word} to stack B", 7) for word in ("likes", "loves")],
        *[(f"Their {word} is to stack B", 7) for word in ("go-to", "default", "favourite", "favorite", "staple")],
        ("Whenever they defend B, they stack it", 12),
        *[(f"They stack B {word}", 12) for word in ("every time", "each time", "without fail")],
        ("They invariably stack B", 12),
        ("They routinely stack B", 6),
    ],
)
def test_habit_words_need_a_count_with_the_right_frequency(runner, phrase, minimum):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, minimum), count_row(over, minimum - 1))
    assert rules(check_claim(f"{phrase}, as in round 1.", results, "C1")) == {1}
    assert rules(check_claim(f"{phrase}, {minimum - 1} of 12.", results, "C1")) == {1}
    assert check_claim(f"{phrase}, {minimum} of 12.", results, "C1").passed


@pytest.mark.parametrize(
    "phrase",
    [
        "By default they started on B",
        "Kite held the default angle",
        "They go to B",
        "They each held a corner of B",
        "They went all in on B",
    ],
)
def test_ordinary_phrases_are_not_habit_words(runner, phrase):
    assert check_claim(f"{phrase} in round 1.", runner.results).passed


@pytest.mark.parametrize(
    "text",
    [
        "They won round 1 owing to their B stack.",
        "They won round 1 on account of their B stack.",
        "They won round 1 thanks largely to their B stack.",
        "They won round 1 due in part to their B stack.",
        "The round 1 win was down to their B stack.",
        "Their B stack explains why they won round 1.",
        "Their B stack explains how they won round 1.",
        "Their B stack meant that they won round 1.",
        "They stacked B in round 1, meaning they won the round.",
        "They won round 1 off the back of their B stack.",
        "Their B stack set up the win in round 1.",
        "Their B stack enabled the win in round 1.",
        "Their B stack made the round 1 win possible.",
        "Their B stack was instrumental in winning round 1.",
        "Their B stack was the difference in round 1.",
        "Without their B stack, they would have lost round 1.",
        "Since they stacked B, they won round 1.",
        *[
            f"Their B stack was {word} to the win in round 1."
            for word in ("crucial", "pivotal", "vital", "essential", "critical")
        ],
        *[f"Their B stack {verb} the win in round 1." for verb in ("produced", "delivered", "brought", "yielded")],
    ],
)
def test_additional_cause_phrases_break_rule_five(runner, text):
    assert 5 in rules(check_claim(text, runner.results))


@pytest.mark.parametrize(
    "text",
    [
        "Since round 3 they held B in 5 of 12 rounds.",
        "Since October, they won 5 of 12 rounds.",
        "Since October 2026 they held B in 5 of 12 rounds.",
        "The difference between A and B was recorded in round 1.",
        "They won 5 of 12 rounds.",
    ],
)
def test_plain_results_can_describe_time_and_differences(runner, text):
    over = sample((OPEN, 12))
    coverage = runner.results[0]
    labels = [label.model_copy(update={"date": date(2026, 10, 1)}) for label in coverage.games]
    results = (coverage.model_copy(update={"games": labels}), *count_results(runner, over, count_row(over, 5))[1:])
    assert check_claim(text, results, "C1").passed


@pytest.mark.parametrize(
    "phrase",
    [
        "it gives you the site",
        "to win you the round",
        "which gets you the plant",
        "this stops their B push",
        "this forces them to rotate",
        "this prevents them from entering",
        "this denies them the site",
    ],
)
def test_options_cannot_promise_results_for_either_team(runner, phrase):
    verdict = check_option(f"Smoke B Main early, {phrase}.", runner.results)
    assert rules(verdict) == {5}
    assert "words of cause or promise" in verdict.problems[0].reason


@pytest.mark.parametrize(
    "text, passes",
    [
        ("Jett used Cloudburst from B Site before the plant.", False),
        ("Cloudburst the corner they usually hold.", False),
        ("Cloud9 held B Site, so smoke it.", False),
        ("Smoke B Main, where defenders were standing.", False),
        ("Jett cast Cloudburst from B Site before the plant.", False),
        ("Jett dropped Cloudburst on B Site.", False),
        ("Jett also hit B Main with it.", False),
        ("Smoke where they dropped the spike.", False),
        ("Have Jett cast Cloudburst over the wall.", True),
        ("Let our Jett hit the corner with Cloudburst.", True),
        ("Hide from enemies revealed on site.", True),
        ("Jett can cast Cloudburst over the wall.", True),
        ("Use Cloudburst if they need to be slowed.", True),
        ("Cloudburst used over the wall hides the entrance.", True),
        ("Have Jett smoke the corner defenders can hold.", True),
    ],
)
def test_options_say_nothing_about_what_happened(runner, text, passes):
    verdict = check_option(text, runner.results)
    assert verdict.passed is passes
    assert passes or any("not what a team or player did" in problem.reason for problem in verdict.problems)


@pytest.mark.parametrize(
    ("agent", "ability", "text"),
    [
        ("Jett", "Cloudburst", "Cloudburst blocks vision of B Main."),
        ("Sage", "Slow Orb", "Slow Orb slows anyone in the area."),
        ("Breach", "Flashpoint", "Flash all players looking at it through the wall."),
        # Another ability of the agent, or one of another agent, is named with what it does.
        ("Breach", "Fault Line", "Fault Line concusses them, then Flashpoint can blind them."),
        # Riot says in his passive that his own fire heals him.
        ("Phoenix", "Hot Hands", "Throw it at your feet to heal."),
        ("Phoenix", "Curveball", "Flash with Curveball, then heal in Hot Hands."),
        ("Jett", "Cloudburst", "Cloudburst the entrance after a Recon Bolt reveals them."),
        # What else happens is not what this ability does.
        ("Jett", "Cloudburst", "Cloudburst the entrance before they flash us."),
    ],
)
def test_options_can_say_what_an_ability_does(runner, agent, ability, text):
    assert check_option(text, with_agent(runner, agent), agent, ability, "other").passed


@pytest.mark.parametrize(
    ("agent", "ability", "text", "claims"),
    [
        ("Jett", "Cloudburst", "Cloudburst slows anyone in the area.", "'slows anyone'"),
        ("Fade", "Prowler", "Send a Prowler through a wall to nearsight them.", "'through a wall'"),
        ("Breach", "Fault Line", "Fault Line can knock enemies away and slow them.", "'knock', 'slow them'"),
        # A player, a team and an agent are people too, and the name of an ability is no word for what it does.
        ("Jett", "Cloudburst", "Cloudburst slows Kite.", "'slows them'"),
        ("Jett", "Cloudburst", "Cloudburst slows Cloud9.", "'slows them'"),
        ("Sage", "Slow Orb", "Slow Orb the choke, then reveal them.", "'reveal'"),
        # A flash makes no fire.
        ("Phoenix", "Curveball", "Curveball can burn anyone holding it.", "'burn anyone'"),
        # Whatever else the agent can do, this option is about this ability.
        ("Breach", "Flashpoint", "Breach can concuss them on site.", "'concuss'"),
    ],
)
def test_an_option_says_only_what_riots_text_says(runner, agent, ability, text, claims):
    verdict = check_option(text, with_agent(runner, agent), agent, ability, "other")
    assert [problem.reason.split(". ")[0] for problem in verdict.problems] == [
        f"agent_abilities doesn't say {claims} for {ability}"
    ]


def test_a_teammate_in_an_option_is_held_to_the_teammates_own_abilities(runner):
    results = with_agent(runner, "KAY/O")
    assert check_option("KAY/O can suppress them, then Cloudburst the entrance.", results, game_id="other").passed
    verdict = check_option("KAY/O can slow them, then Cloudburst the entrance.", results, game_id="other")
    assert [problem.reason.split(". ")[0] for problem in verdict.problems] == [
        "agent_abilities doesn't say 'slow them' for Cloudburst"
    ]


def test_a_place_called_a_wall_is_no_wall(runner):
    # B Wall is a place on Breeze.
    assert check_option("Throw a Cloudburst through B Wall.", runner.results).passed
    assert not check_option("Throw a Cloudburst through the wall.", runner.results).passed


def test_a_refused_effect_comes_with_riots_whole_text(runner):
    verdict = check_option("Seekers heal them.", with_agent(runner, "Skye"), "Skye", "Seekers", "other")
    assert [problem.reason for problem in verdict.problems] == [
        "agent_abilities doesn't say 'heal' for Seekers. Say only what it says, without its numbers or 'will': "
        "EQUIP destructible Seekers. FIRE to send out up to three Seekers. Chases the three closest enemies, "
        "nearsighting and slowing on impact."
    ]


def test_options_check_every_agent_the_text_names(runner):
    text = "Have Sova drone B Main, then Cloudburst the entrance."
    verdict = check_option(text, runner.results)
    assert rules(verdict) == {5}
    assert "the coach's team played Sova" in verdict.problems[0].reason
    assert check_option("Have Jett Cloudburst the entrance.", runner.results).passed

    open_jett = runner.results[1].games[0].players[0]
    sova = PlayerAgent(player_id="other-coach-player", player_name="Scout", team_id="blue", agent="Sova")
    played = add_game(runner, "other", players=[open_jett, sova])
    results = (*runner.results, played)
    assert rules(check_option(text, results, game_id="unlisted")) == {5}
    assert check_option(text, results, game_id="other").passed


def test_an_option_that_names_a_game_keeps_the_open_games_agents(runner):
    sova = PlayerAgent(player_id="other-coach-player", player_name="Scout", team_id="blue", agent="Sova")
    results = (*runner.results, add_game(runner, "other", players=[sova]))
    text = "Have Jett smoke B Main, then have Sova drone the entrance."
    assert check_option(text, results, agent="Sova", ability="Owl Drone", game_id="other").passed
    verdict = check_option("Have Raze clear B Main.", results, agent="Sova", ability="Owl Drone", game_id="other")
    assert rules(verdict) == {5}
    assert "played Raze" in verdict.problems[0].reason
    verdict = check_option("Have Jett smoke B Main.", results, game_id="unlisted")
    assert rules(verdict) == {5}
    assert verdict.problems[0].reason.startswith("'unlisted' isn't a game from find_games.")


@pytest.mark.parametrize(
    "text",
    [
        "Breach the B Main choke with the Cloudburst.",
        "Fade back after the Cloudburst.",
        "Smoke B Main. Raze the corner with the Cloudburst.",
        "Use the Cloudburst to break a deadlock on B.",
        "Cloudburst the chamber door.",
    ],
)
def test_everyday_words_in_options_are_not_agents(runner, text):
    assert check_option(text, runner.results).passed


@pytest.mark.parametrize(
    ("text", "agent"),
    [
        ("Fade drones B Main, then Cloudburst the entrance.", "Fade"),
        ("Breach's flash opens B Main for the Cloudburst.", "Breach"),
        ("Fade on B, Cloudburst on A.", "Fade"),
        ("Cloudburst B Main, then have Raze clear the corner.", "Raze"),
    ],
)
def test_agent_names_that_are_also_verbs_still_count_as_agents(runner, text, agent):
    verdict = check_option(text, runner.results)
    assert rules(verdict) == {5}
    assert f"the coach's team played {agent}" in verdict.problems[0].reason


@pytest.mark.parametrize(
    ("text", "rounds", "expected"),
    [
        ("In round 1 Kite cast at 0:50.", (R1, R2), {1}),
        ("In round 1, Kite cast at 0:34.", (R1,), set()),
        ("In round 1 Kite cast at 0:34, but in round 2 at 0:50.", (R1, R2), set()),
        ("In round 1 Kite cast at 0:50, but in round 2 at 0:34.", (R1, R2), {1}),
        ("Kite cast at 0:50.", (R1,), {1}),
        ("Kite cast at 0:50.", (R1, R2), set()),
    ],
)
def test_times_in_prose_are_tied_to_the_round_they_describe(runner, text, rounds, expected):
    timed = [R1.model_copy(update={"seconds": 34.6}), R2.model_copy(update={"seconds": 50})]
    over = sample((OPEN, 2))
    results = count_results(runner, over, count_row(over, 2, rounds=timed))
    assert rules(check_claim(text, results, "C1", rounds)) == expected


@pytest.mark.parametrize("word", ["last", "final", "closing", "opening"])
def test_relative_round_names_need_a_number(runner, word):
    verdict = check_claim(f"They held B in the {word} round.", runner.results)
    assert rules(verdict) == {1}
    assert f"Give the round number instead of '{word} round'." in verdict.problems[0].reason
    assert check_claim("They held B in the first round.", runner.results).passed


@pytest.mark.parametrize(
    ("phrase", "expected"),
    [
        ("On Haven", {15}),
        ("On Ascent", set()),
        ("In December", {15}),
        ("In January 2027", {15}),
        ("In January 2026", set()),
        ("In May", {15}),
        ("Their May games show", {15}),
        ("May 2026", {15}),
        ("In March", {15}),
        ("They may hold B and then march down B Main", set()),
        ("They ran a split", set()),
    ],
)
def test_maps_and_months_follow_the_round_references_without_a_count(runner, phrase, expected):
    assert rules(check_claim(f"{phrase}, positions were recorded in round 1.", runner.results)) == expected


def test_maps_and_months_follow_the_nearest_count(runner):
    games = add_game(runner, "other")
    other = games.games[-1]
    other = other.model_copy(update={"label": other.label.model_copy(update={"map": "Haven"})})
    games = games.model_copy(update={"games": [*games.games[:-1], other]})
    home, away = sample((OPEN, 4)), sample(("other", 5))
    over = sample((OPEN, 4), ("other", 5))
    results = (*count_results(runner, over, count_row(home, 3), count_row(away, 2)), games)
    chips = (R1, RoundMention(game_id="other", round_number=1))
    right = "On Ascent in January they held B in 3 of 4 rounds, and on Haven in October in 2 of 5 rounds."
    assert check_claim(right, results, "C1", chips).passed
    for wrong in (right.replace("Ascent", "Haven"), right.replace("October", "January")):
        assert rules(check_claim(wrong, results, "C1", chips)) == {15}


def test_a_year_belongs_to_the_games_of_its_count(runner):
    older = add_game(runner, "older", played=date(2025, 6, 1))
    this_game, older_game = sample((OPEN, 12)), sample(("older", 12))
    over = sample((OPEN, 12), ("older", 12))
    results = (*count_results(runner, over, count_row(this_game, 5), count_row(older_game, 7)), older)
    assert rules(check_claim("In this game in 2025, they held B in 5 of 12 rounds.", results, "C1")) == {15}
    assert check_claim("In this game in 2026, they held B in 5 of 12 rounds.", results, "C1").passed
    older_round = RoundMention(game_id="older", round_number=1)
    assert check_claim("In 2025 they held B in 7 of 12 rounds.", results, "C1", (older_round,)).passed


def test_a_year_chooses_between_equal_counts(runner):
    older = add_game(runner, "older", played=date(2025, 6, 1))
    over = sample((OPEN, 12), ("older", 12))
    results = (
        *count_results(runner, over, count_row(sample((OPEN, 12)), 5), count_row(sample(("older", 12)), 5)),
        older,
    )
    chips = (R1, RoundMention(game_id="older", round_number=1))
    text = "In 2025, they held B in 5 of 12 rounds. In 2026, they held B in 5 of 12 rounds."
    assert check_claim(text, results, "C1", chips).passed


@pytest.mark.parametrize(
    "phrase",
    [
        "helped secure the round",
        "helped them seal the round",
        "helped clinch it",
        "helps close out the round",
        "helped them close the round out",
    ],
)
def test_helping_bring_about_a_result_is_a_cause(runner, phrase):
    assert rules(check_claim(f"In round 1, their B stack {phrase}.", runner.results)) == {5}


@pytest.mark.parametrize(
    "text",
    [
        "They stacked B in 2 rounds.",
        "They stacked B in the 2 rounds.",
        "Kite played Jett for 2 rounds.",
        "They stacked B across 2 rounds.",
        "They stacked B over the 2 rounds.",
    ],
)
def test_the_size_of_a_round_set_is_not_a_count_of_what_they_did(runner, text):
    verdict = check_claim(text, runner.results, "R1", (R1, R2))
    assert rules(verdict) == {3}
    assert "says how often, which the cited result doesn't count" in verdict.problems[0].reason


@pytest.mark.parametrize(
    "text",
    [
        "There were 2 rounds in this game.",
        "There is data for 2 rounds in this game.",
        "There were 2 rounds across 1 game.",
        "They stacked B in round 1.",
    ],
)
def test_the_size_of_a_round_set_can_say_how_big_it_is(runner, text):
    assert check_claim(text, runner.results, "R1", (R1, R2)).passed


def test_a_time_inside_a_round_reference_is_that_rounds(runner):
    over = sample((OPEN, 12))
    cast = {
        "game_id": OPEN,
        "round_number": 1,
        "cast_seconds": 34.6,
        "smoke": {"end_seconds": 50},
        "by_slot": {1: [[{"cast_seconds": 61}]]},
    }
    # The median is the whole count's, so it backs a claim about any of its rounds.
    detail = {"casts": [cast], "median_seconds": 34.6}
    results = count_results(runner, over, count_row(over, 5), detail=detail)
    assert check_claim("The median cast was at 34.6 seconds, over 5 of 12 rounds.", results, "C1", (R2,)).passed
    for time in ("0:50", "1:01"):
        text = f"Kite cast at {time} in 5 of 12 rounds."
        assert check_claim(text, results, "C1", (R1,)).passed
        verdict = check_claim(text, results, "C1", (R2,))
        assert rules(verdict) == {1}
        assert "a time the cited result gives for that round" in verdict.problems[0].reason


def test_a_number_key_in_a_result_does_not_stop_the_check(runner):
    over = sample((OPEN, 12))
    text = "Kite cast at 0:34 in 5 of 12 rounds."
    cast = {"game_id": OPEN, "round_number": 1, "casts_by_slot": {1: {"cast_seconds": 34.6}}}
    results = count_results(runner, over, count_row(over, 5), detail={"casts": [cast]})
    assert check_claim(text, results, "C1", (R1,)).passed
    # A number under a key that doesn't name a time isn't a time.
    results = count_results(runner, over, count_row(over, 5), detail={"by_slot": {1: 34.6}})
    reasons = [problem.reason for problem in check_claim(text, results, "C1").problems]
    assert reasons == ["Replace '0:34' with a supported time from the cited result."]


@pytest.mark.parametrize(
    ("text", "lowest", "highest", "passed"),
    [
        ("at least 5 seconds", 5, None, True),
        ("5 seconds or more", 5, None, True),
        ("at least 5 seconds", None, 5, False),
        ("at most 5 seconds", None, 5, True),
        ("no more than 5 seconds", None, 5, True),
        ("no more than 5 seconds", 5, None, False),
        ("at least .5 seconds", None, 0.5, False),
        ("at least 0:30", 30.6, None, True),
        ("at least 0:32", 30.6, None, False),
    ],
)
def test_a_time_after_a_threshold_word_is_a_threshold_pointing_the_same_way(runner, text, lowest, highest, passed):
    over = sample((OPEN, 12))
    limits = {key: value for key, value in (("min_seconds", lowest), ("max_seconds", highest)) if value is not None}
    results = count_results(runner, over, count_row(over, 5), detail=limits)
    verdict = check_claim(f"Kite waited {text} in 5 of 12 rounds.", results, "C1")
    assert verdict.passed is passed
    if not passed:
        assert verdict.problems[0].reason == f"Replace '{text}' with a supported threshold from the cited result."


def test_a_leading_decimal_point_is_part_of_the_number(runner):
    over = sample((OPEN, 12))
    for seconds, text, passed in [
        (5, "Kite cast at .5 seconds in 5 of 12 rounds.", False),
        (5, "Kite cast at 5 seconds in 5 of 12 rounds.", True),
        (0.5, "Kite cast at .5 seconds in 5 of 12 rounds.", True),
    ]:
        results = count_results(runner, over, count_row(over, 5, rounds=[R1.model_copy(update={"seconds": seconds})]))
        assert check_claim(text, results, "C1").passed is passed
    # Not "5 of 12 rounds", which the result gives.
    verdict = check_claim("They held B in .5 of 12 rounds.", count_results(runner, over, count_row(over, 5)), "C1")
    assert "Replace '.5' with a supported number from the cited result." in [p.reason for p in verdict.problems]


@pytest.mark.parametrize(
    "question",
    [
        "Haven was picked?",
        "Haven was their pick?",
        "Haven was their first pick?",
        "Was Haven their ban?",
        "Did they pick Haven on Monday?",
        "Did they pick Haven twice?",
    ],
)
def test_named_map_choices_are_gaps_in_both_entry_points(runner, question):
    item = "Tournament names, map picks and bans"
    assert data_gap(question) == item
    reply = Draft(not_in_data=NotInData(item=item, instead="What map did Kite pick Jett on?"))
    assert judge(reply, runner.results, question).passed
    draft = Draft(claims=[claim("Kite played Jett on Ascent in round 1.", "G1")])
    assert rules(judge(draft, runner.results, question)) == {4}
    assert judge(draft, runner.results, "Which agent did they pick?").passed
    assert judge(draft, runner.results, "What map did Kite pick Jett on?").passed


@pytest.mark.parametrize(
    "phrase",
    ["double stack", "double-stack", "double-stacked", "double peek", "double-peek", "double swing", "double flash"],
)
def test_double_setup_words_do_not_claim_a_number(runner, phrase):
    assert check_option(f"Try a {phrase} on B.", runner.results).passed


@pytest.mark.parametrize("pronoun", ["they", "we", "you"])
def test_all_players_is_not_a_round_count(runner, pronoun):
    assert check_claim(f"In round 1 {pronoun} all stacked B.", runner.results).passed


def test_a_round_unit_can_precede_out_of(runner):
    assert check_claim("Kills were recorded in 1 round out of 2, only a few rounds.", runner.results).passed
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, 3))
    assert check_claim("They held B in 3 rounds out of 12.", results, "C1").passed


@pytest.mark.parametrize(
    ("word", "count", "wrong"),
    [
        ("not every round", 11, 12),
        ("not all rounds", 11, 0),
        ("not always", 5, 12),
        ("almost every round", 11, 12),
        ("nearly all rounds", 11, 5),
        ("almost always", 11, 0),
        ("all but one round", 11, 10),
    ],
)
def test_partial_counts_need_the_right_count(runner, word, count, wrong):
    over = sample((OPEN, 12))
    results = count_results(runner, over, count_row(over, count), count_row(over, wrong))
    assert check_claim(f"They held B {word}, {count} of 12.", results, "C1").passed
    assert rules(check_claim(f"They held B {word}, {wrong} of 12.", results, "C1")) == {1}


def test_not_every_round_can_describe_a_small_sample(runner):
    assert check_claim("Kills were not recorded in every round: 1 of 2, only a few rounds.", runner.results).passed


def test_incomplete_row_sample_falls_back_to_the_result_sample(runner):
    over = sample((OPEN, 2))
    detail = {"row": {"count": 1, "out_of": 2, "sample": {"game_ids": [OPEN]}}}
    results = count_results(runner, over, detail=detail)
    assert check_claim("They held B in 1 of 2 rounds, only a few rounds.", results, "C1").passed


@pytest.mark.parametrize("word", ["a-", "a'"])
def test_compound_punctuation_chains_are_checked_quickly(runner, word):
    # 40,000 characters take a fraction of a second when each pattern scans the chain once, and many seconds when one
    # backtracks over it.
    start = process_time()
    check_claim(word * 20_000, runner.results, "R1")
    assert process_time() - start < 2


@pytest.fixture
def ability_claim(runner):
    selected = next(result for result in runner.results if isinstance(result, RoundSet))
    result = runner.run("ability_use", round_set=selected.name)
    refs = [RoundRef(game_id=OPEN, round_number=number) for number in range(1, 13)]
    sample = Sample(rounds=refs, game_ids=[])
    rounds = [RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=19.5) for ref in refs[:5]]
    evidence = result.rows[0].model_copy(
        update={
            "names": ["Killjoy", "Turret", "B Site", "B Main"],
            "subject": "Killjoy",
            "agent": "Killjoy",
            "ability": "Turret",
            "area": "B Site",
            "facing": "B Main",
            "count": 5,
            "out_of": 12,
            "label": "Killjoy, Turret, from B Site, facing B Main",
            "time_text": "between 0:05 and 0:20 after the barriers dropped in 3 of 4 timed uses",
            "rounds": rounds,
            "sample": sample,
        }
    )
    result = result.model_copy(update={"rows": [evidence], "sample": sample})
    selected = selected.model_copy(update={"side": "defender", "buy_level": "eco"})
    results = [
        selected if isinstance(item, RoundSet) else item
        for item in runner.results
        if getattr(item, "name", None) != result.name
    ]
    return results, result, evidence


@pytest.mark.parametrize(
    "text",
    [
        "Killjoy used the Turret from B Site, facing B Main, in 5 of 12 defense rounds.",
        "On defense eco rounds, Killjoy used its Turret facing B Main from B Site in 5 of 12 rounds.",
        "In this game, on Ascent, Killjoy used her Turret in 5 of 12 defense eco rounds, in B Site, facing B Main.",
        "Killjoy used a Turret, facing B Main, at B Site, in 5 of 12 rounds against Team Liquid, including round 1.",
        "Killjoy used Turret from B Site facing B Main in 5 of 12 rounds, including round 1 and round 2.",
        "Killjoy (Kite) used Turret facing B Main, in 5 of 12 rounds, from B Site.",
        "Killjoy used Turret from B Site facing B Main, "
        "between 0:05 and 0:20 after the barriers dropped in 3 of 4 timed uses, in 5 of 12 rounds.",
    ],
)
def test_ability_claim_accepts_only_the_recorded_facts_in_either_order(ability_claim, text):
    results, result, row = ability_claim
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:2])]), [*results, result])
    assert verdict.passed, verdict.problems


@pytest.mark.parametrize(
    "text,reason",
    [
        ("Killjoy used Turret from B Main facing B Site in 5 of 12 rounds.", "from B Site"),
        ("Killjoy used Turret facing B Main in 5 of 12 rounds.", "Add 'from B Site'"),
        ("Killjoy used Turret from B Site in 5 of 12 rounds.", "Add 'facing B Main'"),
        ("Killjoy used Turret from B Site facing B Main in 6 of 12 rounds.", "count"),
        ("Killjoy used Turret from B Site facing B Main in 5 of 12 attack rounds.", "round set"),
        ("Killjoy (Fern) used Turret from B Site facing B Main in 5 of 12 rounds.", "brackets"),
        ("Killjoy didn't use Turret from B Site facing B Main in 5 of 12 rounds.", "'used' the ability"),
        ("Killjoy placed Turret from B Site facing B Main in 5 of 12 rounds.", "'used' the ability"),
        ("Killjoy not killed in every used Turret from B Site facing B Main in 5 of 12 rounds.", "'used' the ability"),
        ("Killjoy used Turret and Alarmbot from B Site facing B Main in 5 of 12 rounds.", "Keep only"),
        ("Killjoy used Turret from B Site facing B Main at 0:05 in 5 of 12 rounds.", "exact time text"),
        (
            "Killjoy used Turret from B Site facing B Main, "
            "between 0:05 and 0:20 after the barriers dropped in 2 of 4 timed uses, in 5 of 12 rounds.",
            "exact time text",
        ),
    ],
)
def test_ability_claim_rejects_the_wrong_role_count_caster_verb_or_time(ability_claim, text, reason):
    results, result, row = ability_claim
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
    assert not verdict.passed
    assert any(reason in problem.reason for problem in verdict.problems), verdict.problems


@pytest.mark.parametrize(
    "extra",
    [
        " and won those rounds",
        ", losing only twice",
        " which was placed on B Main",
        " and it landed nearby",
        " while watching B Main",
        " while holding a Vandal",
        " and used it 8 times",
        " and their other player was on B Main",
        " as bait for a rotation",
        " to lock down mid",
        " with 5 eliminations",
        " per game",
        " against Cloud9",
        " after the plant",
        ". This secured the site",
        ". Round 1",
        "! Including round 1",
        "; only a few rounds",
    ],
)
def test_ability_claim_whitelist_rejects_extra_words_after_a_true_count(ability_claim, extra):
    results, result, row = ability_claim
    text = f"Killjoy used Turret from B Site facing B Main in 5 of 12 rounds{extra}."
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
    (problem,) = verdict.problems
    assert problem.rule == 1
    assert "For example, 'Killjoy used Turret from B Site, facing B Main," in problem.reason


def test_every_catalog_ability_is_read_as_a_name_in_a_true_claim(ability_claim):
    import json

    from scouter.abilities import ability_name
    from scouter.places import MAP_DATA

    results, result, row = ability_claim
    for agent in json.loads(MAP_DATA.read_text())["agents"]:
        for item in agent["abilities"]:
            ability = ability_name(agent["id"], item["name"])
            label = f"{agent['name']}, {ability}, from Mid Link, facing A Garden"
            evidence = row.model_copy(
                update={
                    "names": [agent["name"], ability, "Mid Link", "A Garden"],
                    "ability": ability,
                    "label": label,
                    "area": "Mid Link",
                    "facing": "A Garden",
                }
            )
            count = result.model_copy(update={"rows": [evidence]})
            text = f"{agent['name']} used the {ability} from Mid Link, facing A Garden, in 5 of 12 defense rounds."
            draft = Draft(claims=[Claim(text=text, result=count.name, rounds=row.rounds[:1])])
            verdict = judge(draft, [*results, count])
            assert verdict.passed, (label, verdict.problems)


def test_ability_claim_requires_the_counted_part_and_handles_a_zero(ability_claim):
    results, result, row = ability_claim
    row = row.model_copy(update={"count": 0, "rounds": []})
    count = result.model_copy(update={"rows": [row], "part": "after_plant"})
    where = "Killjoy used Turret from B Site facing B Main in 0 of 12 rounds"
    ref = RoundMention(game_id=OPEN, round_number=1)
    for words, passes in (
        (f"After the plant, {where}.", True),
        (f"{where}.", False),
        (f"{where} before the plant.", False),
        (f"{where} after the plant, including round 1.", False),
        # "Not used in 0 of 12 rounds" says the opposite of the count.
        (f"After the plant, {where.replace('used', 'did not use')}.", False),
        (f"After the plant, {where.replace('used', 'never used')}.", False),
    ):
        draft = Draft(claims=[Claim(text=words, result=count.name, rounds=[ref])])
        verdict = judge(draft, [*results, count])
        assert verdict.passed == passes, verdict.problems


def test_ability_claim_multi_game_scope_and_opponent_split():
    from test_harness_abilities import _two_games
    from test_harness_count import find_rounds

    runner = _two_games("reserve", "Jett")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    result = runner.run("ability_use", round_set=selected.name, ability="Cloudburst")
    (row,) = [row for row in result.rows if row.agent == "Jett"]
    assert (row.count, row.out_of) == (2, 2)
    full = "Jett used Cloudburst in 2 of 2 attack pistol rounds"
    one = "Jett used Cloudburst in 1 of 1 attack pistol round"
    for text, refs, rule in (
        (f"{full} across 2 games. Only a few rounds.", row.rounds, None),
        (f"{full}. Only a few rounds.", row.rounds, 3),
        (f"{full} across 2 games. Only a few rounds.", row.rounds[:1], 15),
        (f"{full} across 2 games against Team Liquid. Only a few rounds.", row.rounds, 15),
        (f"{one} against Team Liquid. Only a few rounds.", row.rounds[:1], None),
        (f"{one} against Team Liquid (id invented). Only a few rounds.", row.rounds[:1], 1),
        (f"{full.replace('Jett', 'Jett (Kite)')} across 2 games. Only a few rounds.", row.rounds, 1),
        (f"{one.replace('Jett', 'Jett (Kite)')} against Team Liquid. Only a few rounds.", row.rounds[:1], None),
    ):
        draft = Draft(claims=[Claim(text=text, result=result.name, rounds=refs)])
        verdict = judge(draft, runner.results)
        if rule is None:
            assert verdict.passed, (text, verdict.problems)
        else:
            assert rule in {problem.rule for problem in verdict.problems}, (text, verdict.problems)


def test_ability_claim_can_name_the_date_or_the_other_games_it_counts(ability_claim):
    results, result, row = ability_claim
    result = result.model_copy(
        update={"games": [label.model_copy(update={"date": date(2026, 11, 14)}) for label in result.games]}
    )
    where = "Killjoy used Turret from B Site facing B Main in 5 of 12 rounds"
    for text, rule in (
        (f"On 14 Nov, {where}.", None),
        (f"{where} on 14 Nov.", None),
        (f"On 15 Nov, {where}.", 1),
        (f"In their other games, {where}.", 15),
    ):
        draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])])
        verdict = judge(draft, [result, *results])
        assert {problem.rule for problem in verdict.problems} == ({rule} if rule else set()), (text, verdict.problems)


@pytest.mark.parametrize("side", ["attacker", "defender"])
@pytest.mark.parametrize(
    "scope,says",
    [
        ("On attack", "attacker"),
        ("On the offense", "attacker"),
        ("On attacking rounds", "attacker"),
        ("On offensive eco rounds", "attacker"),
        ("On defence", "defender"),
        ("On the defense", "defender"),
        ("In defending rounds", "defender"),
        # Not read as a side, so turned down whichever side was counted.
        ("On the offensive", None),
        ("On attacking", None),
        ("On the defensive", None),
        ("On defending", None),
    ],
)
def test_ability_claim_side_is_the_side_counted(ability_claim, side, scope, says):
    results, result, row = ability_claim
    results = [
        item.model_copy(update={"side": side}) if isinstance(item, RoundSet) and item.name == result.round_set else item
        for item in results
    ]
    text = f"{scope}, Killjoy used Turret from B Site facing B Main in 5 of 12 rounds."
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
    assert verdict.passed == (says == side), verdict.problems


def test_ability_claim_other_games_takes_no_word_about_which_games():
    from test_harness_abilities import SECOND, _two_games
    from test_harness_count import find_rounds

    runner = _two_games("reserve", "Jett")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    result = runner.run("ability_use", round_set=selected.name, ability="Cloudburst")
    split = next(split for split in result.by_game if split.game.game_id == SECOND)
    rounds = split.rows[0].rounds
    for scope, passes in (
        ("in their other games", True),
        ("in previous matches", True),
        ("in their other lost games", False),
        ("in their past Bind games", False),
        ("in their past Team Liquid games", False),
        ("in their earlier defense games", False),
    ):
        text = f"Jett used Cloudburst in 1 of 1 attack pistol round {scope}. Only a few rounds."
        verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=rounds)]), runner.results)
        assert verdict.passed == passes, (text, verdict.problems)


@pytest.mark.parametrize("tool", ["ability_use", "position_heat"])
def test_a_count_cites_no_round_from_a_game_it_found_nothing_in(tool):
    from test_harness_abilities import SECOND, _two_games
    from test_harness_count import find_rounds

    runner = _two_games("reserve", "Jett")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    if tool == "ability_use":
        result = runner.run(tool, round_set=selected.name, ability="Cloudburst")
        text = "Jett used Cloudburst in {} of 2 attack pistol rounds across 2 games. Only a few rounds."
    else:
        result = runner.run(tool, round_set=selected.name, area="B Site")
        text = "Cloud9 was recorded in B Site in {} of 2 attack pistol rounds across 2 games. Only a few rounds."
    here, there = (RoundMention(game_id=game_id, round_number=1) for game_id in (OPEN, SECOND))
    for found, refs, rules in (
        ([here], [here], set()),
        ([here, there], [here], {15}),
        ([], [here, there], set()),
        ([], [here], set()),
    ):
        row = result.rows[0].model_copy(update={"count": len(found), "rounds": found})
        count = result.model_copy(update={"rows": [row], "by_game": [], "by_opponent": []})
        draft = Draft(claims=[Claim(text=text.format(len(found)), result=count.name, rounds=refs)])
        verdict = judge(draft, [item for item in runner.results if item is not result] + [count])
        assert {problem.rule for problem in verdict.problems} == rules, verdict.problems


def test_ability_claim_names_the_date_map_and_opponents_of_every_game():
    from test_harness_abilities import SECOND, _two_games
    from test_harness_count import find_rounds

    runner = _two_games("reserve", "Jett", "Bind")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    result = runner.run("ability_use", round_set=selected.name, ability="Cloudburst")

    def dated(item):
        if not (games := getattr(item, "games", None)):
            return item
        labels = [getattr(game, "label", game) for game in games]
        labels = [g.model_copy(update={"date": date(2026, 11, 15 if g.game_id == SECOND else 14)}) for g in labels]
        if hasattr(games[0], "label"):
            labels = [game.model_copy(update={"label": label}) for game, label in zip(games, labels, strict=True)]
        return item.model_copy(update={"games": labels})

    # Both teams played Jett in each game, with another player on the counted team.
    (row,) = [row for row in result.rows if row.agent == "Jett"]
    plain = dated(result)
    shared = plain.model_copy(update={"rows": [row.model_copy(update={"on_both_teams": True})]})
    others = [dated(item) for item in runner.results if item is not result]
    total = "Jett used Cloudburst in 2 of 2 attack pistol rounds across 2 games{}. Only a few rounds."
    one = "Jett used Cloudburst in 1 of 1 attack pistol round{}. Only a few rounds."
    for text, count, refs, passes in (
        (total.format(""), plain, row.rounds, True),
        (total.format(" on 14 Nov"), plain, row.rounds, False),
        (total.format(" on Ascent"), plain, row.rounds, False),
        (one.format(" on Ascent on 14 Nov"), plain, row.rounds[:1], True),
        (one.format(" on Bind on 15 Nov"), plain, row.rounds[1:], True),
        (one.format(" on Bind on 14 Nov"), plain, row.rounds[1:], False),
        (total.format(""), shared, row.rounds, False),
        (total.format(" against Team Liquid"), shared, row.rounds, False),
        (total.format(" against Team Liquid and Invented opponent"), shared, row.rounds, True),
        (total.format(", against Invented opponent, and Team Liquid"), shared, row.rounds, True),
    ):
        verdict = judge(Draft(claims=[Claim(text=text, result=count.name, rounds=refs)]), [*others, count])
        assert verdict.passed == passes, (text, verdict.problems)


def test_ability_claim_can_give_an_opponents_numeric_id():
    from test_harness_abilities import _two_games
    from test_harness_count import find_rounds

    runner = _two_games("reserve", "Jett")
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    result = runner.run("ability_use", round_set=selected.name)
    splits = [
        split.model_copy(update={"opponent": f"{split.opponent} (id {number})"})
        for number, split in zip(("27", "27.5"), result.by_opponent, strict=True)
    ]
    count = result.model_copy(update={"by_opponent": splits})
    others = [item for item in runner.results if item is not result]
    row_refs = result.rows[0].rounds[:1]
    for split in splits:
        text = f"Jett used Cloudburst in 1 of 1 attack pistol round against {split.opponent}. Only a few rounds."
        draft = Draft(claims=[Claim(text=text, result=count.name, rounds=split.rows[0].rounds)])
        verdict = judge(draft, [*others, count])
        assert verdict.passed, (text, verdict.problems)
        # Only as an opponent's id. Anywhere else it is a number like any other.
        draft = Draft(claims=[Claim(text="Cloud9 attacked in round 1 (id 27).", result=selected.name, rounds=row_refs)])
        assert not judge(draft, [*others, count]).passed


def test_ability_claim_on_the_other_team_says_that_teams_side(ability_claim):
    # The round set has Cloud9's defense rounds, so Team Liquid was on attack in them.
    results, result, row = ability_claim
    result = result.model_copy(update={"team_names": ["Team Liquid"]})
    for scope, passes in (("On attack", True), ("On defense", False)):
        text = f"{scope}, Killjoy used Turret from B Site facing B Main in 5 of 12 rounds."
        draft = Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])])
        verdict = judge(draft, [*results, result])
        assert verdict.passed == passes, verdict.problems


@pytest.mark.parametrize(
    "tool,filters,said",
    [
        ("ability_use", {"ability": "Slow Orb"}, "used"),
        ("position_heat", {}, "was recorded in"),
        ("count_kills", {"kind": "deaths", "area": "B Main"}, "died in"),
    ],
)
def test_a_count_of_the_other_team_cannot_say_what_the_round_sets_team_bought(runner, tool, filters, said):
    games = next(result for result in runner.results if isinstance(result, GameSet))
    selected = runner.run("find_rounds", game_set=games.name, team="blue", buy_level="eco")
    result = runner.run(tool, round_set=selected.name, team="red", **filters)
    row = result.rows[0]
    for words, passes in (("round", True), ("eco round", False)):
        text = f"{row.names[0]} {said} {row.names[1]} in {row.count} of {row.out_of} {words}. Only a few rounds."
        cited = row.rounds[:1] or row.sample.rounds[:1]
        draft = Draft(
            claims=[
                Claim(
                    text=text,
                    result=result.name,
                    rounds=[RoundMention(game_id=ref.game_id, round_number=ref.round_number) for ref in cited],
                )
            ]
        )
        verdict = judge(draft, runner.results)
        assert verdict.passed == passes, (text, verdict.problems)
    assert [(p.rule, p.reason) for p in verdict.problems] == [
        (14, "Remove 'eco': it says what Cloud9 bought, not the team this counts.")
    ]


@pytest.mark.parametrize("twin,passes", [("Kite", False), (" kite ", False), ("Orrin", True), (None, True)])
def test_ability_claim_cannot_use_a_name_two_players_share(ability_claim, twin, passes):
    # The count can be of one of them alone, so the other has no row in it.
    results, result, row = ability_claim
    player = next(member for member in result.game_players if member.player_name == "Kite")
    row = row.model_copy(update={"names": ["Kite", *row.names[1:]], "player_id": player.player_id})
    other = player.model_copy(update={"player_id": "other", "player_name": twin})
    result = result.model_copy(update={"rows": [row], "game_players": [*result.game_players, other]})
    text = "Kite used Turret from B Site facing B Main in 5 of 12 rounds."
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
    assert verdict.passed == passes, verdict.problems
    if not passes:
        assert [(problem.rule, problem.reason) for problem in verdict.problems] == [
            (1, "Two players of these games share a name, so a claim can't say whose count it is. Use another count.")
        ]


def test_ability_claim_cannot_use_a_name_two_players_with_no_agent_share():
    detail, data = sample_source().read_game(OPEN)

    def add_wrens(timeline):
        kite = timeline.players[0]
        wrens = [kite.model_copy(update={"player_id": pid, "name": "Wren", "agent": None}) for pid in ("p1", "p2")]
        casts = [event for event in timeline.events if isinstance(event, Cast)]
        used = [cast.model_copy(update={"player_id": "p1"}) for cast in casts]
        return timeline.model_copy(update={"players": [*timeline.players, *wrens], "events": [*timeline.events, *used]})

    runner = variant_runner(detail, {number: EditedRound(record, add_wrens) for number, record in data.items()})
    runner.run("check_coverage", team="blue")
    result = runner.run("ability_use", round_set=find_rounds(runner).name, ability="Cloudburst")
    wrens = [row for row in result.rows if row.subject == "Wren"]
    assert {row.player_id for row in wrens} == {"p1", "p2"}
    (used,) = [row for row in wrens if row.count is not None]
    assert (used.player_id, used.count, used.out_of) == ("p1", 1, 1)
    text = "Wren used Cloudburst in 1 of 1 round. Only a few rounds."
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=used.rounds)]), runner.results)
    (problem,) = verdict.problems
    assert "share a name" in problem.reason


def test_a_shared_name_in_brackets_does_not_say_whose_agent_it_is(ability_claim):
    results, result, row = ability_claim
    player = next(member for member in result.game_players if member.player_name == "Kite")
    twin = player.model_copy(update={"player_id": "other", "team_id": "red"})
    result = result.model_copy(
        update={
            "rows": [row.model_copy(update={"on_both_teams": True})],
            "game_players": [*result.game_players, twin],
        }
    )
    where = "used Turret from B Site facing B Main in 5 of 12 rounds"
    for text, reason in (
        (f"Killjoy (Kite) {where}.", "share the name in brackets, so name the opponent instead."),
        (f"Killjoy {where}.", "Both teams played Killjoy, so name the opponent."),
        (f"Killjoy {where} against Team Liquid.", None),
    ):
        verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
        assert verdict.passed == (reason is None), verdict.problems
        if reason:
            (problem,) = verdict.problems
            assert problem.reason.endswith(reason)


def test_ability_claim_says_whose_agent_when_both_teams_played_it(ability_claim):
    results, result, row = ability_claim
    where = "used Turret from B Site facing B Main in 5 of 12 rounds"
    for shared, text, passes in (
        (False, f"Killjoy {where}.", True),
        (True, f"Killjoy {where}.", False),
        (True, f"Killjoy (Kite) {where}.", True),
        (True, f"Killjoy {where} against Team Liquid.", True),
    ):
        count = result.model_copy(update={"rows": [row.model_copy(update={"on_both_teams": shared})]})
        verdict = judge(Draft(claims=[Claim(text=text, result=count.name, rounds=row.rounds[:1])]), [*results, count])
        assert verdict.passed == passes, verdict.problems
        if not passes:
            (problem,) = verdict.problems
            assert "Both teams played Killjoy" in problem.reason
            assert "For example, 'Killjoy (Kite) used Turret" in problem.reason


def test_ability_claim_needs_a_nameable_row(ability_claim):
    results, result, row = ability_claim
    result = result.model_copy(update={"rows": [row.model_copy(update={"names": [], "ability": None})]})
    text = "Killjoy used Turret from B Site facing B Main in 5 of 12 rounds."
    verdict = judge(Draft(claims=[Claim(text=text, result=result.name, rounds=row.rounds[:1])]), [*results, result])
    (problem,) = verdict.problems
    assert problem.rule == 1
    assert "no ability count" in problem.reason


@pytest.fixture
def ability_order_claims():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("kite", "updraft", 4), ("kite", "cloudburst", 5), ("kite", "updraft", 6)])
    data[2] = edited_casts(data[2], [("kite", "cloudburst", 5), ("kite", "updraft", 6)])
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner)
    result = runner.run("ability_order", round_set=selected.name, part="before_plant", **PAIR)
    return runner.results, result


@pytest.mark.parametrize(
    "sentence",
    [
        "In this game, on Ascent, Cloud9 used Jett's Cloudburst and Jett's Updraft within 5 seconds of each other "
        "before the plant in 2 of 2 rounds, including round 1.",
        "On 2026-01-01, Cloud9 used Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other "
        "in 2 of 2 rounds before the plant against Team Liquid.",
        "Cloud9 used Jett's Updraft, then Jett's Cloudburst within 5 seconds of each other before the plant "
        "in 1 of 2 rounds.",
    ],
)
def test_ability_order_fixed_sentence_accepts_each_row_and_its_scope(ability_order_claims, sentence):
    results, result = ability_order_claims
    verdict = check_claim(f"{sentence} Only a few rounds.", results, result.name)
    assert verdict.passed, [(p.rule, p.reason) for p in verdict.problems]


@pytest.mark.parametrize(
    "phrase,who,number,extra",
    [
        ("Jett's Updraft, then Jett's Cloudburst within 5 seconds of each other", "Cloud9", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other", "Cloud9", 1, ""),
        ("Jett's Cloudburst and Jett's Updraft within 5 seconds of each other", "Cloud9", 1, ""),
        ("Jett's Updraft and Jett's Cloudburst within 5 seconds of each other", "Cloud9", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft within 6 seconds of each other", "Cloud9", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft", "Cloud9", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds", "Cloud9", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other", "Team Liquid", 2, ""),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other", "Cloud9", 2, " as planned"),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other", "Cloud9", 2, " from B Main"),
        ("Jett's Cloudburst, then Jett's Updraft within 5 seconds of each other", "Cloud9", 2, " at 0:05"),
    ],
)
def test_ability_order_refuses_changed_row_details(ability_order_claims, phrase, who, number, extra):
    results, result = ability_order_claims
    text = f"{who} used {phrase} before the plant in {number} of 2 rounds{extra}. Only a few rounds."
    verdict = check_claim(text, results, result.name)
    assert 1 in rules(verdict)
    assert any("For example, 'Cloud9 used Jett's" in p.reason for p in verdict.problems)


def test_ability_order_refuses_a_name_two_players_share():
    def add_wrens(players):
        return [
            *players,
            *(
                players[0].model_copy(update={"player_id": pid, "name": "Wren", "agent": None, "abilities": []})
                for pid in ("p1", "p2")
            ),
        ]

    detail, data = drill()
    inventory = {"kite", "fern", "p1", "p2"}
    uses = {1: [("p1", "cloudburst", 4), ("p1", "updraft", 5)], 2: [("p2", "cloudburst", 4), ("p2", "updraft", 30)]}
    data = {
        number: edited_casts(replace(game, reported_inventory=inventory), uses[number], players=add_wrens)
        for number, game in data.items()
    }
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    result = runner.run("ability_order", round_set=find_rounds(runner).name, **PAIR)
    phrase = "Wren's Cloudburst and Wren's Updraft within 5 seconds of each other"
    for number in (0, 1):
        verdict = check_claim(
            f"Cloud9 used {phrase} in {number} of 2 rounds. Only a few rounds.", runner.results, result.name
        )
        assert any("share a name" in problem.reason for problem in verdict.problems), verdict.problems


def test_ability_order_uses_the_side_of_the_team_counted():
    detail, data = drill()
    data[1] = edited_casts(data[1], [("fern", "slow-orb", 4), ("fern", "healing-orb", 5)])
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack")
    result = runner.run("ability_order", round_set=selected.name, team="red")
    sentence = f"Team Liquid used {result.rows[0].names[1]} in 1 of 1 defense round. Only a few rounds."
    verdict = check_claim(sentence, runner.results, result.name)
    assert verdict.passed, [(p.rule, p.reason) for p in verdict.problems]
    assert 14 in rules(check_claim(sentence.replace("defense", "attack"), runner.results, result.name))


@pytest.fixture
def spike_claims():
    detail, data = spike_drill()
    one = data[1]
    data[1] = edit_spikes(one, spike(one), spike(one, DEFUSE, player="fern", seconds=60))
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack")
    team = runner.run("spike", round_set=selected.name, action="plant")
    player = runner.run("spike", round_set=selected.name, action="plant", player="Kite", area="B Site")
    defense = runner.run("spike", round_set=selected.name, action="defuse", team="red")
    return runner, team, player, defense


@pytest.mark.parametrize(
    "idx,sentence",
    [
        (1, "On Ascent, Cloud9 planted the spike in 1 of 1 attack round, including round 1 against Team Liquid."),
        (
            2,
            "In this game, Kite planted the spike at B Site, at 0:45 after the barriers dropped in 1 of 1 "
            "timed plant, in 1 of 1 round.",
        ),
        (3, "On 2026-01-01, Team Liquid defused the spike in 1 of 1 defense round with a plant against Cloud9."),
    ],
)
def test_spike_claim_accepts_the_cited_row_and_scope(spike_claims, idx, sentence):
    runner, *_ = spike_claims
    result = spike_claims[idx]
    verdict = check_claim(f"{sentence} Only a few rounds.", runner.results, result.name)
    assert verdict.passed, [(problem.rule, problem.reason) for problem in verdict.problems]


@pytest.mark.parametrize(
    "idx,sentence",
    [
        (1, "Cloud9 planted the spike in 0 of 1 attack round."),
        (1, "Cloud9 defused the spike in 1 of 1 attack round."),
        (1, "Cloud9 planted the spike in 1 of 1 attack round with a plant."),
        (1, "Cloud9 planted the spike in 1 of 1 attack round to win the round."),
        (1, "Cloud9 planted the spike in 1 of 1 attack round and won."),
        (1, "Cloud9 planted the spike on purpose in 1 of 1 attack round."),
        (1, "Cloud9 (Kite) planted the spike in 1 of 1 attack round."),
        (1, "Cloud9 planted the spike before the plant in 1 of 1 attack round."),
        (2, "Fern planted the spike at B Site in 1 of 1 round."),
        (2, "Kite planted the spike at A Site in 1 of 1 round."),
        (2, "Kite planted the spike at B Site, facing Mid, in 1 of 1 round."),
        (
            2,
            "Kite planted the spike at B Site at 0:46 after the barriers dropped in 1 of 1 timed plant, "
            "in 1 of 1 round.",
        ),
        (3, "Team Liquid defused the spike in 1 of 1 attack round with a plant."),
        (3, "Team Liquid defused the spike in 1 of 1 defense round."),
        (3, "Team Liquid defused the spike in 1 of 1 defense round against Cloud9 with a plant."),
        (2, "Kite planted the spike in 1 of 1 round at B Site."),
    ],
)
def test_spike_claim_rejects_changed_details(spike_claims, idx, sentence):
    runner, *_ = spike_claims
    verdict = check_claim(f"{sentence} Only a few rounds.", runner.results, spike_claims[idx].name)
    assert not verdict.passed


def test_the_place_of_a_defuse_is_never_read_as_the_place_of_the_plant(spike_claims):
    runner, _, _, defense = spike_claims
    place = runner.run("spike", round_set=defense.round_set, action="defuse", team="red", split_by="area").rows[0]
    result = runner.run("spike", round_set=defense.round_set, action="defuse", team="red", area=place.area)
    before = f"Team Liquid defused the spike at {place.area} in 1 of 1 defense round with a plant."
    after = f"Team Liquid defused the spike in 1 of 1 defense round with a plant at {place.area}."
    assert check_claim(f"{before} Only a few rounds.", runner.results, result.name).passed
    verdict = check_claim(f"{after} Only a few rounds.", runner.results, result.name)
    assert not verdict.passed
    assert any("before the count" in problem.reason for problem in verdict.problems)


def test_spike_claim_cannot_use_the_other_teams_buy_level():
    detail, data = spike_drill()
    one = data[1]
    data[1] = edit_spikes(one, spike(one), spike(one, DEFUSE, player="fern", seconds=60))
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack")
    selected.buy_level = "full buy"
    result = runner.run("spike", round_set=selected.name, action="defuse", team="red")
    verdict = check_claim(
        "Team Liquid defused the spike in 1 of 1 defense full buy round with a plant. Only a few rounds.",
        runner.results,
        result.name,
    )
    assert 14 in rules(verdict)


def test_spike_claim_cannot_use_a_name_two_players_share(spike_claims):
    # Only the one who planted has a row.
    runner, _, player, _ = spike_claims
    text = "Kite planted the spike at B Site in 1 of 1 round. Only a few rounds."
    assert check_claim(text, runner.results, player.name).passed
    planter = next(member for member in player.game_players if member.player_name == "Kite")
    player.game_players.append(planter.model_copy(update={"player_id": "other-kite"}))
    verdict = check_claim(text, runner.results, player.name)
    assert any("share a name" in problem.reason for problem in verdict.problems)


class NamelessKite(EditedRound):
    """An invented round where nothing gives Kite's name: not its timeline, nor the observations the Heatmap reads."""

    def __init__(self, data):
        super().__init__(data, lambda timeline: timeline.model_copy(update={"players": self._blank(timeline.players)}))

    @staticmethod
    def _blank(people):
        return [p.model_copy(update={"name": None}) if p.player_id == "kite" else p for p in people]

    def replay(self):
        return ((self._blank(samples), event) for samples, event in self._data.replay())


@pytest.mark.parametrize(
    "tool,filters,label,said",
    [
        ("duels", {}, "Fern against Unknown player", "{} won 1 of 1 fight against Fern in 1 of 2 rounds."),
        ("position_heat", {"player": "kite"}, "Unknown player, ", "{} was recorded in B Main in 1 of 2 rounds."),
        ("ability_use", {"player": "kite"}, "Unknown player, Cloudburst", "{} used Cloudburst in 1 of 2 rounds."),
    ],
)
def test_no_claim_can_use_the_count_of_a_player_with_no_recorded_name(tool, filters, label, said):
    detail, data = drill()
    runner = variant_runner(detail, {number: NamelessKite(info) for number, info in data.items()})
    runner.run("check_coverage", team="blue")
    result = runner.run(tool, round_set=find_rounds(runner).name, **filters)
    assert result.rows and all(row.label.startswith(label) and row.names == [] for row in result.rows)
    assert "kite" not in result.definition
    for name in ("Unknown player", "Kite", "kite", "Cloud9"):
        verdict = check_claim(f"{said.format(name)} Only a few rounds.", runner.results, result.name)
        assert 1 in rules(verdict), name


@pytest.fixture
def weapon_claims():
    detail, data = spike_drill()
    one = loadouts(data[1], {"kite": ["Operator"]})
    data[1] = edit_kills(one, kill(one))
    runner = variant_runner(detail, data)
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack")
    had = runner.run("weapon_use", round_set=selected.name, action="had", gun="Operator")
    killed = runner.run("weapon_use", round_set=selected.name, action="kill", player="Kite", gun="Operator")
    return runner, had, killed


@pytest.mark.parametrize(
    "idx,sentence",
    [
        (1, "Cloud9 had an Operator at the end of the buy phase in 1 of 1 attack round."),
        (2, "Kite got a kill with an Operator in 1 of 1 attack round."),
    ],
)
def test_weapon_claim_accepts_the_cited_weapon_action_and_count(weapon_claims, idx, sentence):
    runner, *_ = weapon_claims
    verdict = check_claim(f"{sentence} Only a few rounds.", runner.results, weapon_claims[idx].name)
    assert verdict.passed, [(problem.rule, problem.reason) for problem in verdict.problems]


@pytest.mark.parametrize(
    "idx,sentence",
    [
        (1, "Cloud9 bought an Operator in 1 of 1 attack round."),
        (2, "Kite got a kill with a Vandal in 1 of 1 attack round."),
        (2, "Kite got a kill with a Operator in 1 of 1 attack round."),
        (2, "Kite (Sova) got a kill with an Operator in 1 of 1 attack round."),
        (2, "Kite got a kill with an Operator in 0 of 1 attack round."),
        (2, "Kite got a kill with an Operator in 1 of 1 defense round."),
        (2, "Kite got a kill with an Operator at B Site in 1 of 1 attack round."),
        (2, "Kite got a kill with an Operator at 0:20 in 1 of 1 attack round."),
        (2, "Kite got a kill with an Operator in 1 of 1 attack round with a plant."),
    ],
)
def test_weapon_claim_rejects_changed_details(weapon_claims, idx, sentence):
    runner, *_ = weapon_claims
    verdict = check_claim(f"{sentence} Only a few rounds.", runner.results, weapon_claims[idx].name)
    assert not verdict.passed
    assert all("spike" not in problem.reason for problem in verdict.problems)


def test_economy_claim_cannot_add_a_named_gun(weapon_claims):
    runner, had, _ = weapon_claims
    result = runner.run("economy", round_set=had.round_set)
    allowed = "Cloud9 had a pistol round in 1 of 1 attack round. Only a few rounds."
    verdict = check_claim(allowed, runner.results, result.name)
    assert verdict.passed
    verdict = check_claim(allowed.replace("pistol round", "pistol round with an Operator"), runner.results, result.name)
    assert not verdict.passed
    assert any("Use weapon_use" in problem.reason for problem in verdict.problems)


@pytest.mark.parametrize(
    "gun", ["Vandals", "Ops", "an Operator-equipped player", "a saved-Vandal loadout", "a Vandal's help"]
)
def test_economy_claim_cannot_add_a_gun_in_another_form(weapon_claims, gun):
    runner, had, _ = weapon_claims
    result = runner.run("economy", round_set=had.round_set)
    sentence = f"Cloud9 had a pistol round with {gun} in 1 of 1 attack round. Only a few rounds."
    verdict = check_claim(sentence, runner.results, result.name)
    assert any("Use weapon_use" in problem.reason for problem in verdict.problems)


def test_weapon_claim_is_corrected_with_the_gun_it_names():
    detail, data = spike_drill()
    data[1] = loadouts(data[1], {"kite": ["Ghost", "Operator"]})
    runner = variant_runner(detail, data)
    result = runner.run("weapon_use", round_set=find_rounds(runner, side="attack").name, action="had")
    for gun in ("a Ghost", "an Operator"):
        verdict = check_claim(f"Cloud9 had {gun} in 1 of 1 attack round.", runner.results, result.name)
        assert any(f"'Cloud9 had {gun} at the end of" in problem.reason for problem in verdict.problems)


def test_weapon_claim_names_a_renamed_team_and_its_side_as_the_open_game_does():
    runner = two_game_runner(new_opponent=False, second_names=("Cloud9 Old", "Team Liquid"))
    runner.run("check_coverage", team="blue")
    selected = find_rounds(runner, side="attack", pistol=True)
    result = runner.run("weapon_use", round_set=selected.name, action="had", gun="Operator")
    sample = [{"game_id": ref.game_id, "round_number": ref.round_number} for ref in result.sample.rounds]
    said = "{} had an Operator at the end of the buy phase in 0 of 2 {} rounds across 2 games. Only a few rounds."
    for name, side in (("Cloud9", "attack"), ("Cloud9", "defense"), ("Cloud9 Old", "defense")):
        verdict = check_claim(said.format(name, side), runner.results, result.name, rounds=sample)
        assert verdict.passed == ((name, side) == ("Cloud9", "attack")), (name, side)
