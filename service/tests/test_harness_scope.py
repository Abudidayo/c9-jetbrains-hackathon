"""An answer has to be about the rounds its question names. All counts are from the invented match."""

import pytest

from scouter.catalog import sample_catalog
from scouter.harness.results import RoundSet
from scouter.harness.runner import ToolRunner
from scouter.harness.scope import (
    AskedRounds,
    asks_about_first_kills,
    asks_about_the_open_round,
    asks_after_plant,
    asks_only_about_first_kills,
    asks_to_get_past,
    asks_why_won_or_lost,
    buys_in,
    doer_in,
    side_to_count,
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
    "question, about_it",
    [
        ("What did we buy here?", True),
        ("What did we buy here on attack?", False),
        ("What did we buy?", False),
    ],
)
def test_here_is_the_open_round_when_no_place_is_highlighted(question, about_it):
    assert asks_about_the_open_round(question, place_shown=False) is about_it
    assert not asks_about_the_open_round(question)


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
        ("Why do we lose those duels on A?", False),
        ("Why did we lose that fight in A Main?", False),
        ("Why do they save after they lose the pistol?", False),
        ("Why do they force buy when they lose the pistol?", False),
        ("Why do they always save after losing?", False),
        ("Why does our economy break when we lose the pistol?", False),
        ("How do they hold B? I don't see why we keep losing it.", False),
        ("How do they hold B? I don't see why we keep losing it", False),
        ("Why do they save every time they lose the pistol?", False),
        ("How come when we lose the pistol we save?", False),
        ("Why do they save after a loss?", False),
        ("Why did our B hits fail?", True),
        ("Why did our retake not work?", True),
        ("Why didn't the B push work?", True),
        ("How did we lose the second half?", True),
        ("What cost us the game?", True),
        ("What was the turning point?", True),
        ("How did they hold B?", False),
        ("How did we hold B in the games we lost?", False),
        ("How did we hold B in every match where we lost?", False),
        ("How often did we lose the pistol?", False),
        ("Where did we lose the most duels?", False),
        ("How did we lose so many duels?", False),
        ("How do we not lose B?", False),
        ("What did we buy and how much did it cost us?", False),
        ("What cost us a rifle?", False),
        ("What went wrong on B?", True),
        ("Why does that never work for us?", True),
        ("Why can't we hold B?", True),
        ("What caused our loss?", True),
        ("What was the cause of our loss?", True),
        ("Why was their B hit so successful?", True),
        # What we do can be counted, and so can how a round went.
        ("They get onto A too easily. What are we doing wrong?", False),
        ("Which round was the turning point?", False),
        ("What went down in the rounds we lost?", False),
        ("What should we change so the retake doesn't fail?", False),
        ("How come our B hit fell apart?", True),
        ("Why did their defense collapse?", True),
        ("What made our hold break down?", True),
        ("Why did our post-plant not hold?", True),
        ("How come our retakes never work?", True),
        ("Where did our hold break down?", False),
        ("Which rounds did they never use a flash?", False),
        # How a place, a player or a fight was won or lost can be counted. How a round or the game was can't.
        ("How did they win mid?", False),
        ("How did they win A Main in round 3?", False),
        ("How did they win map control?", False),
        ("How did we lose Kite in round 5?", False),
        ("How did they fail to plant?", False),
        ("How did we lose?", True),
        ("How did we lose this one?", True),
        ("How did we lose on B?", True),
        ("How did they win so many rounds?", True),
        ("How did the other team win the second half?", True),
        ("How did we lose the eco?", True),
        ("How did we lose both of the pistols?", True),
        ("How did we lose 13-5?", True),
        ("How did we lose four straight B rounds?", True),
        ("How did we lose Ascent?", True),
        ("How'd we lose round 14?", True),
        ("How are we losing so many rounds on attack?", True),
        ("How do we keep losing?", True),
        ("How did they beat us?", True),
        ("How did we drop round 14?", True),
        ("How did we lose the retake in round 5?", True),
        ("How did we lose three in a row?", True),
        ("What cost us round 14?", True),
        ("What won them the second half?", True),
        ("Why did we throw the lead?", True),
        ("Why do we keep dropping rounds?", True),
        ("Why couldn't we close out the game?", True),
        ("Why are we never able to hold B?", True),
        ("Why didn't our setup hold B?", True),
        ("Why did our setup not hold B?", True),
        ("How did they win the retake?", False),
        ("How are they winning mid?", False),
        ("How do we win more rounds on B?", False),
        ("How did we lose the 2v1 in round 8?", False),
        ("How did we lose so many players on B?", False),
        ("How did they win Ascent mid?", False),
        ("How did Juno beat Kite?", False),
        ("How did they beat us to B?", False),
        ("How did they beat us in the duels on A?", False),
        ("Why do they beat us in so many fights?", False),
        ("Why did we beat them in most of the duels?", False),
        ("Why did they drop the Vandal?", False),
        ("How did Juno win the 1v3?", False),
        ("How did we lose that 1v1?", False),
        ("How did we lose Kite that round?", False),
        ("How did they win mid every round?", False),
        ("How did they lose map presence?", False),
        # They may choose not to hold a place. Not being able to is a why.
        ("Why don't they hold B?", False),
        ("Why do they never hold B Main?", False),
        ("Why couldn't they hold B?", True),
        ("Why don't we ever hold B?", True),
        ("Why do we never hold B?", True),
        ("Why doesn't their setup hold up?", True),
        ("Why do they always work mid first?", False),
        ("Why does this work so well?", True),
        ("Why didn't it work out?", True),
        ("Why did our B hits not work most of the time?", True),
        ("Why did our B hits not work the way we wanted?", True),
    ],
)
def test_questions_that_ask_why_a_round_was_won_or_lost(question, asks_why):
    assert asks_why_won_or_lost(question) is asks_why


@pytest.mark.parametrize(
    "question, mentioned, only",
    [
        ("Who wins their opening duels?", True, True),
        ("Opening duels, who wins them?", True, True),
        ("Do we win or lose the first duel?", True, True),
        ("Who's getting first blood?", True, True),
        ("Which of their players dies first most often?", True, True),
        ("Who was the first to die on B?", True, True),
        ("How many entry frags did Kite get?", True, True),
        ("How many opening picks did we get?", True, True),
        ("Who gets the first pick here most?", True, True),
        ("Who gets their first kills, and where?", True, True),
        # The rounds or the moment can't be picked without first kills either.
        ("After they get the first kill, where do they go?", True, True),
        ("When we got first blood, how often did we lose someone back?", True, True),
        ("On defense we keep losing this spot. Who's getting the first kill?", True, True),
        ("What's their FK rate?", True, True),
        ("Who gets the 1st kill?", True, True),
        ("How many first bloods and first deaths did Kite have?", True, True),
        ("Why do they always win first blood?", True, True),
        # The rest of these can be answered.
        ("How many kills and first kills did Jett get?", True, False),
        ("Who has the most kills, deaths and first bloods?", True, False),
        ("Where do they plant and get first blood?", True, False),
        ("What are their first bloods, plants and saves?", True, False),
        ("Did they get the first pick in the veto?", False, False),
        ("What did we buy, where did we go and who got the first kill?", True, False),
        ("Who got the first kill? How do they hold B?", True, False),
        ("We lose the first kill a lot. How do they hold B?", True, False),
        ("How do they hold B?", False, False),
        ("Where did they die first half?", False, False),
        ("Where were they killed first round?", False, False),
        ("Haven was their first pick?", False, False),
        ("Which utility do they throw first?", False, False),
        ("Why did we lose the first half?", False, False),
        ("Where does Jett entry?", False, False),
    ],
)
def test_questions_about_first_kills(question, mentioned, only):
    assert (asks_about_first_kills(question), asks_only_about_first_kills(question)) == (mentioned, only)


@pytest.mark.parametrize(
    "question, side",
    [
        ("How do we get onto B against their setup?", "defender"),
        ("How does Cloud9 attack B?", "defender"),
        ("How do Sentinels hold B?", "defender"),
        ("Best way to hold B?", "attacker"),
        ("What do we do when Sentinels attack B?", "attacker"),
        ("How do we delay their B hit?", "attacker"),
        ("Give me two options to retake B.", "attacker"),
        ("How do we hold B when they push?", "attacker"),
        ("How do we attack A and defend B?", None),
        ("What did Sentinels use around B?", None),
        ("How many Vandal kills did they get?", None),
        ("Theyre stacking B, aren't they?", "defender"),
        ("How many of them defend B when they're on a save?", "defender"),
        ("Who anchors A for them?", "defender"),
        ("Who anchors A for us?", "attacker"),
        ("Who anchors here?", None),
        ("How do teams retake B?", None),
        ("How do people retake C?", None),
        ("Can someone defend B?", None),
        ("Is anyone holding A?", None),
        ("Retaking B: which angle first?", "attacker"),
        ("Holding A with two, who should stand where?", "attacker"),
        ("How do we hold B after we plant?", "defender"),
        ("After they plant B, where do they guard the spike from?", "attacker"),
        ("How do they defend the spike from here?", "attacker"),
        ("How do we protect the spike from a retake?", "defender"),
        ("Where can we hide to stop the defuse?", "defender"),
        ("How do we defuse B?", "attacker"),
        ("Where should Kite hide post plant?", "defender"),
        ("Once the bomb is planted at A, how do they come back in?", "defender"),
        ("How do I stop there retake?", "defender"),
        ("Who holds B after the plant?", None),
        ("A Main duels, are we taking too many?", None),
        ("Can Kite take a duel here?", None),
        ("How do we slow them down here?", "attacker"),
        ("Which way do they come B?", "attacker"),
        ("Do they push out of here against our attack?", "defender"),
        # Coming out of a place is for either side.
        ("Do they push out of here early?", None),
        ("How do we punish a quick hit on B?", None),
        ("How do we stop them from planting?", "attacker"),
        ("How do we deny the plant on B?", "attacker"),
        ("How do we win B back?", "attacker"),
        ("What did they hold when we got the spike down?", "defender"),
        ("Do they push in or hold back?", "attacker"),
        ("Are we too stacked here after the plant?", None),
        ("How do we deal with the guy holding Heaven?", None),
        ("When we fight for mid, who holds here?", None),
        ("Who of theirs holds here when we fight for mid?", "defender"),
        ("Do they push up before our execute?", None),
        ("How do they hold off our retake when two of them stay here?", "attacker"),
        ("We only have two players on A. Where should they stand to hold it?", "attacker"),
        ("My players get stuck in A Main. How can they take it?", "defender"),
        ("They beat my guys on B. How did they take it?", "attacker"),
        ("How would we attack B if they play for the retake?", "defender"),
        ("How do we attack B when they retake fast?", "defender"),
        ("What do they do here on attack and defense?", None),
        ("Where do they stand here on defense?", "defender"),
        ("What do we do here on defense?", "attacker"),
        ("Do they take duels at B Main?", None),
        ("What do they throw at us while taking B?", "attacker"),
        ("When we're defending, what comes through here first?", "attacker"),
        ("How do we hit them back when they get into B?", "attacker"),
        ("When we push, is anyone holding here?", "defender"),
        ("How do we hold it when the spike is down?", "defender"),
        ("How do we smoke them off and hold B?", "attacker"),
        ("Who should hold B?", "attacker"),
        ("Do they ever go a different way?", None),
        # We came in on attack, so these aren't about theirs.
        ("How do we hold B after we take it?", None),
        ("Once we've taken B, how do we hold it?", None),
        ("How do we hold B once we get in?", None),
        ("How do we hold B once we push in?", None),
        ("How do we hold B after taking it?", None),
        ("How do we hold B after getting onto it?", None),
        ("How do we hold B after our first entry?", None),
        ("How do we hold B after our fast hit?", None),
        ("Once it's ours, how do we hold B?", None),
        ("We took B, how do we hold it?", None),
        ("How do we get B and then hold it?", None),
        ("Do they push us off this once we have it?", None),
        ("How do we hold B once we get in and plant?", "defender"),
        ("How do we hold B once we have it back?", "attacker"),
        ("How do we hold B once we push them out?", "attacker"),
        ("How do we hold B after we take a duel?", "attacker"),
        ("How do we hold B if we have no smokes?", "attacker"),
        ("How do we hold B after they take mid?", "attacker"),
        # Nor are these: it is their defense we stop or slow down.
        ("How do we stop them from rotating here?", None),
        ("How do we slow their Killjoy setup?", None),
        ("How do we hold flank here?", None),
        ("How do we stop them from rushing here?", "attacker"),
        ("How do we stop them with a wall here?", "attacker"),
        ("How do we stop them falling back here?", None),
        # Their Jett can hold the place or come into it.
        ("How do we stop their Jett here?", None),
        ("How do we stop their Jett from dashing onto A?", "attacker"),
        ("How do we stop their lurk here?", "attacker"),
        ("How do we beat them on defense?", None),
        ("How do we beat them on attack?", None),
        ("How do we stop them on attack?", "attacker"),
        ("What does their defense look like here?", "defender"),
        ("On Cloud9's B defence, do we leave a second player in Market?", "attacker"),
        ("Where are the gaps in Sentinels' A defense?", "defender"),
        ("Where are the gaps in the enemies' defense?", "defender"),
        ("Where is the enemy defense weakest here?", "defender"),
        ("What does their offense look like here?", "attacker"),
        ("How do we play offense here?", "defender"),
        ("How do we play good defense here?", "attacker"),
        ("Do they stand here more, offense or defense?", None),
        ("How do we stop this offense?", "attacker"),
        ("Who do they put here as attackers?", "attacker"),
        ("Where do they stand as defenders?", "defender"),
        ("Do they push B on their defense?", None),
        ("Where are we weak in our B defense?", "attacker"),
        ("Which way gives us the best chance against this defense?", None),
        ("Do they use Recon Bolt before the spike is planted?", None),
        # Where kills are, and not a way in.
        ("How many kills did they get in gun rounds?", None),
        ("How many kills do they get in B Main?", None),
        ("How do they get in B Main?", "attacker"),
        ("Where did Kite die holding the Operator?", None),
        ("Where does Kite hold with the Operator?", "attacker"),
        # Our hit is our attack, whatever they do to it.
        ("Solace keeps shutting down our B hit. Can we go a different way?", "defender"),
        ("What do they use against our execute?", "defender"),
        ("Who stops our A split here?", "defender"),
        ("Do they smoke this on every one of our hits?", "defender"),
        ("Where do they catch our push?", None),
        ("Do they take this on our defense before our B push?", None),
        # It is them who come in.
        ("How do we break their A execute?", "attacker"),
        ("How do we beat their default?", "attacker"),
        ("How do we break their default setup on B?", "defender"),
        ("How do we stop them getting the spike down?", "attacker"),
        ("Do they take a lot of fights mid?", None),
        ("Do they hold onto their ults?", None),
        ("How do we hold onto B?", "attacker"),
        ("How do we take B Main without fights?", "defender"),
        ("Where do they wait for us?", "defender"),
        ("We die going up here. What's waiting for us?", "defender"),
        ("How do they stop us here?", "defender"),
        # The way in is back in.
        ("How do we get to site for the retake?", "attacker"),
        ("Who do they send in for the retake?", "defender"),
        ("Does Pell come here during our executes, or only for the retake?", "defender"),
    ],
)
def test_highlights_use_the_opponents_side_the_question_names(question, side):
    assert side_to_count(question, ["Sentinels"], ["Cloud9", "Kite"]) == side


@pytest.mark.parametrize(
    "question, after",
    [
        ("How do we retake B?", True),
        ("Where do they hide once the spike is down?", True),
        ("How do they guard the spike from here?", True),
        ("How do they hold B before the plant?", False),
        ("Do they hold here until they've planted?", False),
        ("How do they hold B?", False),
    ],
)
def test_questions_about_the_time_after_the_plant(question, after):
    assert asks_after_plant(question) is after
