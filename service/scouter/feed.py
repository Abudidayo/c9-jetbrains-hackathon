from collections import deque
from collections.abc import Iterable, Iterator
from compression import zstd
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

import orjson

from .catalog import Entry
from .models import (
    Cast,
    GameDetail,
    Kill,
    PlayerSample,
    ReplayPlayer,
    Round,
    RoundEvent,
    RoundTeam,
    Spike,
    Timeline,
)
from .replay import Edit, PlayerUpdate, edits_for_player, position
from .score import running_score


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
    """An actor's or target's ID when it is text. Any other ID can't be read and counts as missing."""
    entity_id = entity.get("id")
    return entity_id if isinstance(entity_id, str) else None


def state_team_id(state):
    """A team ID from an actor's or target's state when it is nonblank text. Any other value counts as missing."""
    team_id = state.get("teamId")
    return team_id if isinstance(team_id, str) and team_id.strip() else None


def supplement_casts(entry: Entry) -> dict:
    if not entry.supplement:
        return {}
    return {
        cast["grid_event_id"]: (
            position((cast.get("interpolated") or {}).get("position")),
            charge_count(cast.get("charges_consumed")),
        )
        for cast in records(entry.supplement)
        if cast["game_id"] == entry.grid_id and cast.get("in_grid")
    }


KILL_EVENTS = {
    "player-killed-player": "kill",
    "player-teamkilled-player": "teamkill",
    "player-selfkilled-player": "selfkill",
}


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


def reported_event(event, at, supplement, time_recorded):
    kind = event["type"]
    actor, target = event_object(event, "actor"), event_object(event, "target")
    if kind == "player-used-ability":
        state = event_object(event, "actor", "state")
        precise, _ = supplement.get(event["id"], (None, None))
        point = precise or position(state.get("position") or as_object(state.get("game")).get("position"))
        return Cast(
            at=at,
            time_recorded=time_recorded,
            player_id=actor["id"],
            ability_id=target["id"],
            charges_left=charge_count(event_object(event, "target", "state").get("charges")),
            cast_position=point,
            position_source="supplement" if precise else "feed" if point else None,
        )
    if kind in KILL_EVENTS:
        return Kill(
            at=at, time_recorded=time_recorded, killer_id=actor["id"], victim_id=target["id"], label=KILL_EVENTS[kind]
        )
    if "Bomb" in kind:
        return Spike(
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


def readable_player_reports(teams):
    """Read what can be identified from a report that is not being played back."""
    for team in teams if isinstance(teams, list) else []:
        players = team.get("players") if isinstance(team, dict) else None
        for player in players if isinstance(players, list) else []:
            if isinstance(player, dict) and isinstance(player.get("id"), str):
                yield team.get("id"), player


def record_roster(roster, event, teams, delta_teams):
    """Keep each player's last known name and team, including reports outside round playback.

    The roster only fills gaps in labels, so anything it can't read is skipped and never stops the replay.
    """

    def remember(player_id, name, team_id):
        if not isinstance(player_id, str) or not player_id:
            return
        player = roster.get(player_id)
        if player is None:
            player = roster[player_id] = ReplayPlayer(player_id=player_id, name=None, team_id=None)
        if isinstance(name, str) and name != player.name and name.strip():
            player.name = name
        if isinstance(team_id, str) and team_id.strip() and team_id != player.team_id:
            player.team_id = team_id

    for entity in (event.get("actor"), event.get("target")):
        if isinstance(entity, dict) and entity.get("type") == "player":
            state = entity.get("state")
            state = state if isinstance(state, dict) else {}
            remember(entity.get("id"), state.get("name"), state.get("teamId"))
    for reports in (delta_teams, teams):
        for team_id, player in readable_player_reports(reports):
            remember(player["id"], player.get("name"), team_id)


def player_patches(teams, delta_teams, target_reading, caster_team, target_change, *, full):
    """Pair player reports by identity. A cast target can also report the caster's remaining charges."""
    posts = dict(team_players(teams))
    deltas = dict(team_players(delta_teams))
    target_only_player = None
    if target_reading is not None:
        caster, ability_id, charges_left = target_reading
        delta_team, delta = deltas.get(caster, (caster_team, {}))
        team, post = posts.get(caster, (delta_team, {}))
        report = delta | post
        # Explicit null and empty inventories take precedence. If the inventory reports
        # a charge change, ability_changes can resolve it alongside the cast reading.
        accepts_target_count = "abilities" not in report or bool(report["abilities"])
        has_charge_delta = any(a["id"] == ability_id and "charges" in a for a in delta.get("abilities") or [])
        if team and accepts_target_count and not has_charge_delta:
            if caster not in posts:
                # A reading only on the ability does not replace the rest of its owner's state.
                target_only_player = caster
            if charges_left is None and target_change is not None:
                ability = {"id": ability_id, "charges": target_change}
                deltas[caster] = team, delta | {"abilities": [*delta.get("abilities", []), ability]}
            else:
                ability = {"id": ability_id, "charges": charges_left}
                posts[caster] = team, post | {"abilities": [ability, *post.get("abilities", [])]}

    for player_id, (team_id, post) in posts.items():
        _, delta = deltas.pop(player_id, (team_id, {}))
        yield team_id, player_id, post, delta, full and player_id != target_only_player
    for player_id, (team_id, delta) in deltas.items():
        yield team_id, player_id, {}, delta, full and player_id != target_only_player


def charge_after(previous, increment):
    return previous + increment if previous is not None and increment is not None else None


def ability_changes(previous, feed_charges, post, delta, full, *, cast=None, measured_cast_increment=None):
    charges = {} if full else previous.copy()
    increments = {}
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
            increments[key] = charge_after(increments.get(key, 0), change)
            # A balance worked out below 0 can't be right, so it is unknown.
            charges[key] = charge_count(charge_after(feed_charges.get(key), increments[key]))

    if cast is not None and cast.charges_left is not None and measured_cast_increment is not None:
        key = cast.ability_id
        inventory_increment = increments.get(key)
        if feed_charges.get(key) is None and inventory_increment is not None:
            # The target reports the count after the cast. Apply the rest of the frame's change.
            charges[key] = charge_count(cast.charges_left + (inventory_increment - measured_cast_increment))
            del increments[key]

    for ability in post.get("abilities") or []:
        key = ability["id"]
        if "charges" in ability:
            increments.pop(key, None)
            charges[key] = charge_count(ability["charges"])
        else:
            charges.setdefault(key, None)

    # Deltas across a reversal refer to a different starting balance. The two absolute
    # readings will establish the corrected movement when both are known.
    for key in list(increments):
        if previous.get(key) != feed_charges.get(key):
            del increments[key]
    return charges, increments


def player_state(old, post, delta, full, feed_state, *, cast=None, measured_cast_increment=None):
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

    increments = {}
    if "abilities" in patch and not patch["abilities"]:
        state["abilities"] = {} if patch["abilities"] == [] else None
    elif patch.get("abilities"):
        previous = old.get("abilities") or {}
        feed_charges = feed_state.get("abilities") or {}
        state["abilities"], increments = ability_changes(
            previous, feed_charges, post, delta, full, cast=cast, measured_cast_increment=measured_cast_increment
        )
    return state, increments


def event_effects(event, player_id, delta):
    """Identify which replay fields this action owns inside a broader player observation."""
    kind = event["type"]
    actor, target = event_object(event, "actor"), event_object(event, "target")
    if kind in KILL_EVENTS or kind in {"game-respawned-player", "player-respawned-player"}:
        return ({"alive"} if player_id == target.get("id") else set()), set()
    if kind == "player-used-ability":
        return set(), ({target["id"]} if player_id == actor.get("id") else set())
    if "Bomb" in kind:
        return set(), set()

    # For other actions, only explicitly changed fields of a player involved in the action are attributable.
    for entity in (actor, target):
        if entity.get("type") == "player" and entity.get("id") == player_id:
            changed = as_object(as_object(entity.get("stateDelta")).get("game")) | delta
            fields = {"name", "position", "alive"} & changed.keys()
            if "character" in changed:
                fields.add("agent")
            if "abilities" in changed and not changed["abilities"]:
                fields.add("abilities")
            return fields, {a["id"] for a in changed.get("abilities") or [] if "charges" in a}
    return set(), set()


def measured_cast_change(event, supplement) -> int | None:
    _, consumed = supplement.get(event.get("id"), (None, None))
    if consumed is not None:
        return -consumed
    return charge_change(event_object(event, "target", "stateDelta").get("charges"))


def cast_charge_increment(event, supplement, earlier, cast) -> tuple[int | None, bool]:
    """Return the signed change and whether the source measured the cast itself."""
    change = measured_cast_change(event, supplement)
    if change is not None:
        return change, True
    if earlier is not None and cast.charges_left is not None:
        return cast.charges_left - earlier, False
    return None, False


@dataclass
class SkippedAction:
    """Fields and ability charges owned by an action before the first readable time."""

    effects: dict[str, tuple[set[str], set[str]]]
    cast_ability: str | None = None
    cast_change: int | None = None

    @classmethod
    def from_event(cls, event, delta_teams, supplement):
        actor, target = event_object(event, "actor"), event_object(event, "target")
        kind = event["type"]
        if kind == "player-used-ability":
            return cls({text_id(actor): (set(), set())}, text_id(target), measured_cast_change(event, supplement))

        effects = {}
        deltas = {player["id"]: player for _, player in readable_player_reports(delta_teams)}
        for entity in (actor, target):
            player_id = text_id(entity)
            if not player_id or entity.get("type") != "player":
                continue
            fields, charges = effects.setdefault(player_id, (set(), set()))
            entity_delta = as_object(entity.get("stateDelta"))
            for changed in (deltas.get(player_id, {}), entity_delta, as_object(entity_delta.get("game"))):
                fields.update(changed.keys() & {"name", "alive", "position", "character"})
                if "abilities" in changed and not changed["abilities"]:
                    fields.add("abilities")
                charges.update(
                    a["id"]
                    for a in changed.get("abilities") or []
                    if isinstance(a, dict) and isinstance(a.get("id"), str) and "charges" in a and a["charges"] != 0
                )
        if kind in KILL_EVENTS or kind in {"game-respawned-player", "player-respawned-player"}:
            fields, _ = effects.setdefault(text_id(target), (set(), set()))
            fields.add("alive")
        return cls(effects)

    def independent_delta(self, player_id, delta):
        fields, charges = self.effects[player_id]
        kept = {key: value for key, value in delta.items() if key not in fields}
        abilities = kept.get("abilities")
        if not abilities:
            return kept
        others = []
        cast_amounts = []
        for ability in abilities:
            key = ability["id"]
            if key == self.cast_ability and "charges" in ability:
                cast_amounts.append(charge_change(ability["charges"]))
            elif key not in charges or "charges" not in ability:
                others.append(ability)
        if cast_amounts:
            # The undo's net change includes the refund. Remove just that measured amount once.
            rest = None if self.cast_change is None or None in cast_amounts else sum(cast_amounts) + self.cast_change
            if rest != 0:
                others.append({"id": self.cast_ability, "charges": rest})
        if others:
            kept["abilities"] = others
        else:
            # An empty list is a real inventory clear. Removing a refund must not create one.
            del kept["abilities"]
        return kept


@dataclass
class ReplayFrame:
    at: datetime
    previous_event_at: datetime | None
    players: list[PlayerUpdate]
    action: RoundEvent | None
    cast_increment: int | None
    measured_cost: bool
    reversed_action: bool = False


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
    started_at: datetime | None = None
    ended_at: datetime | None = None
    # Whether the feed reported the round's end, even when that end's time can't be read.
    ended: bool = False
    winner: str | None = None
    reason: str | None = None
    sides: dict = field(default_factory=dict)
    economy: dict = field(default_factory=dict)
    barriers_dropped_at: datetime | None = None
    times_unusable: bool = False
    pending_end: RoundEnd | None = None
    roster: list[ReplayPlayer] = field(default_factory=list)
    states: dict = field(default_factory=dict)
    frames: list[ReplayFrame] = field(default_factory=list)
    reversals: dict[tuple, list[ReplayFrame | SkippedAction | None]] = field(default_factory=dict)
    history: dict[str, list[tuple[ReplayFrame, PlayerUpdate]]] = field(default_factory=dict)
    event_at: datetime | None = None
    previous_event_at: datetime | None = None
    # Players whose whole ability inventory a full state reported. A partial state or a delta names only what
    # changed, such as a cast's remaining charges, so it is not an inventory.
    reported_inventory: set[str] = field(default_factory=set)
    # Every team each player was reported on. A replayed state keeps one team per player, even when a single
    # observation lists the player on two teams.
    reported_teams: dict[str, set[str]] = field(default_factory=dict)

    def resolve_cast_refund(self, frame, event, patches):
        """Direct per-cast evidence wins. Otherwise pair the observed spend with the returning charges."""
        cast = frame.action
        if frame.measured_cost or not isinstance(cast, Cast):
            return
        inverse = charge_change(event_object(event, "target", "stateDelta").get("charges"))
        if inverse is not None:
            frame.cast_increment = -inverse
            return
        for _, player_id, post, delta, full in patches:
            if player_id != cast.player_id:
                continue
            old = self.states.get(player_id, {})
            state, increments = player_state(old, post, delta, full, old)
            before = (old.get("abilities") or {}).get(cast.ability_id)
            after = (state.get("abilities") or {}).get(cast.ability_id)
            refund = after - before if after is not None and before is not None else increments.get(cast.ability_id)
            if refund is not None and refund > 0:
                spend = frame.cast_increment
                frame.cast_increment = -min(-spend, refund) if spend is not None and spend < 0 else -refund
            return

    def reverse_frame(self, frame):
        frame.reversed_action = True
        self.states = self.states.copy()
        for player in frame.players:
            if any(edit.owner != "observation" for edit in player.edits):
                self.states.pop(player.player_id, None)
                for recorded, update in self.history[player.player_id]:
                    update.apply(self.states, recorded.reversed_action, recorded.cast_increment)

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
                self.economy = {
                    t["id"]: {"money": t.get("money"), "loadoutValue": t.get("loadoutValue")} for t in teams
                }
        for team in teams:
            if team.get("side"):
                self.sides[team["id"]] = team["side"]
        actor, target = event_object(event, "actor"), event_object(event, "target")
        # An undo pairs with the latest action of its kind by the same actor on the same target.
        key = (kind.replace("-!", "-"), text_id(actor), text_id(target))
        reverse = "-!" in kind
        if moment is None:
            self.times_unusable = True
            # Before the feed clock starts, there is nowhere to put this event. Reserve its place in the
            # pairing stack so a later undo cannot remove a different action, and let an undo here take the action
            # it undoes off the stack, as a timed undo does. The round is then missing an event, so Stats leave it out.
            if not reverse:
                self.reversals.setdefault(key, []).append(SkippedAction.from_event(event, delta_teams, supplement))
            elif self.reversals.get(key):
                self.reversals[key].pop()
            return
        if moment != self.event_at:
            # Events reported together share the same previous event time.
            self.previous_event_at, self.event_at = self.event_at, moment
        if moment != recorded_at:
            self.times_unusable = True
            # This event follows the earlier reports at this instant. Its move can only happen now.
            self.previous_event_at = moment
        feed_states = self.states
        matched = self.reversals[key].pop() if reverse and self.reversals.get(key) else None
        skipped = matched if isinstance(matched, SkippedAction) else None

        for player_id, (team_id, report) in team_players(teams):
            self.reported_teams.setdefault(player_id, set()).add(team_id)
            if full and report.get("abilities") is not None:
                self.reported_inventory.add(player_id)
        if not full:
            for player_id, (team_id, _) in team_players(delta_teams):
                self.reported_teams.setdefault(player_id, set()).add(team_id)
        action = None if reverse else reported_event(event, moment, supplement, recorded_at is not None)
        cast = action if isinstance(action, Cast) else None
        target_reading, target_change, caster_team = None, None, None
        cost, measured = None, False
        if cast:
            previous = self.states.get(cast.player_id, {})
            caster_team = state_team_id(event_object(event, "actor", "state")) or previous.get("team_id")
            previous_cast_charges = (previous.get("abilities") or {}).get(cast.ability_id)
            cost, measured = cast_charge_increment(event, supplement, previous_cast_charges, cast)
            # A full report lists what the player has, so a cast adds only a count it gives.
            if not full or cast.charges_left is not None:
                target_reading = (cast.player_id, cast.ability_id, cast.charges_left)
                target_change = cost
        elif kind == "player-!used-ability":
            # An undo whose caster, ability or readings can't be read gives no reading, and Replay goes on.
            reading, change = event_object(event, "target", "state"), event_object(event, "target", "stateDelta")
            actor_state = event_object(event, "actor", "state")
            caster, ability_id = text_id(actor), text_id(target)
            count = charge_count(reading.get("charges"))
            # A matched timed undo already uses the target's change in resolve_cast_refund.
            if (
                caster is not None
                and ability_id is not None
                and (count is not None or (skipped and ("charges" in reading or "charges" in change)))
            ):
                caster_team = state_team_id(actor_state) or self.states.get(caster, {}).get("team_id")
                target_reading = (caster, ability_id, count)
                target_change = charge_change(change.get("charges")) if skipped else None

        patches = player_patches(
            teams,
            delta_teams,
            target_reading,
            caster_team,
            target_change,
            full=full,
        )
        if isinstance(matched, ReplayFrame):
            patches = list(patches)
            self.resolve_cast_refund(matched, event, patches)
            self.reverse_frame(matched)
        edits_by_player = {}
        victim = action.victim_id if isinstance(action, Kill) else None
        if victim is not None:
            # Every kill owns a death, including a second kill of an already reported dead player.
            edits_by_player[victim] = [Edit("alive", None, False, owner="action")]
        for team_id, player_id, post, delta, full_player in patches:
            # The skipped action had no effect to undo. Keep absolute readings and unrelated deltas,
            # including those for another field or ability on the same player.
            if skipped is not None and player_id in skipped.effects:
                delta = skipped.independent_delta(player_id, delta)
                if not post and not (delta.keys() - {"id"}):
                    continue
            if full_player and not post:
                continue
            old = self.states.get(player_id, {})
            if player_id == victim:
                # Compare observations against the kill so a later dead reading adds no second death.
                old = old | {"alive": False}
            player_cast = cast if cast and cast.player_id == player_id else None
            state, increments = player_state(
                old,
                post,
                {} if full_player else delta,
                full_player,
                feed_states.get(player_id, {}),
                cast=player_cast,
                measured_cast_increment=cost if measured else None,
            )
            if player_id == victim:
                state.setdefault("alive", False)
            state["team_id"] = team_id
            fields, charges = (set(), set()) if skipped is not None else event_effects(event, player_id, delta)
            cast_id = player_cast.ability_id if player_cast else None
            # The abilities whose count the player's report gives, not only a change.
            reported = {ability["id"] for ability in post.get("abilities") or [] if "charges" in ability}
            edits_by_player.setdefault(player_id, []).extend(
                edits_for_player(old, state, increments, fields, charges, cast_id, reported)
            )
        players = [PlayerUpdate(pid, tuple(edits)) for pid, edits in edits_by_player.items() if edits]
        for update in players:
            update.apply(self.states)
        frame = None
        if players or action:
            frame = ReplayFrame(moment, self.previous_event_at, players, action, cost, measured)
            self.frames.append(frame)
            for update in players:
                self.history.setdefault(update.player_id, []).append((frame, update))
        if not reverse:
            self.reversals.setdefault(key, []).append(frame)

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
        )

    def replay(self) -> Iterator[tuple[list[PlayerSample], RoundEvent | None]]:
        """Each frame's player samples and event, in feed order, which can differ from time order within an instant."""
        states = {}
        for frame in self.frames:
            samples = []
            for change in frame.players:
                state = change.apply(states, frame.reversed_action, frame.cast_increment)
                if state is not None and "team_id" in state:
                    samples.append(change.sample(frame.at, frame.previous_event_at, state))
            yield samples, frame.action if frame.action and not frame.reversed_action else None

    def timeline(self, game_id):
        samples = []
        actions = []
        for frame_samples, action in self.replay():
            samples += frame_samples
            if action:
                actions.append(action)
        return Timeline(
            roster=self.roster,
            game_id=game_id,
            round_number=self.number,
            players=sorted(samples, key=lambda p: p.at) or None,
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


def routing_games(report) -> list:
    games = report.get("games") if isinstance(report, dict) else None
    return [game for game in games if map_id(game) is not None] if isinstance(games, list) else []


def game_events(envelopes: Iterable, entry: Entry):
    """Select the requested feed session and map, even when full snapshots include earlier maps."""
    session = 0
    current_game = None
    for envelope in envelopes:
        events = envelope["events"]
        if not session or any(e["type"] == "grid-started-feed" for e in events):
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
            if (named_game or current_game) == entry.grid_id:
                state = next((g for g in games if map_id(g) == entry.grid_id), {})
                delta = next((g for g in changed if map_id(g) == entry.grid_id), {})
                yield envelope.get("occurredAt"), event, state, delta


ROUND_UNDOS = {"game-!started-round", "game-!ended-round"}


def ignored_undo(event, round_order) -> bool:
    """Rounds are played in order, so an undo for any round but the latest, or for no round, changes nothing.

    `round_order` holds the started round numbers, the latest last.
    """
    if event["type"] not in ROUND_UNDOS:
        return False
    number = round_number(event.get("target") or {})
    return number is None or number != next(reversed(round_order), None)


def follow_round_order(round_order: list[int], event) -> None:
    """Change the started round numbers as the reader changes its rounds."""
    kind = event["type"]
    if kind == "game-started-round":
        number = round_number(event.get("target") or {})
        if number is not None:
            if number in round_order:
                round_order.remove(number)
            round_order.append(number)
    elif kind == "game-!started-round" and not ignored_undo(event, round_order):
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
        """The time of the next event that counts. An undo the reader will ignore is passed over like no event."""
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
            if ignored_undo(event, round_order):
                continue
            if recorded_at is not None:
                return recorded_at
            follow_round_order(round_order, event)


def round_number(target: object) -> int | None:
    if not isinstance(target, dict):
        return None
    round_id = target.get("id")
    if round_id is not None and not isinstance(round_id, str):
        return None
    state = target.get("state")
    if state is not None and not isinstance(state, dict):
        return None
    number = state.get("sequenceNumber") if state is not None else None
    if number is not None:
        return number if type(number) is int and number > 0 else None
    if round_id is None:
        return None
    suffix = round_id.rsplit("-", 1)[-1]
    if not suffix.isdecimal():
        return None
    try:
        number = int(suffix)
    except ValueError:
        return None
    return number if number > 0 else None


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


def read_game(entry: Entry, *, check_rounds: bool = False) -> tuple[GameDetail, dict[int, RoundData]]:
    supplement = supplement_casts(entry)
    rounds = {}
    current = None
    final_segments = []
    ended = set()
    latest_time = None
    clock_before_round = {}
    closed = None
    after_end = []
    roster = {}
    events = GameEventStream(
        (parse_event_time(at), event, game, delta) for at, event, game, delta in game_events(records(entry.feed), entry)
    )
    for recorded_at, event, game, delta in events:
        kind = event["type"]
        target = event.get("target") or {}
        if check_rounds:
            check_round_boundary(kind, target, rounds, current, ended)
        if ignored_undo(event, rounds):
            # It changes no round and not the clock, so the round in progress keeps its events, their times and its
            # own end.
            continue
        before_event = latest_time
        latest_time = placed_time(recorded_at, before_event)
        boundary_time = latest_time if recorded_at is not None else None
        full = event.get("includesFullState", False)
        teams = game.get("teams") or []
        delta_teams = delta.get("teams") or []
        record_roster(roster, event, teams, delta_teams)
        if full and "segments" in game:
            final_segments = game["segments"] or []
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
                    closed = None
                    after_end.clear()
                current.pending_end = None
        if kind == "game-started-round":
            number = round_number(target)
            current = RoundData(number, started_at=boundary_time) if number is not None else None
            if current:
                # A start makes its round the latest one, even when it reuses a round number.
                rounds.pop(number, None)
                rounds[number] = current
                clock_before_round[number] = before_event
        if current is None:
            if closed is not None:
                after_end.append((recorded_at, event, teams, delta_teams))
            continue
        if kind == "game-ended-round":
            # A later undo may move this end earlier. Keep its original time until its placement is settled.
            current.pending_end = RoundEnd(before_event, recorded_at, event, teams, delta_teams)
            current.ended, current.ended_at = True, boundary_time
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

    result_numbers = set()
    team_ids = {team.id for team in entry.game.teams}
    for segment in final_segments:
        if segment.get("type") != "round":
            continue
        number = segment["sequenceNumber"]
        if check_rounds:
            require_round_number(number)
            if number in result_numbers:
                raise InvalidRounds("The file contains two results for the same round.")
            result_numbers.add(number)
        if number not in rounds:
            rounds[number] = RoundData(number)
        result = rounds[number]
        for team in segment.get("teams") or []:
            if team.get("side"):
                result.sides[team["id"]] = team["side"]
            if team.get("won"):
                if check_rounds and (result.winner is not None or team["id"] not in team_ids):
                    raise InvalidRounds("A round result must name a single winning team from this game.")
                result.winner = team["id"]
                result.reason = team.get("winType") or None

    if check_rounds and not ended.issubset(rounds):
        raise InvalidRounds("A round ends without a matching start or result.")
    players = list(roster.values())
    for record in rounds.values():
        record.roster = players
    scores = running_score(((n, r.winner) for n, r in rounds.items()), [team.id for team in entry.game.teams])
    summaries = [rounds[n].summary(entry.game, scores[n]) for n in sorted(rounds)]
    return GameDetail(game=entry.game, rounds=summaries or None), rounds
