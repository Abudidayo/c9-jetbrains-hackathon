"""An option's line against Riot's own text of its ability. The lines the model wrote are about invented games."""

import pytest

from scouter.abilities import ability_texts
from scouter.agents import AGENT_NAMES
from scouter.harness.effects import unbacked

TEXTS = {
    f"{agent} / {ability.name}": ability.description
    for agent in AGENT_NAMES.values()
    for ability in ability_texts(agent)
    if ability.description
}


@pytest.mark.parametrize("text", TEXTS.values(), ids=TEXTS)
def test_riots_own_text_is_always_backed(text):
    assert unbacked(text, [text]) == []


# Each effect, with an ability whose text doesn't have it and one whose text does.
@pytest.mark.parametrize(
    ("line", "without", "with_it"),
    [
        ("Send it through the wall to hit them.", "Fade / Prowler", "Breach / Flashpoint"),
        ("Raise a tall wall across the choke.", "Raze / Paint Shells", "Sage / Barrier Orb"),
        ("It knocks them up.", "Breach / Fault Line", "Raze / Blast Pack"),
        ("Push them out of the corner.", "Jett / Cloudburst", "Viper / Snake Bite"),
        ("It pulls them to the center.", "Astra / Nova Pulse", "Astra / Gravity Well"),
        ("It slows them in the choke.", "Viper / Poison Cloud", "Sage / Slow Orb"),
        ("It reveals them on site.", "Fade / Prowler", "Fade / Haunt"),
        # It places a marker, and marks nobody.
        ("It reveals them on site.", "Phoenix / Run it Back", "Fade / Haunt"),
        ("Leave them blinded on site.", "Fade / Haunt", "Breach / Flashpoint"),
        ("They are concussed on site.", "Viper / Snake Bite", "Breach / Fault Line"),
        ("It stuns the defuser.", "Sova / Shock Bolt", "Breach / Fault Line"),
        ("It dazes them.", "Raze / Paint Shells", "Breach / Fault Line"),
        ("It holds them in place.", "Sage / Slow Orb", "Killjoy / Lockdown"),
        ("It silences them.", "Fade / Haunt", "KAY/O / ZERO/point"),
        ("It deafens them.", "Fade / Haunt", "Fade / Seize"),
        ("It decays them.", "Fade / Haunt", "Viper / Poison Cloud"),
        ("It leaves them vulnerable.", "Fade / Haunt", "Viper / Snake Bite"),
        ("It heals a teammate.", "Sage / Slow Orb", "Skye / Regrowth"),
        ("It burns them.", "Sage / Slow Orb", "Viper / Snake Bite"),
        ("Use it to deal more damage.", "Brimstone / Stim Beacon", "Viper / Snake Bite"),
        ("They take more damage after it.", "Breach / Fault Line", "Killjoy / Alarmbot"),
        ("Drop a smoke on the entrance.", "Fade / Haunt", "Jett / Cloudburst"),
        ("It blocks their view.", "Phoenix / Hot Hands", "Jett / Cloudburst"),
        ("It blocks the entrance.", "Fade / Prowler", "Sage / Barrier Orb"),
        ("Place it to block their utility.", "Fade / Prowler", "Veto / Interceptor"),
        ("Teleport behind them.", "Jett / Tailwind", "Omen / Shrouded Step"),
        ("Revive a teammate.", "Sage / Healing Orb", "Sage / Resurrection"),
        ("It revives him at the marker.", "Phoenix / Blaze", "Phoenix / Run it Back"),
        # Those two bring back only themselves.
        ("Use it to revive a fallen teammate.", "Phoenix / Run it Back", "Sage / Resurrection"),
        ("Resurrect an ally on site.", "Clove / Not Dead Yet", "Sage / Resurrection"),
        ("Revive teammates on site.", "Phoenix / Run it Back", "Sage / Resurrection"),
        ("Revive one of your fallen teammates.", "Clove / Not Dead Yet", "Sage / Resurrection"),
        ("Revive another teammate on site.", "Phoenix / Run it Back", "Sage / Resurrection"),
        ("Revive a nearby teammate.", "KAY/O / NULL/cmd", "Sage / Resurrection"),
        ("Revive your closest ally.", "Clove / Not Dead Yet", "Sage / Resurrection"),
        ("Revive all your teammates.", "Clove / Not Dead Yet", "Sage / Resurrection"),
        ("Revive every dead teammate nearby.", "KAY/O / NULL/cmd", "Sage / Resurrection"),
        ("Revive both teammates.", "Phoenix / Run it Back", "Sage / Resurrection"),
        ("Revive your first dead teammate.", "Phoenix / Run it Back", "Sage / Resurrection"),
        ("Revive the last fallen ally.", "Clove / Not Dead Yet", "Sage / Resurrection"),
        ("It gives a speed boost.", "Skye / Regrowth", "Brimstone / Stim Beacon"),
        ("Turn invisible.", "Jett / Tailwind", "Reyna / Dismiss"),
        ("Be immune on the way in.", "Jett / Tailwind", "Yoru / Dimensional Drift"),
    ],
)
def test_each_effect_needs_riots_words_for_it(line, without, with_it):
    assert unbacked(line, [TEXTS[without]]) != []
    assert unbacked(line, [TEXTS[with_it]]) == []


@pytest.mark.parametrize(
    ("ability", "line"),
    [
        # Aftershock goes through a wall, and a Flashpoint too.
        ("Breach / Aftershock", "Fire it through a wall to hit them behind cover."),
        ("Breach / Flashpoint", "Send the charge through the wall so it goes off facing them."),
        # A play, not what the ability does.
        ("Jett / Cloudburst", "Cover the choke while they push."),
        ("Jett / Cloudburst", "Use it to slow enemy pushes through the choke."),
        ("Jett / Cloudburst", "Use it to slow the defenders' retake."),
        ("Jett / Cloudburst", "Make a wall of smoke across the choke."),
        ("Jett / Cloudburst", "Throw it over a wall into the choke."),
        ("Jett / Tailwind", "Dash out so they are left vulnerable to a push."),
        ("Jett / Tailwind", "Dash into cover to take less damage."),
        ("Jett / Tailwind", "Dash past suppressing fire."),
        ("Jett / Tailwind", "Dash in, but it can reveal our position."),
        ("Raze / Paint Shells", "Clear the corner to knock out the player there."),
        ("Brimstone / Incendiary", "Burn the choke to stop them from pushing."),
        ("Sage / Barrier Orb", "Wall off Mid to force them into B Main."),
        ("Neon / Relay Bolt", "Use a wall to bounce it into the corner."),
        ("Cypher / Spycam", "Place Spycam above a wall to watch the choke."),
        ("Cypher / Trapwire", "Place Trapwire wall to wall across the choke."),
        ("Killjoy / Alarmbot", "It makes the first enemy vulnerable, so shots do more damage."),
        # What else happens, before, after or at the same time.
        ("Jett / Tailwind", "Dash in after a teammate flashes them."),
        ("Jett / Tailwind", "Dash in while they are concussed, then take the corner."),
        ("Jett / Tailwind", "Dash out before they can heal."),
        ("Omen / Dark Cover", "Smoke Heaven so your team can push them out of the site."),
        ("Veto / Interceptor", "Destroy their utility so we don't get flashed on the way in."),
        ("Omen / Dark Cover", "Smoke Heaven so your team is not revealed."),
        ("Omen / Dark Cover", "Smoke Heaven so that your duelist doesn't get flashed."),
        ("Omen / Dark Cover", "Smoke Heaven so we cannot get flashed."),
        ("Omen / Dark Cover", "Smoke Heaven so we don't get held up by a slowing field."),
        # It brings back only its own agent, near the others.
        ("Clove / Not Dead Yet", "Resurrect yourself near your teammates."),
    ],
)
def test_words_that_claim_no_effect_of_the_ability_are_left_alone(ability, line):
    assert unbacked(line, [TEXTS[ability]]) == []


@pytest.mark.parametrize(
    ("ability", "line", "claims"),
    [
        ("Fade / Prowler", "Send it so you can hit them through walls.", ["through walls"]),
        ("Breach / Fault Line", "Use it so we can knock them away.", ["knock"]),
        # A "not" further on, or one that ends at "and": the rest is still what the ability does.
        ("Fade / Prowler", "Send it so you can hit them through walls and don't get seen.", ["through walls"]),
        ("Fade / Prowler", "Send it so we don't face-check and it goes through walls.", ["through walls"]),
        ("Raze / Boom Bot", "Send it so you don't have to peek as it reveals enemies.", ["reveals"]),
        ("Fade / Prowler", "Send it so we don't have to peek because it reveals enemies.", ["reveals"]),
        ("Fade / Prowler", "Send it so we don't face-check since it goes through walls.", ["through walls"]),
        ("Raze / Boom Bot", "Send it so we don't face-check - it reveals enemies.", ["reveals"]),
        ("Raze / Boom Bot", "Send it so we don't peek but it reveals enemies.", ["reveals"]),
        ("Breach / Fault Line", "Use it so we don't get rushed then knock them away.", ["knock"]),
    ],
)
def test_what_the_ability_is_for_is_no_play_of_the_team(ability, line, claims):
    assert unbacked(line, [TEXTS[ability]]) == claims


def test_going_through_a_wall_is_not_making_one():
    assert unbacked("Put up a wall across the choke.", [TEXTS["Breach / Aftershock"]]) == ["Put up a wall"]


def test_pushing_a_wall_forward_pushes_nobody_out():
    assert unbacked("Push them off the site.", [TEXTS["Iso / Contingency"]]) == ["Push them off"]


def test_the_keys_to_press_say_no_effect():
    assert unbacked("It heals them.", ["FIRE to HEAL the target."]) == ["heals"]


# What the real model wrote on Abdullah's Mac (D-058) that the ability can't do.
@pytest.mark.parametrize(
    ("ability", "line", "claims"),
    [
        ("Fade / Prowler", "It can be sent through walls to reach B Site.", ["through walls"]),
        ("Raze / Boom Bot", "Launch it through a wall into B Site to clear enemies.", ["through a wall"]),
        ("Jett / Cloudburst", "Throw it to block sight and push enemies out of B.", ["push enemies out"]),
        ("Breach / Fault Line", "Creates a concussive zone that knocks up all players", ["knocks"]),
        ("Viper / Snake Bite", "stuns and damages enemies", ["stuns and damages enemies"]),
        ("Fade / Prowler", "It can sneak through B Main and trigger a trapwire or reveal enemies.", ["reveal"]),
        ("Raze / Paint Shells", "It can create a wall of fire to block or flush enemies.", ["create a wall"]),
        ("Fade / Prowler", "It can be thrown to block or push enemies", ["block"]),
        (
            "Viper / Poison Cloud",
            "Launch it to create a toxic zone that slows and damages them",
            ["slows and damages them"],
        ),
        ("Raze / Paint Shells", "Drop it to damage and disorient", ["disorient"]),
        ("Breach / Fault Line", "Use it to concuss and push enemies from the garden.", ["push enemies from"]),
    ],
)
def test_what_the_real_model_got_wrong_is_found(ability, line, claims):
    assert unbacked(line, [TEXTS[ability]]) == claims
