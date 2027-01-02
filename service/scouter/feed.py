from collections import deque
from collections.abc import Callable, Iterable, Iterator
from compression import zstd
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from itertools import takewhile
from pathlib import Path
from typing import get_args

import orjson
from pydantic import ValidationError

from .abilities import is_ultimate
from .agents import agent_name, name_key
from .catalog import Entry
from .models import (
    Ability,
    Cast,
    GameDetail,
    Kill,
    PlayerLoadout,
    PlayerSample,
    Position,
    ReplayPlayer,
    Round,
    RoundEvent,
    RoundTeam,
    Side,
    Spike,
    StillThere,
    Timeline,
)
from .places import places_for_map, plant_site
from .replay import MISSING, Edit, PlayerUpdate, edits_for_player, position, without
from .round_clock import round_clock
from .score import running_score
from .weapons import GUNS_BY_KEY, SIDEARMS, carried_gun, carried_guns, has_unidentified_item, held_items


def records(path: Path):
    if path.suffix == ".json":  # The small, hand-written sample is a readable JSON array.
        yield from orjson.loads(path.read_bytes())
    else:
        with zstd.open(path, "rb") as stream:
            for line in stream:
                yield orjson.loads(line)


def charge_count(value):
    """A charge count is a whole number of 0 or more. Anything else can't be read and is unknown."""
    return value if type(value) is int and value >= 0 else None


def charge_change(value):
    """A change in charges is a whole number. Anything else can't be read and is unknown."""
    return value if type(value) is int else None


def as_object(value):
    """A record that should be an object. Anything else can't be read and is empty."""
    return value if isinstance(value, dict) else {}


def event_object(event, role, part=None):
    """The event's actor or target, or a part of it such as its state or change, read as an object."""
    entity = as_object(event.get(role))
    return entity if part is None else as_object(entity.get(part))


def text_id(entity):
    """The ID of an event, an actor or a target when it is text. Any other ID can't be read and counts as missing."""
    entity_id = entity.get("id")
    return entity_id if isinstance(entity_id, str) else None


def own_position(value) -> Position | None:
    """Where an event's own actor stood. A position that can't be read counts as missing."""
    try:
        return position(as_object(value))
    except ValidationError:
        return None


def event_place(event, role) -> Position | None:
    """Where the event's own record of its actor or target puts them."""
    state = event_object(event, role, "state")
    return own_position(state.get("position")) or own_position(as_object(state.get("game")).get("position"))


def state_team_id(state):
    """A team ID from an actor's or target's state when it is nonblank text. Any other value counts as missing."""
    team_id = state.get("teamId")
    return team_id if isinstance(team_id, str) and team_id.strip() else None


@dataclass(frozen=True, slots=True)
class CastSample:
    point: Position | None = None
    consumed: int | None = None
    direction: Position | None = None


def cast_sample(cast: dict) -> CastSample:
    sample = cast.get("interpolated") or {}
    point = position(sample.get("position"))
    # Only a bracketed aim sample belongs with this cast. Ignore velocity and reject vertical or invalid vectors.
    view = own_position(sample.get("view")) if point and cast.get("quality") == "ok" else None
    if view and not 1e-8 < view.x * view.x + view.y * view.y <= 1.0001:
        view = None
    return CastSample(point, charge_count(cast.get("charges_consumed")), view)


def supplement_casts(entry: Entry) -> dict[str, CastSample]:
    if not entry.supplement:
        return {}
    return {
        cast["grid_event_id"]: cast_sample(cast)
        for cast in records(entry.supplement)
        if cast["game_id"] == entry.grid_id and cast.get("in_grid")
    }


KILL_EVENTS = {
    "player-killed-player": "kill",
    "player-teamkilled-player": "teamkill",
    "player-selfkilled-player": "selfkill",
}
# How far behind the event before it each ultimate orb can be written and leave the round's times usable (D-052).
LATE_ORB = timedelta(seconds=5)
RESPAWN_EVENTS = {"game-respawned-player", "player-respawned-player"}
# The sides a round can record for a team.
SIDES: tuple[Side, ...] = get_args(Side.__value__)


def is_date_only(at: str) -> bool:
    try:
        date.fromisoformat(at)
    except ValueError:
        return False
    return True


def parse_event_time(at):
    try:
        moment = datetime.fromisoformat(at)
    except ValueError, TypeError:
        return None
    # A date alone doesn't say when in the day the event happened.
    if is_date_only(at):
        return None
    # The feed's times are UTC. One without an offset is read as UTC too, so every time in a replay lines up.
    return moment.replace(tzinfo=UTC) if moment.tzinfo is None else moment


def placed_time(recorded: datetime | None, floor: datetime | None, ceiling: datetime | None = None) -> datetime | None:
    if recorded is None:
        return floor
    if ceiling is not None and recorded > ceiling:
        recorded = ceiling
    return floor if floor is not None and recorded < floor else recorded


def is_late_orb(kind, recorded_at: datetime | None, moment: datetime) -> bool:
    """Whether this is an ultimate orb the feed wrote down a moment after it was taken, behind events that came later
    (D-052)."""
    return (
        kind == "player-completed-captureUltimateOrb"
        and recorded_at is not None
        and timedelta(0) < moment - recorded_at <= LATE_ORB
    )


def moves_spike(event) -> bool:
    """Whether a player picked up or dropped the spike. The feed records that as it does any other item."""
    return event["type"].endswith("-item") and text_id(event_object(event, "target")) == "spike"


def is_spike_action(event) -> bool:
    return "bomb" in event["type"].lower() or moves_spike(event)


def kill_weapon(event) -> tuple[str | None, str | None]:
    """The gun a kill was made with, or why it can't be told. Neither means an ability or the knife: the feed lists no
    weapon for an ability, also one that is itself a gun, such as Chamber's Tour De Force."""
    round_delta = as_object(event_object(event, "actor", "stateDelta").get("round"))
    weapons = round_delta.get("weaponKills")
    if not isinstance(weapons, dict):
        return None, "a kill did not record its weapon"
    if not weapons:
        return None, None
    if len(weapons) == 1:
        ((name, amount),) = weapons.items()
        if charge_count(amount) == 1:
            if name == "melee":
                return None, None
            if gun := GUNS_BY_KEY.get(name_key(name)):
                return gun, None
    return None, "a kill did not record one recognised weapon"


def same_player(killer_id: str, victim_id: str) -> bool:
    """Two blank IDs cannot identify a player. A matching recorded ID outweighs the event label."""
    return killer_id == victim_id and isinstance(killer_id, str) and bool(killer_id.strip())


def reported_event(event, at, supplement, time_recorded):
    kind = event["type"]
    actor, target = event_object(event, "actor"), event_object(event, "target")
    if kind == "player-used-ability":
        sample = supplement.get(text_id(event), CastSample())
        point = sample.point or event_place(event, "actor")
        return Cast(
            at=at,
            time_recorded=time_recorded,
            player_id=actor["id"],
            ability_id=target["id"],
            charges_left=charge_count(event_object(event, "target", "state").get("charges")),
            cast_position=point,
            cast_direction=sample.direction,
            position_source="supplement" if sample.point else "feed" if point else None,
        )
    if kind in KILL_EVENTS:
        weapon, weapon_unknown = kill_weapon(event)
        return Kill(
            at=at,
            time_recorded=time_recorded,
            killer_id=actor["id"],
            victim_id=target["id"],
            label="selfkill" if same_player(actor["id"], target["id"]) else KILL_EVENTS[kind],
            weapon=weapon,
            weapon_unknown=weapon_unknown,
        )
    if is_spike_action(event):
        return Spike(
            actor_position=event_place(event, "actor") if actor.get("type") == "player" else None,
            at=at,
            time_recorded=time_recorded,
            action=kind,
            player_id=text_id(actor) if actor.get("type") == "player" else None,
        )
    return None


def team_players(teams):
    """Yield each reported player with its team. An observation that is not a player with an ID is unreadable."""
    for team in teams:
        if not isinstance(team, dict):
            raise ValueError("A team observation is not an object.")
        players = team.get("players") or []
        if not isinstance(players, list):
            raise ValueError("A team's players are not a list.")
        for player in players:
            if not isinstance(player, dict) or not isinstance(player.get("id"), str):
                raise ValueError("A player observation has no player ID.")
            yield player["id"], (team["id"], player)


def reported_agent(report) -> str | None:
    """The agent a player's report names, as the replayed state reads it."""
    character = report.get("character")
    agent = (character.get("name") or character.get("id")) if isinstance(character, dict) else None
    return agent if isinstance(agent, str) else None


def player_reports(teams):
    """Each player report in a report's teams, with its team's id. Anything that is not a team or a player is
    skipped."""
    for team in teams if isinstance(teams, list) else []:
        players = team.get("players") if isinstance(team, dict) else None
        for player in players if isinstance(players, list) else []:
            if isinstance(player, dict):
                yield team.get("id"), player


def readable_player_reports(teams):
    """Read what can be identified from a report that is not being played back."""
    for team_id, player in player_reports(teams):
        if isinstance(player.get("id"), str):
            yield team_id, player


def record_roster(roster, event, teams, delta_teams, roster_teams=None):
    """Keep each player's last known name and team, including reports outside round playback.

    The roster only fills gaps in labels, so anything it can't read is skipped and never stops the replay. Every team
    reported for a player is also added to `roster_teams`, when given, as the roster keeps only the last one. As in a
    round's own records, an event with the full state gives each player it reports only the team it reports there.
    """
    posted = set()
    if event.get("includesFullState", False):
        # Reports without a player id count as one player's, whatever they give in place of the id, as in a round.
        ids = (player.get("id") for _, player in player_reports(teams))
        posted = {player_id if isinstance(player_id, str) else "" for player_id in ids}

    def remember(player_id, name, team_id, *, full_report=False):
        if not isinstance(player_id, str) or not player_id:
            # A report without a player id can't be matched to a player, but it shows such a player was there, on its
            # team if it gives one. As for a player with an id, a full report replaces the others in its event.
            if roster_teams is not None and (full_report or "" not in posted):
                roster_teams.setdefault("", set()).add(team_id if isinstance(team_id, str) else "")
            return
        player = roster.get(player_id)
        if player is None:
            player = roster[player_id] = ReplayPlayer(player_id=player_id, name=None, team_id=None)
        if isinstance(name, str) and name != player.name and name.strip():
            player.name = name
        if isinstance(team_id, str) and team_id.strip():
            if roster_teams is not None and (full_report or player_id not in posted):
                roster_teams.setdefault(player_id, set()).add(team_id)
            if team_id != player.team_id:
                player.team_id = team_id

    for entity in (event.get("actor"), event.get("target")):
        if isinstance(entity, dict) and entity.get("type") == "player":
            state = entity.get("state")
            state = state if isinstance(state, dict) else {}
            team_id = state.get("teamId")
            # The team reports list the player an action names, so an action by a player without an id, blank, null or
            # missing, adds such a player only on a team it gives.
            if text_id(entity) or (isinstance(team_id, str) and team_id.strip()):
                remember(entity.get("id"), state.get("name"), team_id)
    for team_id, player in player_reports(delta_teams):
        remember(player.get("id"), player.get("name"), team_id)
    for team_id, player in player_reports(teams):
        remember(player.get("id"), player.get("name"), team_id, full_report=True)


def listed_changes(report) -> dict[str, list[int | None]]:
    """Each charge change in a player's report, by ability. One that can't be read is None."""
    changes = {}
    abilities = report.get("abilities")
    for ability in abilities if isinstance(abilities, list) else []:
        if isinstance(ability, dict) and "charges" in ability and text_id(ability) is not None:
            changes.setdefault(ability["id"], []).append(charge_change(ability["charges"]))
    return changes


def net_change(changes: list[int | None]) -> int | None:
    """What the listed changes of one ability come to. One that can't be read makes that unknown."""
    return None if None in changes else sum(changes)


def only_change(listed, direction):
    """What a cast (down, -1) or its undo (up, 1) did itself, when the player's report lists just one such change."""
    return listed[0] if len(listed) == 1 and listed[0] is not None and listed[0] * direction > 0 else None


@dataclass(frozen=True)
class AbilityReading:
    """What the ability in a cast or its undo reports: the caster's charges after it, and the change it made itself."""

    caster: str
    # MISSING until a record of this round gives the caster's team.
    team: object
    ability_id: str
    charges_left: int | None
    change: int | None


def player_patches(posts, deltas, reading: AbilityReading | None, *, full):
    """Pair player reports by identity, and say for each whether it is a full one.

    A full report covers only the players it lists, so anyone else is read by their changes, as in a partial report.
    The ability in a cast or its undo can also report the caster's remaining charges.
    """
    covered = set(posts) if full else set()
    if reading is not None:
        delta_team, delta = deltas.get(reading.caster, (reading.team, {}))
        team, post = posts.get(reading.caster, (delta_team, {}))
        changes = listed_changes(delta).get(reading.ability_id, [])
        if reading.caster in covered:
            # The ability's count stands only if nothing else changed it.
            own_change_only = None not in changes and sum(changes) == reading.change
            supplies_count = reading.charges_left is not None and (not changes or own_change_only)
        else:
            # ability_changes resolves a listed change alongside the ability's count.
            supplies_count = not changes
        # Explicit null and empty inventories take precedence. A full report is read without its changes.
        sent = [post] if reading.caster in covered else [delta, post]
        if supplies_count and all(part.get("abilities", True) for part in sent):
            if reading.charges_left is None and reading.change is not None:
                ability = {"id": reading.ability_id, "charges": reading.change}
                deltas[reading.caster] = team, delta | {"abilities": [*delta.get("abilities", []), ability]}
            else:
                ability = {"id": reading.ability_id, "charges": reading.charges_left}
                posts[reading.caster] = team, post | {"abilities": [ability, *post.get("abilities", [])]}

    for player_id, (team_id, post) in posts.items():
        _, delta = deltas.pop(player_id, (team_id, {}))
        yield team_id, player_id, post, delta, player_id in covered
    for player_id, (team_id, delta) in deltas.items():
        yield team_id, player_id, {}, delta, False


def charge_after(previous, increment):
    return previous + increment if previous is not None and increment is not None else None


def ability_changes(previous, feed_charges, post, delta, full, undone, reading):
    # Changes that give an empty inventory clear the earlier counts before any count sent with them.
    cleared = "abilities" in delta and not delta["abilities"]
    charges = {} if full or cleared else previous.copy()
    increments = {}
    for key, change in undone.items():
        if feed_charges.get(key) is None:
            # The undone action left no count. The count without it and its own change give the one before this undo.
            feed_charges = feed_charges | {key: charge_after(previous.get(key), change)}
    # Resolve feed deltas on the balance *before* any historical correction.
    # A single reversal frame can include a refund and another spend of the same ability.
    for ability in delta.get("abilities") or []:
        key = ability["id"]
        if "charges" not in ability:
            charges.setdefault(key, None)
            continue
        change = charge_change(ability["charges"])
        if change is None:
            increments[key] = None
            charges[key] = None
        else:
            # zero-ok: the frame has changed this ability by nothing until its first listed change
            increments[key] = charge_after(increments.get(key, 0), change)
            # A balance worked out below 0 can't be right, so it is unknown.
            charges[key] = charge_count(charge_after(feed_charges.get(key), increments[key]))

    if reading is not None and feed_charges.get(reading.ability_id) is None:
        key = reading.ability_id
        if None not in (reading.charges_left, reading.change, increments.get(key)):
            # The ability reports the count after this action. Apply the rest of the frame's change.
            charges[key] = charge_count(reading.charges_left + (increments.pop(key) - reading.change))

    for ability in post.get("abilities") or []:
        key = ability["id"]
        if "charges" in ability:
            increments.pop(key, None)
            charges[key] = charge_count(ability["charges"])
        else:
            charges.setdefault(key, None)

    # Deltas across a reversal refer to a different starting balance. The two absolute
    # readings will establish the corrected movement when both are known.
    for key, change in list(increments.items()):
        if change is None:
            continue  # A change that can't be read makes the count unknown, whatever the balance before it was.
        if previous.get(key) != feed_charges.get(key):
            del increments[key]
        elif key in undone:
            # With neither balance known, this change still holds the undone action's own, which is already gone.
            increments[key] = charge_after(change, undone[key])
    return charges, increments


def player_state(old, post, delta, full, feed_state, undone, reading):
    state = {} if full else old.copy()
    patch = delta | post
    for key in ("name", "alive"):
        if key in patch:
            state[key] = patch[key]
    if "position" in patch:
        # A partial observation may update only one coordinate.
        point = patch["position"]
        if point is not None:
            point = (state.get("position") or {}) | (delta.get("position") or {}) | point
        state["position"] = point
    if "character" in patch:
        character = patch["character"] or {}
        state["agent"] = character.get("name") or character.get("id")
    # The report gives a player's health after the event. A list of changes gives how much it changed, so it adds to a
    # known health only, and an unknown one stays unknown. Health is a whole number of 0 or more, as a charge count is:
    # anything else can't be read and is unknown.
    if "currentHealth" in post:
        state["health"] = charge_count(post["currentHealth"])
    elif "currentHealth" in delta and ("health" in feed_state or "health" in state):
        # A reversal's delta refers to the feed before the undo, not the restored health.
        previous_health = feed_state.get("health")
        change = charge_change(delta["currentHealth"])
        state["health"] = charge_count(charge_after(previous_health, change))
    if "ultimatePoints" in patch:
        # Recorded points only. The points an ultimate needs are read in `ability_timers.ultimate_timer`.
        state["ultimate_points"] = charge_count(patch["ultimatePoints"])

    increments = {}
    if "abilities" in patch and not patch["abilities"]:
        state["abilities"] = {} if patch["abilities"] == [] else None
        state.pop("ability_ready", None)
    elif patch.get("abilities"):
        previous = old.get("abilities") or {}
        feed_charges = feed_state.get("abilities") or {}
        state["abilities"], increments = ability_changes(previous, feed_charges, post, delta, full, undone, reading)
        # Keep explicit flags for abilities with no charge reading. A later report of that ability replaces its flag.
        flags = state.get("ability_ready", {}).copy()
        for report in (delta, post):
            for item in report.get("abilities") or []:
                if isinstance(item.get("ready"), bool) and state["abilities"].get(item["id"]) is None:
                    flags[item["id"]] = item["ready"]
                else:
                    flags.pop(item["id"], None)
        if flags:
            state["ability_ready"] = flags
        else:
            state.pop("ability_ready", None)
    return state, increments


def listed_items(record) -> list | None:
    """Everything a record says its player carries. Items that aren't a list count as no list."""
    items = as_object(record.get("inventory")).get("items")
    return items if isinstance(items, list) else None


def readable_inventory(abilities) -> bool:
    return isinstance(abilities, list) and all(isinstance(item, dict) and text_id(item) for item in abilities)


def held_abilities(abilities) -> list[Ability] | None:
    """The abilities a record says its player holds. An empty list holds none. A list with an entry that doesn't name
    its ability can't say what the player holds, so it counts as not recorded, never as fewer abilities."""
    if not readable_inventory(abilities):
        return None
    return [Ability(id=item["id"], charges=charge_count(item.get("charges"))) for item in abilities]


# Why a player's gun at barrier drop is unknown when the match data does list their inventory.
NOTHING_LISTED = "The match data listed nothing this player carried at barrier drop, so their gun is unknown."
GUNS_UNLISTED = "The match data listed this player's gear at barrier drop without a gun, so their gun is unknown."
ITEM_UNKNOWN = "An item at barrier drop could not be identified."


def player_loadouts(teams) -> dict[str, list[PlayerLoadout]]:
    """What each player held at barrier drop. Neither later pickups nor earlier purchases count."""
    players = {}
    ambiguous = set()
    for player_id, (team_id, player) in team_players(teams):
        if player_id in players:
            ambiguous.add(player_id)
        players[player_id] = (team_id, player)

    result = {}
    for player_id, (team_id, player) in players.items():
        if player_id in ambiguous:
            continue
        character = as_object(player.get("character"))
        agent = character.get("name") or character.get("id")
        abilities = player.get("abilities")
        items = listed_items(player)
        known_guns = carried_guns(items or [])
        recorded_agent = agent if isinstance(agent, str) else None
        ultimates = [
            item
            for item in (abilities if isinstance(abilities, list) else [])
            if isinstance(item, dict) and text_id(item) and is_ultimate(recorded_agent, item["id"])
        ]
        ready = ultimates[0].get("ready") if len(ultimates) == 1 else None
        loadout = PlayerLoadout(
            player_id=player_id,
            name=player["name"] if isinstance(player.get("name"), str) else None,
            agent=agent_name(agent) if isinstance(agent, str) else None,
            guns=known_guns or None,
            known_guns=known_guns,
            armor=charge_count(player.get("currentArmor")),
            credits=charge_count(player.get("money")),
            loadout_value=charge_count(player.get("loadoutValue")),
            abilities=held_abilities(abilities),
            ultimate_points=charge_count(player.get("ultimatePoints")),
            ultimate_ready=ready if isinstance(ready, bool) else None,
            # Read across the whole game's rounds, in `economy.ultimate_points_needed`.
            ultimate_points_needed=None,
        )
        if items is not None and has_unidentified_item(items):
            loadout = loadout.with_guns_unknown(ITEM_UNKNOWN)
        elif items is not None and not known_guns:
            loadout = loadout.with_guns_unknown(GUNS_UNLISTED if held_items(items) else NOTHING_LISTED)
        result.setdefault(team_id, []).append(loadout)
    return result


def reported_guns(event, full_reports) -> dict[str, str | None]:
    """The gun each player carries after an event that lists everything they carry.

    A full report can do that, and so can the event's own record of its actor or target. A partial report names only
    the items that changed. After a player buys, picks up or drops an item without such a list, their gun is unknown.
    Picking up or dropping the spike changes no gun, and the event's own record then lists only the spike.
    """
    guns, lists = {}, []
    for role in () if moves_spike(event) else ("actor", "target"):
        player_id = text_id(event_object(event, role))
        if event_object(event, role).get("type") == "player" and player_id is not None:
            lists.append((player_id, listed_items(as_object(event_object(event, role, "state").get("game")))))
            if role == "actor" and event["type"].endswith("-item"):
                guns[player_id] = None
    lists += [(player_id, listed_items(report)) for player_id, (_, report) in full_reports]
    # The last list of a player decides. A later record of them without a list hides nothing.
    return guns | {player_id: carried_gun(items) for player_id, items in lists if items is not None}


def event_effects(event, player_id, delta) -> tuple[set[str], dict[str, int | None]]:
    """Identify which replay fields this action owns inside a broader player observation.

    For charges, also say what the action itself did to them. An amount that can't be read is None.
    """
    kind = event["type"]
    actor, target = event_object(event, "actor"), event_object(event, "target")
    if kind in KILL_EVENTS or kind in RESPAWN_EVENTS:
        return ({"alive"} if player_id == target.get("id") else set()), {}
    if kind == "player-used-ability" or is_spike_action(event):
        return set(), {}

    # Other actions can change the life status and charges of a player involved in them. A name, agent or position only
    # says who the player is and where they stood.
    for entity in (actor, target):
        if entity.get("type") == "player" and entity.get("id") == player_id:
            own = as_object(as_object(entity.get("stateDelta")).get("game"))
            # The action's own record says what it changed. Without a status or charge there, the player's report does.
            changed = own if "alive" in own or listed_changes(own) else delta
            fields = {"alive"} & changed.keys()
            if "abilities" in changed and not changed["abilities"]:
                fields.add("abilities")
            return fields, {key: net_change(changes) for key, changes in listed_changes(changed).items()}
    return set(), {}


def measured_cast_change(event, supplement) -> int | None:
    consumed = supplement.get(text_id(event), CastSample()).consumed
    if consumed is not None:
        return -consumed
    return charge_change(event_object(event, "target", "stateDelta").get("charges"))


def cast_charge_increment(event, supplement, earlier, cast, listed) -> tuple[int | None, bool]:
    """Return the signed change and whether the source measured the cast itself."""
    change = measured_cast_change(event, supplement)
    if change is not None:
        return change, True
    if earlier is not None and cast.charges_left is not None:
        return cast.charges_left - earlier, False
    return only_change(listed, -1), False


@dataclass
class ReplayFrame:
    at: datetime
    previous_event_at: datetime | None
    players: list[PlayerUpdate]
    action: RoundEvent | None
    # What this action itself did to each player's charges, by ability. None is an amount the feed doesn't give.
    own_changes: dict[str, dict[str, int | None]]
    measured_cost: bool
    # Whether the feed recorded a readable time for the event, as on its action.
    time_recorded: bool = True
    reversed_action: bool = False
    # The players the event finds in the place they were already in, and, with None, those it should place but doesn't.
    still: dict[str, bool | None] = field(default_factory=dict)

    def undone(self, player_id) -> dict[str, int | None] | None:
        """The player's charge changes that an undo takes back. None while this action stands."""
        return self.own_changes.get(player_id, {}) if self.reversed_action else None


@dataclass
class RoundEnd:
    clock_before: datetime | None
    recorded_at: datetime | None
    event: dict
    teams: list
    delta_teams: list

    def observe(self, record, at, supplement):
        record.observe_event(self.event, at, self.teams, self.delta_teams, supplement, recorded_at=self.recorded_at)

    def reopen(self, record, undo_time, next_time, following, supplement):
        undo_at = placed_time(undo_time, self.clock_before, next_time)
        at = placed_time(self.recorded_at, self.clock_before, undo_at) if undo_at is not None else None
        self.observe(record, at, supplement)
        # Keep feed order between the corrected end and its undo. A moved or borrowed time is marked by observe_event.
        for source_time, event, teams, delta_teams in following:
            at = placed_time(source_time, at, undo_at)
            record.observe_event(event, at, teams, delta_teams, supplement, recorded_at=source_time)
        return undo_at if undo_at is not None else at


@dataclass
class RoundData:
    number: int
    map_name: str | None = field(default=None, kw_only=True)
    started_at: datetime | None = None
    ended_at: datetime | None = None
    # Whether the feed reported the round's end, even when that end's time can't be read.
    ended: bool = False
    # Whether the feed reported the round's end again after more events, which may have belonged to the round. The
    # round keeps its first end, unless an undo of that end brings those events back.
    ended_again: bool = False
    winner: str | None = None
    reason: str | None = None
    # Each winner with its end reason, and each side for every team, that the final report gives the round. A result
    # that names no winner gives (None, None). The round keeps the last winner and side given.
    results_given: list = field(default_factory=list)
    sides_given: dict = field(default_factory=dict)
    # Whether the round's start replaced an earlier attempt: one the game's events started, even if an undo cancelled
    # it, or one a report had named a winner for. Unless the round then ended at or before the final report, the result
    # that report gives it, sides included, may be for the earlier attempt. The round keeps that result.
    replaces_attempt: bool = False
    # Which of the game's events ended the round, to tell whether a report came after its end.
    end_index: int | None = None
    # Each team's side as the round's own reports give it, in a list of changes or a report of the state. In `sides`,
    # the final report's sides then replace these.
    sides: dict = field(default_factory=dict)
    own_sides: dict = field(default_factory=dict)
    economy: dict = field(default_factory=dict)
    barriers_dropped_at: datetime | None = None
    times_unusable: bool = False
    pending_end: RoundEnd | None = None
    roster: list[ReplayPlayer] = field(default_factory=list)
    # Every team the game's reports gave each roster player, in rounds or outside them. The roster keeps the last one.
    roster_teams: dict[str, set[str]] = field(default_factory=dict)
    states: dict = field(default_factory=dict)
    frames: list[ReplayFrame] = field(default_factory=list)
    reversals: dict[tuple, list[ReplayFrame | None]] = field(default_factory=dict)
    history: dict[str, list[tuple[ReplayFrame, PlayerUpdate]]] = field(default_factory=dict)
    event_at: datetime | None = None
    previous_event_at: datetime | None = None
    # Players whose whole ability inventory a full state reported. A partial state or a delta names only what
    # changed, such as a cast's remaining charges, so it is not an inventory.
    reported_inventory: set[str] = field(default_factory=set)
    # Every team each player was reported on. A replayed state keeps one team per player, even when a single
    # observation lists the player on two teams.
    reported_teams: dict[str, set[str]] = field(default_factory=dict)
    # Every agent each player was reported with, for the same reason.
    reported_agents: dict[str, set[str]] = field(default_factory=dict)

    def resolve_cast_refund(self, frame, event, patches, listed_refund):
        """Direct per-cast evidence wins. Otherwise pair the observed spend with the returning charges."""
        cast = frame.action
        if frame.measured_cost or not isinstance(cast, Cast):
            return
        own_changes = frame.own_changes[cast.player_id]
        inverse = charge_change(event_object(event, "target", "stateDelta").get("charges"))
        if inverse is not None:
            own_changes[cast.ability_id] = -inverse
            return
        for _, player_id, post, delta, full in patches:
            if player_id != cast.player_id:
                continue
            old = self.states.get(player_id, {})
            state, _ = player_state(old, post, {} if full else delta, full, old, {}, None)
            before = (old.get("abilities") or {}).get(cast.ability_id)
            after = (state.get("abilities") or {}).get(cast.ability_id)
            refund = after - before if after is not None and before is not None else listed_refund
            if refund is not None and refund > 0:
                spend = own_changes[cast.ability_id]
                own_changes[cast.ability_id] = -min(-spend, refund) if spend is not None and spend < 0 else -refund
            return

    def reverse_frame(self, frame):
        frame.reversed_action = True
        self.states = self.states.copy()
        changed = {update.player_id for update in frame.players if any(e.owner != "observation" for e in update.edits)}
        for later in takewhile(lambda other: other is not frame, reversed(self.frames)):
            for update in later.players:
                for ability_id, change in frame.own_changes.get(update.player_id, {}).items():
                    update.take_out(ability_id, change)
                    changed.add(update.player_id)
        for player_id in changed:
            self.states.pop(player_id, None)
            for recorded, update in self.history[player_id]:
                update.apply(self.states, recorded.undone(player_id))

    def record_agents(self, teams, delta_teams, full):
        """Add the agent each report of a player with a text id gives, skipping any report it can't read. As for teams,
        an event with the full state gives each player it reports only the agent it reports there."""
        posted = {player["id"] for _, player in readable_player_reports(teams)} if full else set()
        for _, player in readable_player_reports(teams):
            if agent := reported_agent(player):
                self.reported_agents.setdefault(player["id"], set()).add(agent)
        for _, player in readable_player_reports(delta_teams):
            if player["id"] not in posted and (agent := reported_agent(player)):
                self.reported_agents.setdefault(player["id"], set()).add(agent)

    def observe_event(
        self, event, moment: datetime | None, teams, delta_teams, supplement, *, recorded_at: datetime | None
    ):
        kind = event["type"]
        full = event.get("includesFullState", False)
        if kind == "round-!ended-freezetime":
            self.economy.clear()
            self.barriers_dropped_at = None
        elif kind == "round-ended-freezetime":
            self.barriers_dropped_at = moment if recorded_at is not None else None
            if full:
                loadouts = player_loadouts(teams)
                self.economy = {
                    t["id"]: {
                        "money": charge_count(t.get("money")),
                        "loadoutValue": charge_count(t.get("loadoutValue")),
                        "players": loadouts.get(t["id"]),
                    }
                    for t in teams
                }
        for team in delta_teams if isinstance(delta_teams, list) else []:
            # A list of changes can give a side too. One that is not attacker or defender can't be read, so it changes
            # nothing. A report of the state in the same event replaces it below.
            side = team.get("side") if isinstance(team, dict) else None
            if side in SIDES and isinstance(team.get("id"), str):
                self.sides[team["id"]] = self.own_sides[team["id"]] = side
        for team in teams:
            if team.get("side"):
                self.sides[team["id"]] = self.own_sides[team["id"]] = team["side"]
        actor, target = event_object(event, "actor"), event_object(event, "target")
        # An undo pairs with the latest action of its kind by the same actor on the same target.
        key = (kind.replace("-!", "-"), text_id(actor), text_id(target))
        reverse = "-!" in kind
        # The event's reports say which agent each player with an id played, even before the feed clock starts, as the
        # roster lists the players they report either way.
        self.record_agents(teams, delta_teams, full)
        if moment is None:
            # Before the feed clock starts, there is nowhere to put this event. Every report shown after it already
            # includes it, so a later undo of it applies like any report. The round is then missing an event, so Stats
            # leave it out.
            self.times_unusable = True
            return
        if moment != self.event_at:
            # Events reported together share the same previous event time.
            self.previous_event_at, self.event_at = self.event_at, moment
        if moment != recorded_at:
            if not is_late_orb(kind, recorded_at, moment):
                self.times_unusable = True
            # This event follows the earlier reports at this instant. Its move can only happen now.
            self.previous_event_at = moment
        feed_states = self.states
        matched = self.reversals[key].pop() if reverse and self.reversals.get(key) else None

        posts, deltas = {}, {}
        for player_id, (team_id, report) in team_players(teams):
            self.reported_teams.setdefault(player_id, set()).add(team_id)
            if "abilities" in report:
                if not readable_inventory(report["abilities"]):
                    report = report | {"abilities": None}
                elif full:
                    self.reported_inventory.add(player_id)
            posts[player_id] = team_id, report
        for player_id, (team_id, delta) in team_players(delta_teams):
            deltas[player_id] = team_id, delta
            if not full or player_id not in posts:
                self.reported_teams.setdefault(player_id, set()).add(team_id)
        guns = reported_guns(event, team_players(teams) if full else [])
        action = None if reverse else reported_event(event, moment, supplement, recorded_at is not None)
        cast = action if isinstance(action, Cast) else None
        reading, cost, measured, listed = None, None, False, []
        caster, ability_id = text_id(actor), text_id(target)
        # An undo whose caster, ability or readings can't be read gives no reading, and Replay goes on.
        if cast or (kind == "player-!used-ability" and caster is not None and ability_id is not None):
            previous = self.states.get(caster, {})
            caster_team = state_team_id(event_object(event, "actor", "state")) or previous.get("team_id", MISSING)
            _, delta = deltas.get(caster, (None, {}))
            listed = listed_changes(delta).get(ability_id, [])
            if cast:
                previous_cast_charges = (previous.get("abilities") or {}).get(ability_id)
                cost, measured = cast_charge_increment(event, supplement, previous_cast_charges, cast, listed)
                reading = AbilityReading(caster, caster_team, ability_id, cast.charges_left, cost)
            else:
                count = charge_count(event_object(event, "target", "state").get("charges"))
                refund = charge_change(event_object(event, "target", "stateDelta").get("charges"))
                if refund is None and matched is not None:
                    refund = without(0, matched.own_changes[caster][ability_id])
                if refund is None:
                    refund = only_change(listed, 1)
                # An undo matched with its cast already uses the target's change in resolve_cast_refund. With no cast to
                # match, the undo gives back an amount that only its own report can give.
                if count is not None or matched is None:
                    reading = AbilityReading(caster, caster_team, ability_id, count, refund)

        patches = player_patches(posts, deltas, reading, full=full)
        undone = {}
        if matched is not None:
            patches = list(patches)
            self.resolve_cast_refund(matched, event, patches, only_change(listed, 1))
            self.reverse_frame(matched)
            undone = matched.own_changes
        # A kill or respawn says by itself whether its target is alive, with or without a report of that player. Every
        # kill owns a death, including a second kill of an already reported dead player.
        target_alive = False if kind in KILL_EVENTS else True if kind in RESPAWN_EVENTS else None
        affected = text_id(target) if target_alive is not None else None
        edits_by_player = {}
        own_changes = {cast.player_id: {cast.ability_id: cost}} if cast else {}
        if affected is not None:
            edits_by_player[affected] = [Edit("alive", None, target_alive, owner="action")]
            # A death or respawn breaks continuity even without a player report. A later delta cannot use
            # pre-event health. Undo restores it unless a full report independently cleared the reading.
            target_post = posts.get(affected, (None, {}))[1]
            target_delta = deltas.get(affected, (None, {}))[1]
            if (
                not (full and affected in posts)
                and "currentHealth" not in target_post
                and "currentHealth" not in target_delta
            ):
                edits_by_player[affected].append(Edit("health", None, None, "remove", owner="action"))
        placed = set()  # The players whose place this event's report or changes give.
        found = set()  # The players it says were in a place at this time.
        places = {player_id: state.get("position") for player_id, state in self.states.items()}
        # The players the event should place: those it is about, and everyone as the barriers drop. A report can also
        # carry an earlier place on for any other player.
        about = dict.fromkeys(places) if kind == "round-ended-freezetime" else {}
        for role, entity in (("actor", actor), ("target", target)):
            about[text_id(entity)] = about.get(text_id(entity)) or event_place(event, role)
        for team_id, player_id, post, delta, full_player in patches:
            if post.get("position") or delta.get("position"):
                placed.add(player_id)
                if delta.get("position") or player_id in about:
                    found.add(player_id)
            old = self.states.get(player_id, {})
            if player_id == affected:
                # Compare observations against the event so one that agrees with it adds no second change.
                old = old | {"alive": target_alive}
            player_cast = cast if cast and cast.player_id == player_id else None
            state, increments = player_state(
                old,
                post,
                {} if full_player else delta,
                full_player,
                feed_states.get(player_id, {}),
                undone.get(player_id, {}),
                reading if reading is not None and reading.caster == player_id else None,
            )
            if player_id == affected and state.get("alive") is None:
                state["alive"] = target_alive
            if team_id is not MISSING:
                state["team_id"] = team_id
            if player_id in guns:
                state["weapon"] = guns.pop(player_id)
            fields, charges = event_effects(event, player_id, delta)
            # Only a measured change belongs to the action. An omitted or unreadable value stays missing.
            hit = kind.endswith("-damaged-player") and player_id == text_id(target)
            if (player_id == affected or hit) and state.get("health") is not None:
                fields.add("health")
            changes = listed_changes(delta)
            # Where the change an action made isn't given or can't be read, the counts before and after it can say it.
            before, after = old.get("abilities") or {}, state.get("abilities") or {}
            if charges:
                own_changes[player_id] = {
                    key: without(after.get(key), before.get(key)) if change is None else change
                    for key, change in charges.items()
                }
            elif player_cast and cost is None and listed in ([], [None]):
                spent = without(after.get(ability_id), before.get(ability_id))
                # A count that isn't lower holds a gain too, so it doesn't say what the cast took.
                if spent is not None and spent < 0:
                    own_changes[player_id] = {ability_id: spent}
            # The abilities whose reported change can hold more than the action's own.
            mixed = {k for k in charges.keys() & changes.keys() if charges[k] not in (None, net_change(changes[k]))}
            # Changes that clear the abilities aren't the cast's doing, so an undo doesn't bring its ability back.
            if player_cast and (full_player or ability_id in after):
                mixed = {ability_id}
            # The abilities whose count the player's report gives, not only a change. A full report gives every count it
            # has, so there an ability without one is reported as unknown.
            reported = {a["id"] for a in post.get("abilities") or [] if full_player or "charges" in a}
            edits = list(edits_for_player(old, state, increments, fields, charges, mixed, changes, reported))
            # Replay a change against the corrected balance if an earlier action is undone.
            # The undo's own delta is different: player_state measured it against the pre-undo feed.
            relative_health = not full_player and "currentHealth" not in post and "currentHealth" in delta
            undo_health = matched is not None and any(
                edit.field == "health" and edit.owner == "action"
                for update in matched.players
                if update.player_id == player_id
                for edit in update.edits
            )
            restored = old.get("health")
            if relative_health and player_id != affected and (not undo_health or restored is not None):
                edits = [edit for edit in edits if edit.field != "health"]
                # Removing the hit already restored its HP. Record only the remaining change so
                # undoing an earlier hit can still change the balance this frame builds on.
                change = (
                    without(state.get("health"), restored) if undo_health else charge_change(delta["currentHealth"])
                )
                if change != 0:
                    # A hit belongs to its target even when a previous undo is needed to know their HP.
                    owner = "action" if hit else "observation"
                    edits.append(Edit("health", None, change, "add", owner))
            # Keep independent readings even if unchanged, including omitted health in a full report.
            elif (full_player or "currentHealth" in post or "currentHealth" in delta) and not any(
                edit.field == "health" for edit in edits
            ):
                owner = "action" if "health" in fields else "observation"
                operation = "set" if "health" in state else "remove"
                edits.append(Edit("health", None, state.get("health"), operation, owner))
            edits_by_player.setdefault(player_id, []).extend(edits)
        for player_id, gun in guns.items():  # The event names these players without a report of them.
            if gun != self.states.get(player_id, {}).get("weapon"):
                edits_by_player.setdefault(player_id, []).append(Edit("weapon", None, gun))
        players = [PlayerUpdate(pid, tuple(edits)) for pid, edits in edits_by_player.items() if edits]
        for update in players:
            update.apply(self.states)
        if isinstance(action, Spike) and action.actor_position is None:
            # The event's own record of the player can lack the place its team's report or changes give. Replay then
            # draws the player there, so the spike action was there too.
            if action.player_id in placed:
                action.actor_position = own_position(self.states.get(action.player_id, {}).get("position"))
        if isinstance(action, Spike) and action.action.lower() == "player-completed-plantbomb":
            action.site, action.site_status = plant_site(places_for_map(self.map_name), action.actor_position)
        still = {}
        for player_id, place in places.items():
            if place and player_id in found:
                if place == self.states[player_id].get("position"):
                    still[player_id] = True
            elif place and player_id in about:
                if about[player_id] in (None, own_position(place)):
                    still[player_id] = True if about[player_id] else None
        frame = None
        if players or action or still:
            frame = ReplayFrame(
                moment,
                self.previous_event_at,
                players,
                action,
                own_changes,
                measured,
                recorded_at is not None,
                still=still,
            )
            self.frames.append(frame)
            for update in players:
                self.history.setdefault(update.player_id, []).append((frame, update))
        if not reverse:
            # An undo takes no gun back, so an event that changed only guns leaves nothing to undo.
            undoable = action or any(edit.field != "weapon" for update in players for edit in update.edits)
            self.reversals.setdefault(key, []).append(frame if undoable else None)

    def summary(self, game, score_after):
        teams = []
        for team in game.teams:
            economy = self.economy.get(team.id, {})
            teams.append(
                RoundTeam(
                    team_id=team.id,
                    side=self.sides.get(team.id),
                    credits=economy.get("money"),
                    loadout_value=economy.get("loadoutValue"),
                )
            )
        return Round(
            number=self.number,
            started_at=self.started_at,
            ended_at=self.ended_at,
            winner_team_id=self.winner,
            end_reason=self.reason,
            teams=teams,
            score_after=score_after,
            clock=round_clock(
                self.started_at,
                self.barriers_dropped_at,
                self.ended_at,
                (frame.action for frame in self.frames if frame.action and not frame.reversed_action),
                times_unusable=self.times_unusable,
            ),
        )

    def replay(self, *, every_player=False) -> Iterator[tuple[list[PlayerSample], RoundEvent | None]]:
        """Each frame's player samples and event, in feed order, which can differ from time order within an instant.

        Stats read only the players whose team this round's own records give. With `every_player`, the game's roster
        gives the team of anyone else, such as a player whom only a kill names.
        """
        teams = {player.player_id: player.team_id for player in self.roster if player.team_id} if every_player else {}
        states, alive, guns = {}, {}, {}
        screens_seen = set()
        for frame in self.frames:
            action = None if frame.reversed_action else frame.action
            if isinstance(action, Cast) and name_key(action.ability_id) == "toxicscreen":
                # A switch-on and a deployment look alike. Inspect the inventory *before* this frame:
                # an earlier frame can share its time, and the cast's own update can spend the screen.
                pid = action.player_id
                abilities = states.get(pid, {}).get("abilities") or {}
                spent = any(name_key(key) == "toxicscreen" and count == 0 for key, count in abilities.items())
                deploy = (
                    pid not in screens_seen and action.time_recorded and action.cast_position is not None and not spent
                )
                action = action.model_copy(update={"screen_deploy": deploy})
                screens_seen.add(pid)
            samples = []
            for change in frame.players:
                state = change.apply(states, frame.undone(change.player_id))
                if state is not None and "team_id" not in state and change.player_id in teams:
                    state = state | {"team_id": teams[change.player_id]}
                if state is not None and "team_id" in state:
                    sample = change.sample(frame.at, frame.previous_event_at, state)
                    sample._time_recorded = frame.time_recorded
                    if sample.alive is not None:
                        alive[sample.player_id] = sample.alive
                    known = guns.get(sample.player_id)
                    # A dead player can't pick anything up, so a main gun listed now is one they had when they died. A
                    # sidearm alone can be what was left after they dropped it, so that only replaces a sidearm.
                    if alive.get(sample.player_id) is False and (
                        sample.weapon is None or (sample.weapon in SIDEARMS and known not in SIDEARMS)
                    ):
                        sample.weapon = known
                    guns[sample.player_id] = sample.weapon
                    samples.append(sample)
            yield samples, action

    def timeline(self, game_id, *, every_player=False):
        samples = []
        actions = []
        still: dict[tuple[datetime, str], bool | None] = {}
        last: dict[str, PlayerSample] = {}
        for frame, (frame_samples, action) in zip(self.frames, self.replay(every_player=every_player), strict=True):
            samples += frame_samples
            if action:
                actions.append(action)
            last |= {sample.player_id: sample for sample in frame_samples}
            # Where Replay gave the event this time, nobody was recorded anywhere at it.
            if frame.previous_event_at != frame.at:
                for player_id, there in frame.still.items():
                    if player_id in last and last[player_id].alive:
                        still[frame.at, player_id] = still.get((frame.at, player_id)) or there
        return Timeline(
            roster=self.roster,
            game_id=game_id,
            round_number=self.number,
            players=sorted(samples, key=lambda p: p.at) or None,
            still=[StillThere(at=at, player_id=pid, there=there) for (at, pid), there in sorted(still.items())],
            events=sorted(actions, key=lambda e: e.at) if self.started_at else None,
        )


MAP_EVENT_ROLES = {
    "series-started-game": "target",
    "series-ended-game": "target",
    "game-started-round": "actor",
    "game-ended-round": "actor",
    "series-!started-game": "target",
    "series-!ended-game": "target",
    "game-!started-round": "actor",
    "game-!ended-round": "actor",
}


def map_id(entity) -> str | None:
    game_id = entity.get("id") if isinstance(entity, dict) else None
    return game_id if isinstance(game_id, str) and game_id.strip() else None


def event_kind(event) -> str:
    """An event's type. A type that is missing, blank or not text can't be read, so neither can the event: read as an
    event of no kind, a kill or a plant would go uncounted and look like none happened."""
    kind = event.get("type") if isinstance(event, dict) else None
    if not isinstance(kind, str) or not kind.strip():
        raise ValueError("A match feed event has no type.")
    return kind


def routing_games(report) -> list:
    games = report.get("games") if isinstance(report, dict) else None
    return [game for game in games if map_id(game) is not None] if isinstance(games, list) else []


def game_events(envelopes: Iterable, entry: Entry, observe: Callable[[dict, dict, bool], None] | None = None):
    """Select the requested feed session and map, even when full snapshots include earlier maps.

    `observe` gets every event of the session, this map's state in its report, and whether the event is this map's own.
    """
    session = 0
    current_game = None
    for envelope in envelopes:
        events = envelope["events"]
        if not session or any(event_kind(e) == "grid-started-feed" for e in events):
            session += 1
            current_game = None
        if session > entry.session:
            break
        if session != entry.session:
            continue
        for event in events:
            kind = event["type"]
            # An event goes to the map named by its own record (for map and round starts, ends and their
            # reversals), else the last map in its changes, else the only map in its report, in that order.
            # If it names none, it goes to the map in progress. The first named map sets the map in progress.
            # After that, only a game start naming its own map or a round start with a readable number can switch
            # maps. Only entries with map IDs count here.
            games = routing_games(event.get("seriesState"))
            changed = routing_games(event.get("seriesStateDelta"))
            role = MAP_EVENT_ROLES.get(kind)
            own_map = map_id(event.get(role)) if role else None
            named_game = (
                own_map or (map_id(changed[-1]) if changed else None) or (map_id(games[0]) if len(games) == 1 else None)
            )
            starts_map = kind == "series-started-game" and own_map is not None
            starts_round = kind == "game-started-round" and round_number(event.get("target")) is not None
            if named_game and (current_game is None or starts_map or starts_round):
                current_game = named_game
            own = (named_game or current_game) == entry.grid_id
            state = next((g for g in games if map_id(g) == entry.grid_id), {})
            if observe is not None:
                observe(event, state, own)
            if own:
                delta = next((g for g in changed if map_id(g) == entry.grid_id), {})
                yield envelope.get("occurredAt"), event, state, delta


ROUND_UNDOS = {"game-!started-round", "game-!ended-round"}


def ignored_boundary(event, round_order) -> bool:
    """Rounds are played in order, so an undo for any round but the latest, or for no round, changes nothing.

    Nor does an end that names an earlier round. `round_order` holds the started round numbers, the latest last.
    """
    kind = event["type"]
    if kind not in ROUND_UNDOS and kind != "game-ended-round":
        return False
    number = round_number(event.get("target") or {})
    latest = next(reversed(round_order), None)
    if kind == "game-ended-round":
        return number in round_order and number != latest
    return number is None or number != latest


def follow_round_order(round_order: list[int], event) -> None:
    """Change the started round numbers as the reader changes its rounds."""
    kind = event["type"]
    if kind == "game-started-round":
        number = round_number(event.get("target") or {})
        if number is not None:
            if number in round_order:
                round_order.remove(number)
            round_order.append(number)
    elif kind == "game-!started-round" and not ignored_boundary(event, round_order):
        round_order.pop()


class GameEventStream:
    """Read in feed order. An end undo may look ahead through the next readable time."""

    def __init__(self, events):
        self.events = iter(events)
        self.buffer = deque()

    def __iter__(self):
        return self

    def __next__(self):
        return self.buffer.popleft() if self.buffer else next(self.events)

    def next_readable_time(self, rounds) -> datetime | None:
        """The time of the next event that counts. An undo or end the reader will ignore is passed over."""
        round_order = list(rounds)
        index = 0
        while True:
            if index == len(self.buffer):
                item = next(self.events, None)
                if item is None:
                    return None
                self.buffer.append(item)
            recorded_at, event, _, _ = self.buffer[index]
            index += 1
            if ignored_boundary(event, round_order):
                continue
            if recorded_at is not None:
                return recorded_at
            follow_round_order(round_order, event)


def round_number(target: object) -> int | None:
    """A whole number above 0: the round's sequence number, or else the digits at the end of its ID."""
    target = as_object(target)
    number = as_object(target.get("state")).get("sequenceNumber")
    if type(number) is int and number > 0:
        return number
    suffix = (text_id(target) or "").rsplit("-", 1)[-1]
    try:
        return int(suffix) or None if suffix.isdecimal() else None
    except ValueError:  # Python doesn't read a number of thousands of digits.
        return None


class InvalidRounds(ValueError):
    """A round record that prevents importing a complete game."""


def require_round_number(number):
    if type(number) is not int or number < 1:
        raise InvalidRounds("A round is missing a valid round number.")


def check_round_boundary(kind, target, rounds, current, ended):
    if kind not in {"game-started-round", "game-ended-round", "game-!started-round", "game-!ended-round"}:
        return
    number = round_number(target)
    require_round_number(number)
    if kind in {"game-!started-round", "game-!ended-round"}:
        ended.discard(number)
    elif kind == "game-started-round":
        if number in rounds or number in ended:
            raise InvalidRounds("The file starts the same round more than once.")
        if rounds and number < next(reversed(rounds)):
            raise InvalidRounds("The file starts the rounds out of order.")
    else:
        if number in ended:
            raise InvalidRounds("The file ends the same round more than once.")
        if current is not None and current.number != number:
            raise InvalidRounds("A round ends with a different number from the one that started.")
        ended.add(number)


def copy_roster(roster, roster_teams):
    """A copy of the roster and the teams reported for each player, for a later round start to go back to."""
    return (
        {player_id: player.model_copy() for player_id, player in roster.items()},
        {player_id: set(found) for player_id, found in roster_teams.items()},
    )


def names_winner(segments, number: int) -> bool:
    """Whether a report's results name a winner for the round. Anything that can't be read names none."""
    for segment in segments if isinstance(segments, list) else []:
        if not isinstance(segment, dict) or segment.get("type") != "round":
            continue
        teams = segment.get("teams")
        if round_number(segment | {"state": segment}) == number and isinstance(teams, list):
            if any(isinstance(team, dict) and team.get("won") is True for team in teams):
                return True
    return False


def read_game(
    entry: Entry, *, check_rounds: bool = False, observe: Callable[[dict, dict, bool], None] | None = None
) -> tuple[GameDetail, dict[int, RoundData]]:
    """Read a game's rounds. In the same pass, `observe` follows the whole series, as `game_events` says."""
    supplement = supplement_casts(entry)
    rounds = {}
    current = None
    final_segments = []
    # Which of the game's events reported those results.
    results_index = -1
    # The rounds whose start or end was undone since those results were reported.
    undone_results = set()
    ended = set()
    latest_time = None
    clock_before_round = {}
    # Every round number a start was recorded for, even one an undo cancelled, as a report can still give the result
    # of that attempt.
    attempted = set()
    closed = None
    after_end = []
    roster = {}
    roster_teams = {}
    # The roster and the teams reported for each player before each round's start, for a cancelled start to go back
    # to.
    roster_before_round = {}
    events = GameEventStream(
        (parse_event_time(at), event, game, delta)
        for at, event, game, delta in game_events(records(entry.feed), entry, observe)
    )
    for index, (recorded_at, event, game, delta) in enumerate(events):
        kind = event["type"]
        target = event.get("target") or {}
        if check_rounds:
            check_round_boundary(kind, target, rounds, current, ended)
        if ignored_boundary(event, rounds):
            # It changes no round and not the clock, so the round in progress keeps its events, their times and its
            # own end.
            continue
        before_event = latest_time
        latest_time = placed_time(recorded_at, before_event)
        boundary_time = latest_time if recorded_at is not None else None
        full = event.get("includesFullState", False)
        teams = game.get("teams") or []
        delta_teams = delta.get("teams") or []
        if kind == "game-started-round" and (number := round_number(target)) is not None:
            if number in roster_before_round and next(reversed(rounds), None) == number:
                # A new start of the latest round replaces its earlier attempt, as below, so that attempt's reports are
                # taken back with it, as a cancelled start's are.
                roster, roster_teams = copy_roster(*roster_before_round[number])
            roster_before_round[number] = copy_roster(roster, roster_teams)
        elif kind == "game-!started-round" and (number := round_number(target)) in roster_before_round:
            # The cancelled attempt's reports are taken back with it, as its round is.
            roster, roster_teams = roster_before_round.pop(number)
        record_roster(roster, event, teams, delta_teams, roster_teams)
        if full and "segments" in game:
            final_segments = game["segments"] or []
            results_index = index
            undone_results.clear()
        elif kind in ROUND_UNDOS:
            undone_results.add(round_number(target))
        if kind in {"game-started-round", "series-started-game", "series-ended-game"} or (
            kind == "game-!started-round" and closed is not None and closed.number == round_number(target)
        ):
            closed = None
            after_end.clear()
        if kind == "game-!started-round":
            number = round_number(target)
            rounds.pop(number, None)
            # A replacement attempt follows the last event before the cancelled start.
            if number in clock_before_round:
                latest_time = clock_before_round.pop(number)
            if current and current.number == number:
                current = None
            continue
        if kind == "game-!ended-round":
            # The undo is for the latest round, so it reopens that round.
            current = rounds[round_number(target)]
            current.ended, current.ended_at = False, None
            if current.pending_end:
                end = current.pending_end
                next_time = events.next_readable_time(rounds) if recorded_at is not None else None
                latest_time = end.reopen(
                    current, recorded_at, next_time, after_end if current is closed else (), supplement
                )
                if current is closed:
                    # The events since the round's first end are back in the round, so its later ends are not in doubt.
                    current.ended_again = False
                    closed = None
                    after_end.clear()
                current.pending_end = None
        if kind == "game-started-round":
            number = round_number(target)
            current = (
                RoundData(number, started_at=boundary_time, map_name=entry.game.map) if number is not None else None
            )
            if current:
                # The start replaces an earlier attempt when one was started, even if an undo cancelled it, or when a
                # report already named the round's winner, as that is for an earlier attempt.
                current.replaces_attempt = number in attempted or names_winner(final_segments, number)
                attempted.add(number)
                # A start makes its round the latest one, even when it reuses a round number.
                rounds.pop(number, None)
                rounds[number] = current
                clock_before_round[number] = before_event
        if current is None:
            if closed is not None:
                if kind == "game-ended-round" and after_end and round_number(target) == closed.number:
                    # The events since the round's first end may have belonged to it.
                    closed.ended_again = True
                after_end.append((recorded_at, event, teams, delta_teams))
            continue
        if kind == "game-ended-round":
            # A later undo may move this end earlier. Keep its original time until its placement is settled.
            current.pending_end = RoundEnd(before_event, recorded_at, event, teams, delta_teams)
            current.ended, current.ended_at, current.end_index = True, boundary_time, index
            closed = current
            after_end.clear()
            current = None
        else:
            current.observe_event(event, latest_time, teams, delta_teams, supplement, recorded_at=recorded_at)

    for record in rounds.values():
        if record.pending_end:
            end = record.pending_end
            end.observe(record, placed_time(end.recorded_at, end.clock_before), supplement)
            record.pending_end = None
        if record.ended and record.end_index is not None and record.end_index <= results_index:
            # The final report came at or after the round's end, so the result it gives is this attempt's.
            record.replaces_attempt = False

    result_numbers = set()
    team_ids = {team.id for team in entry.game.teams}
    for segment in final_segments:
        if segment.get("type") != "round":
            continue
        # A result gives its number itself, not in a state.
        number = round_number(segment | {"state": segment})
        if check_rounds:
            require_round_number(number)
            if number in result_numbers:
                raise InvalidRounds("The file contains two results for the same round.")
            result_numbers.add(number)
        if number is None:
            continue
        if number not in rounds:
            if number in undone_results:
                continue
            rounds[number] = RoundData(number, map_name=entry.game.map)
        result = rounds[number]
        named_winner = False
        for team in segment.get("teams") or []:
            if team.get("side"):
                if team["side"] not in (given := result.sides_given.setdefault(team["id"], [])):
                    given.append(team["side"])
                result.sides[team["id"]] = team["side"]
            if team.get("won") is True and number not in undone_results:
                if check_rounds and (result.winner is not None or team["id"] not in team_ids):
                    raise InvalidRounds("A round result must name a single winning team from this game.")
                result.winner = team["id"]
                result.reason = team.get("winType") or None
                result.results_given.append((result.winner, result.reason))
                named_winner = True
        if not named_winner:
            result.results_given.append((None, None))

    if check_rounds and not ended.issubset(rounds):
        raise InvalidRounds("A round ends without a matching start or result.")
    players = list(roster.values())
    for record in rounds.values():
        record.roster = players
        record.roster_teams = roster_teams
    scores = running_score(((n, r.winner) for n, r in rounds.items()), [team.id for team in entry.game.teams])
    summaries = [rounds[n].summary(entry.game, scores[n]) for n in sorted(rounds)]
    return GameDetail(game=entry.game, rounds=summaries or None), rounds
