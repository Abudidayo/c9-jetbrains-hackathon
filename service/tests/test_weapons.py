"""The gun each player carries. Every round here is invented."""

from datetime import UTC, datetime

import pytest
from auth_helpers import signed_in_client
from test_service import GAME, ROUND, insert_round_updates, observation
from test_service import starter as starter

from scouter.feed import RoundData
from scouter.models import ReplayPlayer
from scouter.weapons import carried_gun


def carrying(*names):
    return {"items": [{"id": name.lower(), "name": name} for name in names]}


RIFLE = carrying("Classic", "Vandal")
UNLISTED = object()


def kite(**fields):
    return [{"id": "blue", "players": [{"id": "kite", **fields}]}]


def own_record(inventory=UNLISTED):
    """Kite in an event, with the event's own list of what Kite carries after it, if any."""
    state = {} if inventory is UNLISTED else {"game": {"inventory": inventory}}
    return {"type": "player", "id": "kite", "state": state}


def full_report(**fields):
    return {"type": "round-ended-freezetime", "includesFullState": True}, kite(**fields)


def item_event(kind, inventory=UNLISTED):
    target = {"type": "item", "id": "operator", "state": {"name": "Operator"}}
    return {"type": kind, "actor": own_record(inventory), "target": target}, []


def replayed(*steps):
    """Kite's samples after each step, as Replay shows them."""
    record = RoundData(1, roster=[ReplayPlayer(player_id="kite", name="Kite", team_id="blue")])
    for second, (event, teams) in enumerate(steps):
        at = datetime(2030, 1, 1, 12, 0, second, tzinfo=UTC)
        record.observe_event(event, at, teams, [], {}, recorded_at=at)
    samples = record.timeline("invented-test", every_player=True).players or []
    return [player for player in samples if player.player_id == "kite"]


def guns(*steps):
    return [player.weapon for player in replayed(*steps)]


@pytest.mark.parametrize(
    "items,gun",
    [
        (carrying("Classic", "Vandal")["items"], "Vandal"),
        (carrying("Vandal", "Sheriff")["items"], "Vandal"),
        (carrying("Sheriff", "Light Armor")["items"], "Sheriff"),
        ([{"id": "operator"}], "Operator"),
        ([{"id": "invented-1", "name": " oPERATOR "}], "Operator"),
        ([None, 5, {"id": 5, "name": ["Vandal"]}, {"id": "phantom", "name": None}], "Phantom"),
        ([{"name": "Vandal", "quantity": 0}, {"name": "Ghost", "quantity": 1}], "Ghost"),
        (carrying("Melee", "Light Armor", "Invented gun")["items"], None),
        ([], None),
    ],
    ids=[
        "main-gun-last",
        "main-gun-first",
        "sidearm",
        "id-only",
        "other-spelling",
        "unreadable-items",
        "none-left",
        "no-gun",
        "empty",
    ],
)
def test_a_player_carries_their_main_gun_or_else_their_sidearm(items, gun):
    assert carried_gun(items) == gun


@pytest.mark.parametrize("inventory", [None, {}, {"items": None}, {"items": {"name": "Ghost"}}, "Ghost"])
def test_items_that_are_not_a_list_count_as_no_list(inventory):
    start = full_report(alive=True, inventory=RIFLE)
    hit = {"type": "player-damaged-player", "actor": own_record(inventory)}
    assert guns(start, (hit, [])) == ["Vandal"]
    assert guns(start, item_event("player-pickedUp-item", inventory)) == ["Vandal", None]
    assert guns(start, full_report(alive=True, inventory=inventory)) == ["Vandal", None]
    # A full report without a list leaves the event's own list of the player to decide.
    pickup, _ = item_event("player-pickedUp-item", carrying("Operator"))
    assert guns(start, (pickup | {"includesFullState": True}, kite(alive=True, inventory=inventory))) == [
        "Vandal",
        "Operator",
    ]


@pytest.mark.parametrize("quantity", [False, None, -1, "1"])
def test_a_sidearm_does_not_replace_a_main_gun_with_an_unreadable_quantity(quantity):
    inventory = carrying("Ghost", "Vandal")
    inventory["items"][1]["quantity"] = quantity
    assert guns(full_report(alive=True, inventory=RIFLE), full_report(alive=True, inventory=inventory)) == [
        "Vandal",
        None,
    ]


def test_only_a_report_that_lists_everything_a_player_carries_gives_their_gun():
    start = full_report(alive=True, inventory=RIFLE)
    assert guns(start) == ["Vandal"]
    # A partial report names only the items that changed, here armor, so the gun stays.
    moved = ({"type": "player-updated-player"}, kite(position={"x": 1, "y": 2}, inventory=carrying("Light Armor")))
    assert guns(start, moved) == ["Vandal", "Vandal"]
    assert guns(start, full_report(alive=True, inventory=carrying("Ghost"))) == ["Vandal", "Ghost"]
    # A full report is all the feed knows at that time, so what it leaves out is unknown.
    unknown = replayed(start, full_report(alive=True))[-1]
    assert (unknown.weapon, unknown.missing["weapon"]) == (None, "No gun was recorded for this player.")
    # It can list the same player twice. The last list of what they carry decides, wherever it stands.
    event, listed = start
    bare, sidearm = kite(alive=True), kite(alive=True, inventory=carrying("Ghost"))
    for teams in (listed + bare, bare + listed, sidearm + listed):
        assert guns((event, teams)) == ["Vandal"]


@pytest.mark.parametrize("kind", ["player-purchased-item", "player-pickedUp-item", "player-dropped-item"])
def test_an_item_event_gives_the_gun_after_it_or_leaves_it_unknown(kind):
    start = full_report(alive=True, inventory=RIFLE)
    assert guns(start, item_event(kind, carrying("Classic", "Operator"))) == ["Vandal", "Operator"]
    # Without a list of what they carry now, the gun before it could be wrong.
    assert guns(start, item_event(kind), full_report(alive=True, inventory=RIFLE)) == ["Vandal", None, "Vandal"]
    assert guns(item_event(kind)) == []  # It says nothing about a player with no record yet in this round.


@pytest.mark.parametrize("kind,listed", [("player-pickedUp-item", ["Spike"]), ("player-dropped-item", [])])
def test_moving_the_spike_keeps_the_gun(kind, listed):
    start = full_report(alive=True, inventory=RIFLE)
    target = {"type": "item", "id": "spike", "state": {}}
    # The event's own record lists only the spike after a pickup, and nothing after a drop. Neither names the guns.
    event = {"type": kind, "actor": own_record(carrying(*listed)), "target": target}
    undo = event | {"type": kind.replace("-", "-!", 1)}
    here, there = kite(position={"x": 1, "y": 2}), kite(position={"x": 3, "y": 4})
    assert guns(start, (event, here), (undo, there)) == ["Vandal"] * 3
    # A full report with the event still lists everything.
    assert guns(start, (event | {"includesFullState": True}, kite(inventory=carrying("Operator", "Spike")))) == [
        "Vandal",
        "Operator",
    ]


def test_undoing_an_item_event_takes_the_gun_from_the_undo():
    start, pickup = full_report(inventory=RIFLE), item_event("player-pickedUp-item", carrying("Operator"))
    assert guns(start, pickup, item_event("player-!pickedUp-item", RIFLE)) == ["Vandal", "Operator", "Vandal"]
    assert guns(start, pickup, item_event("player-!pickedUp-item")) == ["Vandal", "Operator", None]


def test_a_gun_seen_in_another_event_stays_when_that_event_is_undone():
    # Fern's report gives the undo something to take back. The gun was seen, so it isn't taken back with it.
    fern = [{"id": "red", "players": [{"id": "fern", "alive": True}]}]
    damage = {"type": "player-damaged-player", "actor": own_record(carrying("Operator"))}
    undo = damage | {"type": "player-!damaged-player", "actor": own_record()}
    assert guns(full_report(inventory=RIFLE), (damage, fern), (undo, [])) == ["Vandal", "Operator"]


def test_an_undo_changes_the_same_counts_as_without_the_gun():
    # Only the purchase's own record gives its smoke. The player's report shows no change, so its undo has nothing to
    # take back, also when the gun becomes unknown at the purchase.
    smoke = [{"id": "smoke", "charges": 1}]
    buyer = own_record() | {"stateDelta": {"game": {"abilities": smoke}}}
    purchase = {"type": "player-purchased-item", "actor": buyer, "target": {"type": "item", "id": "smoke"}}
    samples = replayed(
        full_report(alive=True, inventory=RIFLE),
        (purchase, kite(alive=True)),
        ({"type": "player-updated-player"}, kite(abilities=smoke)),
        (purchase | {"type": "player-!purchased-item"}, []),
    )
    assert [(p.weapon, p.abilities and p.abilities[0].charges) for p in samples] == [
        ("Vandal", None),
        (None, None),
        (None, 1),
    ]


def test_an_events_own_record_gives_the_gun_of_its_actor_and_target():
    start = full_report(alive=True, inventory=RIFLE)
    other = {"type": "player", "id": "fern"}
    damage = {"type": "player-damaged-player", "actor": own_record(carrying("Phantom")), "target": other}
    assert guns(start, (damage, [])) == ["Vandal", "Phantom"]
    hit = damage | {"actor": other, "target": own_record(carrying("Operator"))}
    assert guns(start, (hit, [])) == ["Vandal", "Operator"]
    # A list can also be the first record of a player in a round, if it names their gun.
    assert guns((damage, [])) == ["Phantom"]
    assert guns((damage | {"actor": own_record(carrying("Light Armor"))}, [])) == []
    # A full report of the player in the same event decides, if it lists what they carry.
    report = damage | {"includesFullState": True}
    assert guns(start, (report, kite(alive=True, inventory=carrying("Ghost")))) == ["Vandal", "Ghost"]
    assert guns(start, (report, kite(alive=True))) == ["Vandal", "Phantom"]
    # An event can name the same player twice. Then their list as its target decides, if it has one.
    for kind in ("player-damaged-player", "player-dropped-item"):
        both = damage | {"type": kind, "target": own_record(carrying("Operator"))}
        assert guns(start, (both, [])) == ["Vandal", "Operator"]
        assert guns(start, (both | {"target": own_record()}, [])) == ["Vandal", "Phantom"]


def test_a_dead_player_keeps_the_gun_they_had_when_they_died():
    def event(kind, inventory=UNLISTED):
        return {"type": kind, "actor": {"type": "player", "id": "fern"}, "target": own_record(inventory)}, []

    def seen(*steps):
        return [(player.alive, player.weapon) for player in replayed(full_report(alive=True, inventory=RIFLE), *steps)]

    alive, dead = (True, "Vandal"), (False, "Vandal")
    death, back = event("player-killed-player"), event("player-respawned-player")
    # The match data can list a dead player's items as gone, in their death or after it.
    emptied = event("player-killed-player", carrying())
    assert seen(emptied) == [alive, dead]
    assert seen(death, item_event("player-dropped-item", carrying("Classic"))) == [alive, dead, dead]
    assert seen(death, full_report(alive=False)) == [alive, dead, dead]
    # Replay reads a status written another way as dead too, so their gun stays as well.
    for status in (0, "false"):
        assert seen(full_report(alive=status, inventory=carrying())) == [alive, dead]
    # A full report can also leave out whether they are alive, or leave it empty. That doesn't bring them back.
    for status in ({}, {"alive": None}):
        unsure = full_report(**status, inventory=carrying())
        assert seen(death, unsure, full_report(alive=False)) == [alive, dead, (None, "Vandal"), dead]
        # A death or a return says it by itself, whatever its own report leaves out.
        died = death[0] | {"includesFullState": True}, kite(**status, inventory=carrying())
        returned = back[0] | {"includesFullState": True}, kite(**status, inventory=carrying("Ghost"))
        assert seen(died, returned) == [alive, dead, (True, "Ghost")]
    # Once they are back, the last list counts, also one from while they were dead.
    assert seen(death, back) == [alive, dead, alive]
    assert seen(emptied, back) == [alive, dead, (True, None)]
    assert seen(emptied, event("player-respawned-player", carrying("Ghost"))) == [alive, dead, (True, "Ghost")]
    # A death that is undone never happened, but the list that came with it did.
    assert seen(emptied, event("player-!killed-player", RIFLE)) == [alive, (True, None), alive]


@pytest.mark.parametrize(
    "before,listed,gun",
    [
        ({"inventory": carrying("Classic")}, RIFLE, "Vandal"),
        ({"inventory": carrying("Classic")}, carrying("Sheriff"), "Sheriff"),
        ({"inventory": RIFLE}, carrying("Operator"), "Operator"),
        ({"inventory": RIFLE}, carrying("Classic"), "Vandal"),
        ({"inventory": carrying("Ghost")}, carrying(), "Ghost"),
        ({}, RIFLE, "Vandal"),
        ({}, carrying("Classic"), None),
    ],
    ids=[
        "main-gun-after-sidearm",
        "sidearm-after-sidearm",
        "main-gun-after-main-gun",
        "sidearm-after-main-gun",
        "no-gun-after-sidearm",
        "main-gun-after-unknown",
        "sidearm-after-unknown",
    ],
)
def test_a_list_from_a_death_on_can_say_which_gun_the_player_had(before, listed, gun):
    # A dead player can't pick anything up. A sidearm alone can be what was left after they dropped their main gun.
    def death(inventory=UNLISTED):
        fern = {"type": "player", "id": "fern"}
        return {"type": "player-killed-player", "actor": fern, "target": own_record(inventory)}, []

    start, later = full_report(alive=True, **before), full_report(alive=False, inventory=listed)
    [known] = guns(start)
    assert guns(start, death(listed)) == [known, gun]
    assert guns(start, death(), later) == [known, known, gun]
    # It stays when a later list has no gun in it.
    assert guns(start, death(listed), full_report(alive=False, inventory=carrying()))[-1] == gun


@pytest.mark.parametrize("record", [own_record(), {"type": "item", "id": "kite"}, {"type": "player"}, "kite", None])
def test_an_event_that_says_nothing_about_a_players_items_leaves_their_gun(record):
    start = full_report(alive=True, inventory=RIFLE)
    assert guns(start, ({"type": "player-damaged-player", "actor": record, "target": record}, [])) == ["Vandal"]


@pytest.mark.parametrize(
    "actor,target",
    [
        ({"type": "player", "id": "fern"}, {"type": "item", "id": "kite"}),
        ({"type": "player", "id": "fern"}, own_record()),
        ({"type": "team", "id": "kite"}, {"type": "item", "id": "operator"}),
    ],
    ids=["item-with-the-same-id", "player-as-target", "team-with-the-same-id"],
)
def test_an_item_event_leaves_the_gun_of_anyone_but_the_player_who_acts(actor, target):
    pickup = {"type": "player-pickedUp-item", "actor": actor, "target": target}
    assert guns(full_report(inventory=RIFLE), (pickup, [])) == ["Vandal"]


@pytest.mark.parametrize("number", ["1", "2"])
def test_replay_gives_the_guns_of_the_invented_game(tmp_path, number):
    players = signed_in_client(tmp_path / "no-local-data").get(ROUND + number).json()["players"]
    assert {(player["player_id"], player["weapon"]) for player in players} == {("kite", "Classic"), ("fern", "Frenzy")}


def test_a_change_of_gun_changes_no_stats(starter):
    root, _ = starter

    def stats():
        client = signed_in_client(root)
        return [client.get(f"{GAME}/stats/{page}").json() for page in ("duels", "utility", "economy", "heatmap")]

    insert_round_updates(starter, "player-completed-plantBomb", [])
    before = stats()
    pickup = observation("2026-01-01T12:00:16Z", "player-pickedUp-item", actor=own_record(carrying("Operator")))
    replay = insert_round_updates(starter, "player-completed-plantBomb", [pickup])
    assert [p["weapon"] for p in replay["players"] if p["player_id"] == "kite"] == ["Classic", "Classic", "Operator"]
    assert stats() == before
