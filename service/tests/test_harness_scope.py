"""An answer has to be about the rounds its question names. All counts are from the invented match."""

import pytest

from scouter.catalog import sample_catalog
from scouter.harness.results import RoundSet
from scouter.harness.runner import ToolRunner
from scouter.harness.scope import (
    AskedRounds,
    asks_about_the_open_round,
    asks_to_get_past,
    asks_why_won_or_lost,
    buys_in,
    doer_in,
    sides_in,
    winner_in,
)
from scouter.harness.source import CatalogGameSource

GAME = "showmatch.1.ascent"
TEAMS = {"blue": "Cloud9", "sentinels": "Sentinels"}
THEM, US = {"team": "sentinels"}, {"team": "blue"}
DEFENSE, ATTACK, ECO = {"side": "defense"}, {"side": "attack"}, {"buy_level": "eco"}


@pytest.fixture(scope="module")
def counted():
    """The first row of a count over a round set, with that set."""
    runner = ToolRunner(CatalogGameSource(sample_catalog()), GAME, "blue")
    runner.run("find_games", game_id=GAME)

    def count(rounds, tool="count_kills", **args):
        # The app's own steps have no call limit.
        name = runner.prepare("find_rounds", game_set="G1", **rounds).name
        result = runner.prepare(tool, round_set=name, **({"kind": "deaths"} if tool == "count_kills" else {}) | args)
        return result.rows[0], next(item for item in runner.results if isinstance(item, RoundSet) and item.name == name)

    return count


@pytest.mark.parametrize(
    "question, counts, fits",
    [
        ("Where did Cloud9 die on defense?", [(THEM | DEFENSE, {})], False),
        ("Where did Cloud9 die on defense?", [(US | DEFENSE, {})], True),
        ("Where do we die on defense?", [(THEM | DEFENSE, {})], False),
        ("Where do they die on defense?", [(THEM | DEFENSE, {})], True),
        # Cloud9 counted in the rounds Sentinels defend is on attack.
        ("Where did Cloud9 die on defense?", [(THEM | DEFENSE, US)], False),
        ("Where did Cloud9 die on attack?", [(THEM | DEFENSE, US)], True),
        # What the other team did in the rounds the question names.
        ("What waits for us on attack?", [(THEM | DEFENSE, {})], True),
        ("Where did Juno die on attack?", [(THEM | DEFENSE, {"player": "Juno"})], False),
        ("Where did Juno die on defense?", [(THEM | DEFENSE, {"player": "Juno"})], True),
        ("Where do players die on defense?", [(US | DEFENSE, {})], True),
        ("Where do they die on defense?", [(THEM, {})], False),
        # Every defense round and an attack eco don't make a defense eco.
        ("Where do they die on defense ecos?", [(THEM | DEFENSE, {}), (THEM | ATTACK | ECO, {})], False),
        ("Where do they die on defense ecos?", [(THEM | DEFENSE | ECO, {})], True),
        # The other team's eco.
        ("Where do we die on eco rounds?", [(THEM | DEFENSE | ECO, US)], False),
        ("Where do they die on defense and on attack?", [(THEM | DEFENSE, {})], False),
        ("Where do they die on defense and on attack?", [(THEM | DEFENSE, {}), (THEM | ATTACK, {})], True),
        ("Where do they die on the pistol?", [(THEM | DEFENSE | {"pistol": True}, {})], True),
        ("Where do they die on non-pistol rounds?", [(THEM | DEFENSE | {"pistol": True}, {})], False),
        ("Where do they die on non-pistol rounds?", [(THEM | DEFENSE | {"pistol": False}, {})], True),
        ("Where do people die?", [(US | ATTACK, {})], True),
        # What one team did isn't answered with what the other did, even in the same rounds.
        ("Where do they die?", [(US | ATTACK, {})], False),
        ("Where did Sentinels get kills on defense?", [(US | ATTACK, {"kind": "kills"})], False),
        ("Where did Sentinels get kills on defense?", [(US | ATTACK, THEM | {"kind": "kills"})], True),
        ("Where did we keep dying on attack?", [(THEM | DEFENSE, {})], False),
        ("Where do we die in the rounds we lost?", [(US, {})], False),
        ("Where do we die in the rounds we lost?", [(US | {"winner": "team"}, {})], False),
        ("Where do we die in the rounds we lost?", [(US | {"winner": "opponent"}, {})], True),
        ("Where do we die in the rounds we lost?", [(THEM | {"winner": "team"}, US)], True),
    ],
)
def test_one_count_has_to_fit_the_team_side_and_buy_level_together(counted, question, counts, fits):
    asked = AskedRounds.of(question, TEAMS, "blue")
    rows = [counted(rounds, **args) for rounds, args in counts]
    assert (asked.not_covered(rows) is None) is fits


def test_an_economy_row_is_about_its_own_buy_level(counted):
    row, rounds = counted(THEM | DEFENSE, "economy")
    fits = AskedRounds.of(f"How often did they {row.buy_level} on defense?", TEAMS, "blue")
    assert fits.buys == [row.buy_level] and fits.not_covered([(row, rounds)]) is None


def test_the_reason_names_the_rounds(counted):
    asked = AskedRounds.of("What do Sentinels do on defense ecos and full buys?", TEAMS, "blue")
    reason = asked.not_covered([counted(THEM | DEFENSE)])
    assert reason.startswith("The question is about defense eco and full buy rounds for Sentinels, but")
    asked = AskedRounds.of("What happens in the rounds we lost?", TEAMS, "blue")
    assert asked.not_covered([counted(US)]).startswith("The question is about rounds for Cloud9 won by Sentinels, but")


@pytest.mark.parametrize(
    "question, levels",
    [
        ("Where are they on the defense pistol?", ["pistol"]),
        ("Where are they on non-pistol rounds?", ["non-pistol"]),
        ("What changes without the pistols?", ["non-pistol"]),
        ("Compare the pistol with non-pistol rounds.", ["pistol", "non-pistol"]),
        ("Can we force them off B?", []),
        # The next round, not the pistol or the eco itself.
        ("What do they buy the round after we won pistol?", []),
        ("What do they do after an eco?", []),
        ("Where do they stand after planting on eco rounds?", ["eco"]),
        ("Where did we die after the plant in pistol rounds?", ["pistol"]),
    ],
)
def test_buy_levels_in_a_question(question, levels):
    assert buys_in(question) == levels


@pytest.mark.parametrize(
    "question, doer",
    [
        ("Where did Sentinels get kills on defense?", "sentinels"),
        ("How often do they plant?", "sentinels"),
        ("Where did the Sentinels plant?", "sentinels"),
        ("Where do we keep dying?", "blue"),
        ("What do they usually buy after a pistol?", "sentinels"),
        ("How often did they get the first kill?", "sentinels"),
        ("Did we get a kill on B?", "blue"),
        ("Did they kill Kite on B?", None),
        ("Do they plant more than we do?", None),
        ("Do they plant at different sites from us?", None),
        ("Where did Sentinels get kills on defense against us? Show the different sites.", "sentinels"),
        # Both teams, or advice, which needs what the other team does.
        ("Where do we plant and where do they plant?", None),
        ("How do we stop them planting B?", None),
        ("How do we kill them on A?", None),
        ("What waits for us on attack?", None),
    ],
)
def test_whose_kills_or_plants_a_question_asks_for(question, doer):
    assert doer_in(question, TEAMS, "blue") == doer


@pytest.mark.parametrize(
    "question, sides",
    [
        ("Do they play A differently on attack and defense?", ["attacker", "defender"]),
        ("How does their defense compare to ours?", []),
        ("When we attack, how do they set up on defense?", ["defender"]),
    ],
)
def test_sides_in_a_question(question, sides):
    assert sides_in(question) == sides


@pytest.mark.parametrize(
    "question, winner",
    [
        ("Where did we get kills in the rounds we won on attack?", "blue"),
        ("What did they do in rounds that Sentinels lost?", "blue"),
        ("What did we buy in the rounds we didn't win?", "sentinels"),
        ("What changes in rounds they win?", "sentinels"),
        ("In the rounds we lost, where did they plant?", "sentinels"),
        ("In the rounds we won after losing pistol, where did we plant?", "blue"),
        ("Why did we lose?", None),
        ("What do they buy the round after we won pistol?", None),
        ("What do they do in the round after they lose?", None),
        ("Which rounds should we have won on defense?", None),
        ("Where were we in the rounds we lost the first duel?", None),
        ("Where do they stand in the last round?", None),
    ],
)
def test_who_won_the_rounds_in_a_question(question, winner):
    assert winner_in(question, TEAMS, "blue") == winner


@pytest.mark.parametrize(
    "question, about_it",
    [
        ("How do Sentinels play here in rounds like this?", True),
        ("Where are they now?", True),
        ("What did they buy this round?", True),
        ("What are they doing at this point?", True),
        ("How do we get onto B against their setup?", False),
        ("Now, how do we get onto B against their setup?", False),
        ("Now how do they hold B?", False),
        ("How do we get onto B now?", True),
        ("Right now, where are they?", True),
        # A side the question names is the one it asks about.
        ("Do they hold B Main like this on defense too?", False),
        ("Where do they set up on attack this round?", False),
        ("Where do they usually hold on defense?", False),
        ("How did they play this map?", False),
    ],
)
def test_words_that_point_at_the_open_round(question, about_it):
    assert asks_about_the_open_round(question) is about_it


@pytest.mark.parametrize(
    "question, past",
    [
        ("How do we get onto B against their setup?", True),
        ("Sentinels hold B like this, how do we get onto the site?", True),
        ("How do we break their B hold?", True),
        ("How do we get onto B when Juno holds it?", True),
        ("If they stack B, what's the best way into A?", True),
        ("What should we use before going into B?", True),
        ("Best way past A Main for us here?", True),
        ("Give me some options to take A.", True),
        ("What can we do to get past their Cypher trips?", True),
        ("How do we avoid their trips and get onto B?", True),
        ("Which of our agents can help us get into B?", True),
        ("How do we stop dying when we go into B?", True),
        ("Walk me through getting onto B.", True),
        ("How do we get past them on defense?", True),
        ("They hold B like this on defense, how do we get onto the site?", True),
        # Holding a place, or what they do.
        ("How do we hold B?", False),
        ("How do we stop them getting onto B?", False),
        ("How do we stop Juno getting through mid?", False),
        ("What do we do when they attack B?", False),
        ("How do we deal with their attack on B?", False),
        ("How do we survive a B rush?", False),
        ("What do we do against a fast A hit?", False),
        ("Sentinels attack B like this, what should we do?", False),
        ("How do Sentinels attack B?", False),
        ("How do we watch flank while we take B?", False),
        ("How do we take B back?", False),
        ("B retake options from here?", False),
        ("What do they do on eco rounds?", False),
        ("How do we beat Jett pushing into B Main?", False),
        ("What can we do against Juno getting onto B?", False),
        ("How does their Raze get onto site?", False),
        ("How do the enemy get into B site?", False),
        ("How do we shut down their fast hits onto B?", False),
        ("How do we block the way into B?", False),
        ("How can we cover both ways into B?", False),
        ("Where should our Cypher put trips to cover the way into B?", False),
        ("They break our tripwire and come straight through Hookah. How should we respond?", False),
        ("What do we do once we get onto B?", False),
        ("How do we take map control early on defense?", False),
        # Not a place.
        ("How do we get through the pistol round?", False),
        ("How do we break their economy?", False),
        ("How do we take better fights?", False),
    ],
)
def test_questions_about_us_getting_past_a_place(question, past):
    assert asks_to_get_past(question, ["Sentinels"]) is past


@pytest.mark.parametrize(
    "question, asks_why",
    [
        ("Why did we lose?", True),
        ("How come they won B so often?", True),
        ("What made us lose that round?", True),
        ("Why do we keep losing pistol rounds?", True),
        ("Why'd they beat us on B?", True),
        ("What's the reason we lost the game?", True),
        ("Why did we lose after the plant?", True),
        ("Why did we lose? We had more kills.", True),
        # A why that is asked itself, a when clause before the loss and a fight word after a when word still ask why.
        ("Why did we lose? Was it our economy?", True),
        ("Why did we lose? What went wrong?", True),
        ("How come when they force buy we lose?", True),
        ("Why, if we got more kills, did we lose?", True),
        ("Why did we lose after the trade?", True),
        ("Why did we lose despite winning more fights?", True),
        ("Why did we lose even with better trades?", True),
        ("How come even when they eco we lose?", True),
        ("How come even after we plant we lose?", True),
        ("Why is it when we plant we lose?", True),
        ("Why did we get more kills but still lose?", True),
        ("Why do we win the first duel but lose the round?", True),
        ("Tell me why we lost. Was it our economy?", True),
        ("Why did we lose... was it our economy?", True),
        ("What was the reason for the loss?", True),
        ("I don't see why we keep losing B.", True),
        # In doubt, a question is turned away: telling "rounds they lose" from "our eco rounds lose" needs more.
        ("Why do they save on rounds they lose?", True),
        ("Where did we get kills in the rounds we won on attack?", False),
        ("Who won more fights between Kite and Juno in this game?", False),
        ("Why does Killjoy put the Turret on B?", False),
        ("How do we win B?", False),
        ("Why won't they push B?", False),
        ("How come they won\u2019t retake B?", False),
        # Counts answer these: fights won, buys after a loss, and a question beside a remark on a loss.
        ("How come Kite won so many fights against Juno?", False),
        ("Why do we lose so many duels on A?", False),
        ("Why do we lose most of our duels on A?", False),
        ("Why do they save after they lose the pistol?", False),
        ("Why do they force buy when they lose the pistol?", False),
        ("Why do they always save after losing?", False),
        ("Why does our economy break when we lose the pistol?", False),
        ("How do they hold B? I don't see why we keep losing it.", False),
        ("How do they hold B? I don't see why we keep losing it", False),
        ("Why do they save every time they lose the pistol?", False),
        ("How come when we lose the pistol we save?", False),
        ("Why do they save after a loss?", False),
    ],
)
def test_questions_that_ask_why_a_round_was_won_or_lost(question, asks_why):
    assert asks_why_won_or_lost(question) is asks_why
