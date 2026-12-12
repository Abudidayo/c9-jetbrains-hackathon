from collections import defaultdict
from collections.abc import Iterable, Iterator
from compression import zstd
from dataclasses import dataclass, field, replace
from pathlib import Path

import orjson

from .catalog import Entry
from .models import (
    Cast,
    GameDetail,
    Kill,
    PlayerSample,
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


def supplement_casts(entry: Entry) -> dict:
    if not entry.supplement:
        return {}
    return {
        cast["grid_event_id"]: (
            position((cast.get("interpolated") or {}).get("position")),
            cast.get("charges_consumed"),
        )
        for cast in records(entry.supplement)
        if cast["game_id"] == entry.grid_id and cast.get("in_grid")
    }


KILL_EVENTS = {
    "player-killed-player": "kill",
    "player-teamkilled-player": "teamkill",
    "player-selfkilled-player": "selfkill",
}
TOTAL_FIELDS = {"kills", "deaths"}
PLAYER_STATE_LEVELS = ("series", "game", "round")


def whole_number(value: object) -> int | None:
    """A whole number the feed gives. JSON doesn't tell 2.0 from 2, so both read as 2."""
    if type(value) is float and value.is_integer():
        return int(value)
    return value if type(value) is int else None


def has_total_fields(record: dict) -> bool:
    fields = TOTAL_FIELDS & record.keys()
    for key in fields:
        value = record[key]
        if value is not None and whole_number(value) is None:
            raise ValueError("A kill or death count is not a whole number.")
    return bool(fields)


def mentions_totals(record: object) -> bool:
    """Check a player's own state or change for kill and death counts at every level."""
    if record is None:
        return False
    if not isinstance(record, dict):
        raise ValueError("A player's event state or change is not an object.")
    mentions = has_total_fields(record)
    for key in PLAYER_STATE_LEVELS:
        level = record.get(key)
        if level is None:
            continue
        if not isinstance(level, dict):
            raise ValueError(f"A player's {key} state or change is not an object.")
        mentions |= has_total_fields(level)
    return mentions


def may_be_player(entity: dict) -> bool:
    """Whether an event's actor or target counts as a player: its type says so, or it gives no type or a blank one."""
    entity_type = entity.get("type")
    return entity_type in (None, "player") or (isinstance(entity_type, str) and not entity_type.strip())


def event_total_players(event: dict) -> set[str]:
    """Find players whose kill or death totals this action could change."""
    if not event["type"].strip():
        raise ValueError("An event has no readable type.")
    is_kill = event["type"].replace("-!", "-") in KILL_EVENTS
    players = set()
    for role in ("actor", "target"):
        entity = event.get(role)
        if entity is None:
            entity = {}
        if not isinstance(entity, dict):
            raise ValueError("An event's actor or target can't be read.")
        entity_type = entity.get("type")
        if entity_type is not None and not isinstance(entity_type, str):
            raise ValueError("An event's actor or target type is not text.")
        entity_id = entity.get("id")
        if entity_id is not None and not isinstance(entity_id, str):
            raise ValueError("An event's actor or target ID is not text.")
        if not is_kill and not may_be_player(entity):
            continue
        state_counts = mentions_totals(entity.get("state"))
        change_counts = mentions_totals(entity.get("stateDelta"))
        if is_kill or state_counts or change_counts:
            if not entity_id or not entity_id.strip():
                raise ValueError("A player observation has no valid player ID.")
            players.add(entity_id)
    return players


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


def reported_event(event, at, supplement):
    kind = event["type"]
    actor, target = event_object(event, "actor"), event_object(event, "target")
    if kind == "player-used-ability":
        state = event_object(event, "actor", "state")
        precise, _ = supplement.get(event["id"], (None, None))
        point = precise or position(state.get("position") or as_object(state.get("game")).get("position"))
        return Cast(
            at=at,
            player_id=actor["id"],
            ability_id=target["id"],
            charges_left=event_object(event, "target", "state").get("charges"),
            cast_position=point,
            position_source="supplement" if precise else "feed" if point else None,
        )
    if kind in KILL_EVENTS:
        return Kill(at=at, killer_id=actor["id"], victim_id=target["id"], label=KILL_EVENTS[kind])
    if "Bomb" in kind:
        return Spike(at=at, action=kind, player_id=text_id(actor) if actor.get("type") == "player" else None)
    return None


def list_field(record: dict, field: str) -> list:
    value = record.get(field)
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(f"The {field} field is not a list.")
    return value


def reported_player_id(player) -> str:
    if not isinstance(player, dict) or not isinstance(player.get("id"), str):
        raise ValueError("A player observation has no player ID.")
    return player["id"]


def team_players(teams, *, for_totals=False):
    """Yield each reported player with its team."""
    for team in teams:
        if team is None:
            continue
        if not isinstance(team, dict):
            raise ValueError("A team observation is not an object.")
        for player in list_field(team, "players"):
            if player is not None:
                yield reported_player_id(player), (None if for_totals else team["id"], player)


def nonblank_text(value: object) -> str | None:
    return value if isinstance(value, str) and value.strip() else None


def replay_teams(game, *, check_rounds):
    """Team observations usable for sides, economy and player attribution."""
    teams = []
    for team in list_field(game, "teams"):
        if team is None:
            if check_rounds:
                raise InvalidRounds("A round event has an unreadable team.")
            continue
        if not isinstance(team, dict):
            raise ValueError("A team observation is not an object.")
        team_id = team.get("id")
        if team_id is not None and not isinstance(team_id, str):
            raise ValueError("A team observation has an unreadable ID.")
        team_id = nonblank_text(team_id)
        if check_rounds and team_id is None:
            raise InvalidRounds("A round event has a team without an ID.")
        if team_id is None or check_rounds:
            for player in list_field(team, "players"):
                if player is None:
                    if check_rounds:
                        raise InvalidRounds("A round event has an unreadable player.")
                    continue
                reported_player_id(player)
        if team_id is not None:
            teams.append(team)
    return teams


def team_memberships(game) -> Iterator[tuple[str, str]]:
    """Each player and team ID pair in a game's team report. Anything unreadable is skipped, so it can't stop Replay."""
    reports = game.get("teams") if isinstance(game, dict) else None
    for team in reports if isinstance(reports, list) else ():
        team_id = nonblank_text(team.get("id")) if isinstance(team, dict) else None
        players = team.get("players") if team_id is not None else None
        for player in players if isinstance(players, list) else ():
            player_id = player.get("id") if isinstance(player, dict) else None
            if isinstance(player_id, str):
                yield player_id, team_id


def event_team_memberships(event: dict) -> Iterator[tuple[str, str]]:
    """Read team IDs from the player records attached to an event."""
    for role in ("actor", "target"):
        entity = event.get(role)
        if not isinstance(entity, dict) or not may_be_player(entity):
            continue
        player_id = entity.get("id")
        if not isinstance(player_id, str):
            continue
        for key in ("state", "stateDelta"):
            state = entity.get(key)
            if not isinstance(state, dict):
                continue
            for part in (state, *(state.get(level) for level in PLAYER_STATE_LEVELS)):
                team_id = nonblank_text(part.get("teamId")) if isinstance(part, dict) else None
                if team_id is not None:
                    yield player_id, team_id


def total_reports(report, selected_game) -> dict:
    """Check every game in a report and return the selected game's player reports."""
    if report is None:
        return {}
    if not isinstance(report, dict):
        raise ValueError("A series report is not an object.")
    selected_players = {}
    for game in list_field(report, "games"):
        if game is None:
            continue
        if not isinstance(game, dict):
            raise ValueError("A game report is not an object.")
        game_id = game.get("id")
        if game_id is not None and not isinstance(game_id, str):
            raise ValueError("A game report's ID is not text.")
        for player_id, (_, player) in team_players(list_field(game, "teams"), for_totals=True):
            if not game_id or not game_id.strip():
                raise ValueError("A player report has no map ID.")
            if not player_id.strip():
                raise ValueError("A player observation has a blank player ID.")
            has_total_fields(player)
            if game is selected_game:
                # A player listed twice in one report keeps the totals that either entry gives.
                selected_players[player_id] = selected_players.get(player_id, {}) | player
    return selected_players


def merged_players(teams) -> dict[str, tuple]:
    """Each reported player's team and entry. A player listed twice keeps what either entry gives, the later first."""
    players = {}
    for player_id, (team_id, player) in team_players(teams):
        if player_id in players:
            _, earlier = players[player_id]
            player = earlier | {key: value for key, value in player.items() if value is not None or key not in earlier}
        players[player_id] = team_id, player
    return players


def player_patches(teams, delta_teams, cast=None, caster_team=None, cast_increment=None):
    """Pair player reports by identity. A cast target can also report the caster's remaining charges."""
    posts = merged_players(teams)
    deltas = merged_players(delta_teams)
    if cast:
        delta_team, delta = deltas.get(cast.player_id, (caster_team, {}))
        team, post = posts.get(cast.player_id, (delta_team, {}))
        report = delta | post
        # Explicit null and empty inventories take precedence. If the inventory reports
        # a charge change, ability_changes can resolve it alongside the cast reading.
        accepts_target_count = "abilities" not in report or bool(report["abilities"])
        has_charge_delta = any(a["id"] == cast.ability_id and "charges" in a for a in delta.get("abilities") or [])
        if team and accepts_target_count and not has_charge_delta:
            if cast.charges_left is None and cast_increment is not None:
                ability = {"id": cast.ability_id, "charges": cast_increment}
                deltas[cast.player_id] = team, delta | {"abilities": [*delta.get("abilities", []), ability]}
            else:
                ability = {"id": cast.ability_id, "charges": cast.charges_left}
                posts[cast.player_id] = team, post | {"abilities": [ability, *post.get("abilities", [])]}

    for player_id, (team_id, post) in posts.items():
        _, delta = deltas.pop(player_id, (team_id, {}))
        yield team_id, player_id, post, delta
    for player_id, (team_id, delta) in deltas.items():
        yield team_id, player_id, {}, delta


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
        elif ability["charges"] is None:
            increments[key] = None
            charges[key] = None
        else:
            increments[key] = charge_after(increments.get(key, 0), ability["charges"])
            charges[key] = charge_after(feed_charges.get(key), increments[key])

    if cast is not None and cast.charges_left is not None and measured_cast_increment is not None:
        key = cast.ability_id
        inventory_increment = increments.get(key)
        if feed_charges.get(key) is None and inventory_increment is not None:
            # The target reports the count after the cast. Apply the rest of the frame's change.
            charges[key] = cast.charges_left + (inventory_increment - measured_cast_increment)
            del increments[key]

    for ability in post.get("abilities") or []:
        key = ability["id"]
        if "charges" in ability:
            increments.pop(key, None)
            charges[key] = ability["charges"]
        else:
            charges.setdefault(key, None)

    # Deltas across a reversal refer to a different starting balance. The two absolute
    # readings will establish the corrected movement when both are known.
    for key in list(increments):
        if previous.get(key) != feed_charges.get(key):
            del increments[key]
    return charges, increments


def character_agent(character):
    # A character that isn't an object names no agent.
    if not isinstance(character, dict):
        return None
    return nonblank_text(character.get("name")) or nonblank_text(character.get("id"))


def player_state(old, post, delta, full, feed_state, *, cast=None, measured_cast_increment=None):
    state = {} if full else old.copy()
    patch = delta | post
    if name := nonblank_text(post.get("name")) or nonblank_text(delta.get("name")):
        state["name"] = name
    elif unreadable := [name for name in (post.get("name"), delta.get("name")) if not isinstance(name, str | None)]:
        # With no earlier name to keep, sample validation still reports a malformed name.
        state["name"] = state.get("name") or unreadable[0]
    if "alive" in patch:
        state["alive"] = patch["alive"]
    if "position" in patch:
        # A partial observation may update only one coordinate.
        point = patch["position"]
        if point is not None:
            point = (state.get("position") or {}) | (delta.get("position") or {}) | point
        state["position"] = point
    if agent := character_agent(post.get("character")) or character_agent(delta.get("character")):
        state["agent"] = agent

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


def cast_charge_increment(event, supplement, earlier, cast) -> tuple[int | None, bool]:
    """Return the signed change and whether the source measured the cast itself."""
    _, consumed = supplement.get(event["id"], (None, None))
    if consumed is not None:
        return -consumed, True
    change = event_object(event, "target", "stateDelta").get("charges")
    if change is not None:
        return change, True
    if earlier is not None and cast.charges_left is not None:
        return cast.charges_left - earlier, False
    return None, False


@dataclass
class ReplayFrame:
    at: str
    players: list[PlayerUpdate]
    action: RoundEvent | None
    cast_increment: int | None
    measured_cost: bool
    reversed_action: bool = False


@dataclass
class RoundData:
    number: int
    round_id: str | None = None
    started_at: str | None = None
    ended_at: str | None = None
    winner: str | None = None
    reason: str | None = None
    sides: dict = field(default_factory=dict)
    economy: dict = field(default_factory=dict)
    barriers_dropped_at: str | None = None
    states: dict = field(default_factory=dict)
    frames: list[ReplayFrame] = field(default_factory=list)
    reversals: dict[tuple, list[ReplayFrame | None]] = field(default_factory=dict)
    history: dict[str, list[tuple[ReplayFrame, PlayerUpdate]]] = field(default_factory=dict)
    # Players whose whole ability inventory a full state reported. A partial state or a delta names only what
    # changed, such as a cast's remaining charges, so it is not an inventory.
    reported_inventory: set[str] = field(default_factory=set)
    # Every team each player was reported on. A replayed state keeps one team per player, even when a single
    # observation lists the player on two teams.
    reported_teams: dict[str, set[str]] = field(default_factory=dict)

    def resolve_cast_refund(self, frame, event, teams, delta_teams):
        """Direct per-cast evidence wins. Otherwise pair the observed spend with the returning charges."""
        cast = frame.action
        if frame.measured_cost or not isinstance(cast, Cast):
            return
        inverse = event_object(event, "target", "stateDelta").get("charges")
        if inverse is not None:
            frame.cast_increment = -inverse
            return
        for _, player_id, post, delta in player_patches(teams, delta_teams):
            if player_id != cast.player_id:
                continue
            old = self.states.get(player_id, {})
            state, increments = player_state(old, post, delta, event.get("includesFullState", False), old)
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

    def observe_event(self, event, at, teams, delta_teams, supplement):
        kind = event["type"]
        # An undo pairs with the latest action of its kind by the same actor on the same target.
        key = (kind.replace("-!", "-"), text_id(event_object(event, "actor")), text_id(event_object(event, "target")))
        reverse = "-!" in kind
        feed_states = self.states
        if reverse and self.reversals.get(key):
            matched = self.reversals[key].pop()
            if matched is not None:
                self.resolve_cast_refund(matched, event, teams, delta_teams)
                self.reverse_frame(matched)

        full = event.get("includesFullState", False)
        for player_id, (team_id, report) in team_players(teams):
            self.reported_teams.setdefault(player_id, set()).add(team_id)
            if full and report.get("abilities") is not None:
                self.reported_inventory.add(player_id)
        if not full:
            for player_id, (team_id, _) in team_players(delta_teams):
                self.reported_teams.setdefault(player_id, set()).add(team_id)
        action = None if reverse else reported_event(event, at, supplement)
        cast = action if isinstance(action, Cast) else None
        caster_team, cost, measured = None, None, False
        if cast:
            previous = self.states.get(cast.player_id, {})
            reported_team = nonblank_text(event_object(event, "actor", "state").get("teamId"))
            caster_team = reported_team or previous.get("team_id")
            previous_cast_charges = (previous.get("abilities") or {}).get(cast.ability_id)
            cost, measured = cast_charge_increment(event, supplement, previous_cast_charges, cast)
        edits_by_player = {}
        victim = action.victim_id if isinstance(action, Kill) else None
        if victim is not None:
            # Every kill owns a death, including a second kill of an already reported dead player.
            edits_by_player[victim] = [Edit("alive", None, False, owner="action")]
        for team_id, player_id, post, delta in player_patches(
            teams, delta_teams, None if full else cast, caster_team, cost
        ):
            if full and not post:
                continue
            old = self.states.get(player_id, {})
            if player_id == victim:
                # Compare observations against the kill so a later dead reading adds no second death.
                old = old | {"alive": False}
            player_cast = cast if cast and cast.player_id == player_id else None
            # Only name and agent can fall back to the change in a full report.
            state, increments = player_state(
                old,
                post,
                {"name": delta.get("name"), "character": delta.get("character")} if full else delta,
                full,
                feed_states.get(player_id, {}),
                cast=player_cast,
                measured_cast_increment=cost if measured else None,
            )
            if player_id == victim:
                state.setdefault("alive", False)
            state["team_id"] = team_id
            fields, charges = event_effects(event, player_id, delta)
            cast_id = player_cast.ability_id if player_cast else None
            edits_by_player.setdefault(player_id, []).extend(
                edits_for_player(old, state, increments, fields, charges, cast_id)
            )
        players = [PlayerUpdate(pid, tuple(edits)) for pid, edits in edits_by_player.items() if edits]
        for update in players:
            update.apply(self.states)
        frame = None
        if players or action:
            frame = ReplayFrame(at, players, action, cost, measured)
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
                    side=nonblank_text(self.sides.get(team.id)),
                    credits=whole_number(economy.get("money")),
                    loadout_value=whole_number(economy.get("loadoutValue")),
                )
            )
        return Round(
            number=self.number,
            started_at=self.started_at,
            ended_at=self.ended_at,
            winner_team_id=self.winner,
            end_reason=nonblank_text(self.reason),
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
                    samples.append(change.sample(frame.at, state))
            yield samples, frame.action if frame.action and not frame.reversed_action else None

    def timeline(self, game_id):
        samples = []
        actions = []
        for frame_samples, action in self.replay():
            samples += frame_samples
            if action:
                actions.append(action)
        return Timeline(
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
    """Select the requested feed session and map, even when full snapshots include earlier maps.

    Each event comes with whether it names a map the feed has moved on from.
    """
    session = 0
    current_game = None
    # The maps the feed has moved on from: each was the map in progress until a start switched to another map.
    left_games: set[str] = set()
    for envelope in envelopes:
        events = envelope["events"]
        if not session or any(e.get("type") == "grid-started-feed" for e in events):
            session += 1
            current_game = None
            left_games.clear()
        if session > entry.session:
            break
        if session != entry.session:
            continue
        for event in events:
            if not isinstance(event.get("type"), str):
                # Such an event can't say what it did. What it reports still counts, but K/D is then unknown.
                event = {**event, "type": ""}
            kind = event["type"]
            # An event goes to the map named by its own record (for map and round starts, ends and their
            # reversals), else the last map in its changes, else the only map in its report, in that order.
            # If it names none, it goes to the map in progress. The first named map sets the map in progress.
            # After that, only a game start naming its own map or a round start with a readable number can switch
            # maps, and never back to a map the feed has moved on from: maps are played one after another, so such a
            # start is a late report, though it still goes to the map it names. Only entries with map IDs count here.
            games = routing_games(event.get("seriesState"))
            changed = routing_games(event.get("seriesStateDelta"))
            role = MAP_EVENT_ROLES.get(kind)
            own_map = map_id(event.get(role)) if role else None
            named_game = (
                own_map or (map_id(changed[-1]) if changed else None) or (map_id(games[0]) if len(games) == 1 else None)
            )
            starts_map = kind == "series-started-game" and own_map is not None
            starts_round = kind == "game-started-round" and round_number(event.get("target")) is not None
            starts = named_game is not None and (starts_map or starts_round)
            moved_on = named_game in left_games
            if named_game and (current_game is None or (starts and not moved_on)):
                if current_game is not None and current_game != named_game:
                    left_games.add(current_game)
                current_game = named_game
            if (named_game or current_game) == entry.grid_id:
                state = next((g for g in games if map_id(g) == entry.grid_id), {})
                delta = next((g for g in changed if map_id(g) == entry.grid_id), {})
                yield envelope["occurredAt"], event, state, delta, moved_on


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
        number = whole_number(number)
        return number if number is not None and number > 0 else None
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


def gives_round_number(entity: dict) -> bool:
    """Whether an event gives a round's number itself, rather than only an ID that may end with one."""
    return as_object(entity.get("state")).get("sequenceNumber") is not None


class InvalidRounds(ValueError):
    """A round record that prevents importing a complete game."""


def require_round_number(number):
    number = whole_number(number)
    if number is None or number < 1:
        raise InvalidRounds("A round is missing a valid round number.")


def game_end_outcomes(events: Iterable, grid_id: str):
    """Pair each of the map's events with whether it is a game end that a later reversal undoes.

    Replay treats an undone game end as never having happened, so the round it left open was still being played. Only
    the events from a game end on are held back, until a reversal, a new start of the map or the end of the feed shows
    whether that end stands, so the feed is still read once.
    """
    held: list[tuple[tuple, bool]] = []

    def release(undone: bool):
        for item, is_end in held:
            yield item, undone and is_end
        held.clear()

    for item in events:
        event, moved_on = item[1], item[4]
        kind = event["type"]
        names_map = map_id(event.get("target")) == grid_id
        if kind == "series-ended-game" and names_map:
            held.append((item, True))
        elif not held:
            yield item, False
        elif kind == "series-!ended-game":
            # A reversal undoes the game's end, however many times it was reported.
            yield from release(True)
            yield item, False
        elif kind == "series-started-game" and names_map and not moved_on:
            # A new start of the map shows that the end stood. A start for a map the feed has moved on from is only a
            # late report, so it is held like any other event.
            yield from release(False)
            yield item, False
        else:
            held.append((item, False))
    yield from release(False)


ROUND_BOUNDARIES = {"game-started-round", "game-ended-round", "game-!started-round", "game-!ended-round"}


def round_boundary_id(target, number):
    if not isinstance(target, dict):
        return None
    state = target.get("state")
    # A round ID can stand on its own, but it does not make a malformed sequence number readable.
    if (
        number is None
        and state is not None
        and (not isinstance(state, dict) or state.get("sequenceNumber") is not None)
    ):
        return None
    return nonblank_text(target.get("id"))


def matching_round(rounds, number, round_id, abandoned_ids, id_numbers=None):
    if round_id is not None:
        for round_ in reversed(rounds.values()):
            if round_.round_id == round_id:
                return round_
        # An ID keeps naming the round it was last given to in this attempt, even after that round starts again, as
        # long as the round has no other ID.
        round_ = rounds.get((id_numbers or {}).get(round_id))
        if round_ is not None and round_.round_id is None:
            return round_
    round_ = rounds.get(number)
    # A round started without an ID matches by number, but not an ID that named a round of an abandoned attempt.
    if round_ is not None and (round_id is None or (round_.round_id is None and round_id not in abandoned_ids)):
        return round_
    return None


def names_attempt_round(rounds, round_id, id_numbers) -> bool:
    """Whether an ID names a round in Replay, by the round's own ID or one given to it in this attempt."""
    return matching_round(rounds, None, round_id, set(), id_numbers) is not None


def round_result_number(segment) -> int | None:
    """The round number a results entry gives, if it is a round result with a readable number."""
    if not isinstance(segment, dict) or segment.get("type") != "round":
        return None
    return whole_number(segment.get("sequenceNumber"))


def won_rounds(segments) -> set[int]:
    """The rounds a results list names a winner for, as Replay reads it: a team with an ID and a won flag of true."""
    won = set()
    for segment in segments:
        number = round_result_number(segment)
        teams = segment.get("teams") if number is not None else None
        if any(
            isinstance(team, dict) and nonblank_text(team.get("id")) is not None and team.get("won") is True
            for team in (teams if isinstance(teams, list) else [])
        ):
            won.add(number)
    return won


def check_reports(event):
    """Adding a game needs every event's type, and every report and change it sends, to be readable."""
    if not event["type"].strip():
        raise InvalidRounds("The file contains an event that can't be read.")
    for role in ("seriesState", "seriesStateDelta"):
        report = event.get(role)
        if report is None:
            continue
        games = report.get("games") if isinstance(report, dict) else None
        # Each map in it is an object with its map ID, so its report can't go missing.
        if not isinstance(report, dict) or not (
            games is None or (isinstance(games, list) and all(map_id(game) is not None for game in games))
        ):
            raise InvalidRounds("The file contains a report that can't be read.")


def check_results(segments, team_ids: set[str]):
    """Adding a game needs every results list a full report gives to be readable, even one Replay doesn't use."""
    if not isinstance(segments, list):
        raise InvalidRounds("The file contains an unreadable round result.")
    numbers = set()
    for segment in segments:
        if not isinstance(segment, dict):
            raise InvalidRounds("The file contains an unreadable round result.")
        if segment.get("type") != "round":
            continue
        number = segment.get("sequenceNumber")
        require_round_number(number)
        if number in numbers:
            raise InvalidRounds("The file contains two results for the same round.")
        numbers.add(number)
        teams = segment.get("teams")
        if teams is not None and not isinstance(teams, list):
            raise InvalidRounds("The file contains an unreadable round result.")
        winner = None
        for team in teams or []:
            team_id = nonblank_text(team.get("id")) if isinstance(team, dict) else None
            if team_id is None:
                raise InvalidRounds("A round result has an unreadable team ID.")
            if team.get("won") is True:
                if winner is not None or team_id not in team_ids:
                    raise InvalidRounds("A round result must name a single winning team from this game.")
                winner = team_id


def check_round_boundary(kind, number, round_id, matched, rounds, current, ended, round_ids, abandoned_ids):
    require_round_number(number)
    if kind == "game-started-round":
        if (
            number in rounds
            or number in ended
            or (round_id is not None and any(round_.round_id == round_id for round_ in rounds.values()))
        ):
            raise InvalidRounds("The file starts the same round more than once.")
        if rounds and number < next(reversed(rounds)):
            raise InvalidRounds("The file starts the rounds out of order.")
    elif kind == "game-ended-round":
        if number in ended:
            raise InvalidRounds("The file ends the same round more than once.")
        if current is not None:
            if current.number != number:
                raise InvalidRounds("A round ends with a different number from the one that started.")
            if round_id is not None and current.round_id is not None and round_id != current.round_id:
                raise InvalidRounds("A round ends with a different ID from the one that started.")
        if matched is None and round_id in abandoned_ids:
            raise InvalidRounds("A round ends without a matching round in this map attempt.")
    elif matched is None:
        raise InvalidRounds("A round reversal appears without a matching round in this map attempt.")
    # In an attempt a round ID names one round, even after that round's start is undone.
    if round_id is not None and round_ids.setdefault(round_id, number) != number:
        raise InvalidRounds("A round ID names more than one round in this map attempt.")


@dataclass
class PlayerTotals:
    kills: int | None = None
    deaths: int | None = None

    def observe(self, post: dict, full: bool):
        # Only a full report of the game giving both totals proves them. After a change on its own, a missed update
        # can't be ruled out, so the totals stay unknown until the next such report.
        kills, deaths = whole_number(post.get("kills")), whole_number(post.get("deaths"))
        if full and kills is not None and kills >= 0 and deaths is not None and deaths >= 0:
            self.kills, self.deaths = kills, deaths
        else:
            self.kills = self.deaths = None


def total_observations(event: dict, game: dict, delta: dict) -> dict[str, dict]:
    """Find the players whose kill or death totals an event reports or could change, with their reported state."""
    full = event.get("includesFullState", False)
    if full is not None and type(full) is not bool:
        raise ValueError("The full state flag is not a boolean.")
    touched = event_total_players(event)
    posts = total_reports(event.get("seriesState"), game)
    changes = total_reports(event.get("seriesStateDelta"), delta)
    return {
        player_id: posts.get(player_id, {})
        for player_id in touched | posts.keys() | changes.keys()
        if player_id in touched or TOTAL_FIELDS & (posts.get(player_id, {}).keys() | changes.get(player_id, {}).keys())
    }


def doubt_totals(player_totals: dict[str, PlayerTotals]):
    # A missed update makes every player's earlier totals unreliable until the next full report.
    for totals in player_totals.values():
        totals.observe({}, False)


class GameReplay(tuple[GameDetail, dict[int, RoundData]]):
    """A `(detail, rounds)` pair with player evidence from the latest map attempt."""

    player_totals: dict[str, PlayerTotals]
    reported_teams: dict[str, set[str]]

    def __new__(
        cls,
        detail: GameDetail,
        rounds: dict[int, RoundData],
        player_totals: dict[str, PlayerTotals],
        reported_teams: dict[str, set[str]],
    ):
        replay = super().__new__(cls, (detail, rounds))
        replay.player_totals = player_totals
        replay.reported_teams = reported_teams
        return replay


def read_game(entry: Entry, *, check_rounds: bool = False) -> GameReplay:
    supplement = supplement_casts(entry)
    rounds = {}
    current = None
    final_segments = []
    # The rounds being played when the results in use were reported. They can't give those rounds a result.
    reported_during: set[int] = set()
    ended = set()
    # The rounds whose own end report names their winner.
    end_results: set[int] = set()
    unmatched_ends = set()
    round_ids: dict[str, int] = {}
    # The round number each ID was last given to in this attempt: by the round's start, or by any other event that
    # names the round with an ID while it has none of its own. A later report that names the round only by that ID
    # still finds it, even after the round starts again without one.
    round_id_numbers: dict[str, int] = {}
    attempt_ids: set[str] = set()
    abandoned_ids: set[str] = set()
    restarted = False
    reported_play = False
    # The rounds the game end's own full report names a winner for.
    game_end_results: set[int] = set()
    game_ended = False
    player_totals: dict[str, PlayerTotals] = {}
    # Each round's player totals as of its start, so undoing the start can tell which totals the round changed.
    start_totals: dict[int, dict[str, PlayerTotals]] = {}
    reported_teams: dict[str, set[str]] = defaultdict(set)
    team_ids = {team.id for team in entry.game.teams}
    events = game_end_outcomes(game_events(records(entry.feed), entry), entry.grid_id)
    for (at, event, game, delta, moved_on), undone_end in events:
        kind = event["type"]
        if check_rounds:
            check_reports(event)
            if event.get("includesFullState", False) and game.get("segments") is not None:
                check_results(game["segments"], team_ids)
        names_start = kind == "series-started-game" and map_id(event.get("target")) == entry.grid_id
        # Maps are played one after another, so a start for a map the feed has moved on from can only be a late report
        # of that map's start, and it begins no new attempt.
        starts_attempt = names_start and not moved_on
        names_end = kind == "series-ended-game" and map_id(event.get("target")) == entry.grid_id
        if starts_attempt:
            # A start after round events, results or the map's end were reported restarts the map, even if they were
            # undone since.
            # The round IDs reported before it name the abandoned attempt's rounds.
            restarted = restarted or reported_play
            abandoned_ids |= attempt_ids
            attempt_ids.clear()
            rounds.clear()
            current = None
            final_segments = []
            reported_during = set()
            game_ended = False
            ended.clear()
            end_results.clear()
            unmatched_ends.clear()
            round_ids.clear()
            round_id_numbers.clear()
            reported_teams.clear()
            player_totals.clear()
            start_totals.clear()
            game_end_results.clear()
        # Once the game has ended, no round is being played, even one that never had an end of its own.
        after_game_end = game_ended
        boundary = kind in ROUND_BOUNDARIES
        if boundary:
            target = event.get("target")
            number = round_number(target)
            round_id = round_boundary_id(target, number)
            matched = (
                matching_round(rounds, number, round_id, abandoned_ids, round_id_numbers)
                if kind != "game-started-round"
                else None
            )
            # An end or undo that names a round with no ID of its own gives it the ID it names it with, as another
            # event does, even when it is ignored below.
            if matched is not None and matched.round_id is None and round_id is not None:
                round_id_numbers[round_id] = matched.number
            if matched is not None and number is not None and not gives_round_number(target):
                # An ID on its own names the round it was given to, whatever number it ends with.
                number = matched.number
            reported_play = True
            if round_id is not None:
                attempt_ids.add(round_id)
            if check_rounds:
                check_round_boundary(
                    kind, number, round_id, matched, rounds, current, ended | unmatched_ends, round_ids, abandoned_ids
                )
            if kind == "game-started-round":
                # The start of this attempt's next round can give an ID that the abandoned attempt gave one of its
                # rounds, so only a start for a round this attempt has already started, or an earlier one, can be told
                # apart as a late report from the abandoned attempt.
                late = (
                    number is not None
                    and bool(rounds)
                    and number <= max(rounds)
                    and round_id in abandoned_ids
                    and not names_attempt_round(rounds, round_id, round_id_numbers)
                )
            else:
                late = matched is None and round_id in abandoned_ids
            if late:
                # An end, reversal or start that names a round of an abandoned attempt, and none of this one, is a late
                # report from that attempt, so nothing it reports counts here, not even its teams. Adding a game rejects
                # it above.
                continue
        # An event's type names its actor's and target's types, as round-ended-freezetime names a round as the actor
        # whose buy phase ended, so an actor or target that gives no type of its own has the one its place names.
        place_types = {"actor": kind.split("-")[0], "target": kind.split("-")[-1]}
        named_rounds = [
            entity
            for role in ("actor", "target")
            if isinstance(entity := event.get(role), dict)
            and (nonblank_text(entity.get("type")) or place_types[role]) == "round"
        ]
        named_ids = {named_id for entity in named_rounds if (named_id := nonblank_text(entity.get("id"))) is not None}
        # Any event that names a round, such as the end of its buy phase, reports play, and so does the end of the
        # map, so a later start of the map restarts it.
        reported_play = reported_play or bool(named_rounds) or names_end
        if not boundary and any(
            named_id in abandoned_ids and not names_attempt_round(rounds, named_id, round_id_numbers)
            for named_id in named_ids
        ):
            # Any other event that names a round of an abandoned attempt, and none of this one, such as the late end of
            # that round's buy phase, is a late report from that attempt too, so nothing it reports counts here. Adding
            # a game still checks its teams.
            if check_rounds:
                replay_teams(game, check_rounds=True)
                replay_teams(delta, check_rounds=True)
            continue
        # An ID that any other event gives, such as the end of a buy phase, names a round of this attempt, so a late
        # report naming it after a restart can be told apart.
        attempt_ids |= named_ids
        for entity in named_rounds if check_rounds else ():
            # For adding a game, a round ID names one round in an attempt, whichever event gives it with a number.
            named, named_id = round_number(entity), nonblank_text(entity.get("id"))
            if named is None or named_id is None or not gives_round_number(entity):
                continue
            if round_ids.setdefault(named_id, named) != named:
                raise InvalidRounds("A round ID names more than one round in this map attempt.")
        # A player reported on more than one team anywhere in the attempt counts for neither, so the teams in every
        # report of the attempt count, even in one whose totals and results are left out below.
        for report in (game, delta):
            for player_id, team_id in team_memberships(report):
                reported_teams[player_id].add(team_id)
        for player_id, team_id in event_team_memberships(event):
            reported_teams[player_id].add(team_id)
        # The rounds of this attempt that another event names by a readable number or ID, matched as an end is.
        named_matches = []
        for entity in named_rounds if not boundary else ():
            named_number, named_id = round_number(entity), nonblank_text(entity.get("id"))
            if named_number is None and named_id is None:
                continue
            match = matching_round(rounds, named_number, named_id, abandoned_ids, round_id_numbers)
            if match is not None and match.round_id is None and named_id is not None:
                round_id_numbers[named_id] = match.number
            named_matches.append(match)
        # The event's type says when a round acts, as when its buy phase ends. It does so only while it is being
        # played, so such an event is late for a round that is over.
        acts_when_over = place_types["actor"] == "round" and any(
            match is not None and (match is not current or after_game_end) for match in named_matches
        )
        latest = next(reversed(rounds.values()), None)
        # An event that names rounds but not the latest one the attempt has started either names only earlier ones,
        # or names one Replay can't place.
        names_other = bool(named_matches) and not any(match is not None and match is latest for match in named_matches)
        names_earlier = names_other and None not in named_matches
        if (
            (names_start and moved_on)
            or (kind == "game-started-round" and (moved_on or after_game_end))
            or names_earlier
            or acts_when_over
        ):
            # A start for a map that is over can only be a late report, since maps are played one after another and no
            # round starts once the game has ended. So can an event that names only earlier rounds than the latest one
            # the attempt has started, and a buy phase's start or end for a round that is over, even the latest one.
            # It changes nothing, and the results and totals it reports are older than any reported since, so they
            # don't count, even when they can't be read. Its teams do, as above, and adding a game still checks them.
            if check_rounds:
                replay_teams(game, check_rounds=True)
                replay_teams(delta, check_rounds=True)
            continue
        try:
            observed = total_observations(event, game, delta)
        except KeyError, TypeError, ValueError:
            observed = None
        if boundary:
            late_end = kind == "game-ended-round" and matched is not None and matched is not current
            # Rounds are played in order, so an undo can't touch a round once a later round has started and its start
            # still stands. Undos come latest first, so once that start is undone, an undo for the round before it is
            # the next step back.
            late_reversal = (
                kind in {"game-!started-round", "game-!ended-round"}
                and matched is not None
                and matched is not next(reversed(rounds.values()))
            )
            unplaced_start = kind == "game-started-round" and number is None
            # Nor can a round start again once a later round has started.
            late_start = kind == "game-started-round" and number is not None and bool(rounds) and number < max(rounds)
            if (
                (kind != "game-started-round" and matched is None)
                or late_end
                or late_reversal
                or unplaced_start
                or late_start
            ):
                # Replay can't place a start without a readable round number or an end or reversal that matches no
                # round, and an end for a round that isn't open may repeat an earlier report, so no total or result
                # it reports is used. Nor is one reported with an undo or start that comes after a later round has
                # started. Its teams still count, as above. Import still checks its reports, and an unmatched end needs
                # an independently reported result. Totals it reports, or can't give, may be newer than those already
                # read.
                if check_rounds:
                    replay_teams(game, check_rounds=True)
                    replay_teams(delta, check_rounds=True)
                    if kind == "game-ended-round" and matched is None:
                        unmatched_ends.add(number)
                if late_end:
                    # For adding a game, its round has ended, so another end for it is a repeat.
                    ended.add(matched.number)
                if observed != {}:
                    doubt_totals(player_totals)
                continue
        if names_other:
            # Replay can't place an event that names a round it doesn't know and not the latest one, such as the end
            # of a later round's buy phase, so it is skipped as an end that matches no round is. Its teams still count,
            # as above, and adding a game still checks them. Totals it reports, or can't give, may be newer than those
            # already read.
            if check_rounds:
                replay_teams(game, check_rounds=True)
                replay_teams(delta, check_rounds=True)
            if observed != {}:
                doubt_totals(player_totals)
            continue
        full = event.get("includesFullState", False)
        # A game end that a later reversal undoes counts as never having happened, so it ends nothing, and the round it
        # left open goes on, with its own report and the events after it counting as part of that round.
        ends_game = names_end and not undone_end
        # A new attempt has no results yet, even ones reported with its start, as a round start has none. A later
        # report can give them.
        # A full report's results replace the earlier ones. Results given as null, or as anything but a list, give
        # none, so the earlier ones stay. Adding a game has already rejected results that aren't a list.
        segments = game.get("segments")
        if full and isinstance(segments, list) and not starts_attempt:
            final_segments = segments
            if kind == "game-ended-round" and matched.number in won_rounds(final_segments):
                # The round's own end report gives its result. A later report can still change or drop it.
                end_results.add(matched.number)
            if ends_game:
                game_end_results = won_rounds(final_segments)
            reported_play = reported_play or bool(final_segments)
            # The round being played has no result yet, so only the report with its end, or the game end's own
            # report, can give it one. A report during the round that lists one, such as a result left over from an
            # abandoned attempt, gives none. Once the game has ended, no round is being played.
            round_event = kind in {"game-started-round", "game-ended-round"}
            playing = current is not None and not round_event and not ends_game and not game_ended
            reported_during = {current.number} if playing else set()
        restarts_round = kind == "game-started-round" and number in start_totals
        if kind == "game-!started-round" or restarts_round:
            # Undoing a round's start, or starting the round again, takes back its play so far. Totals that changed
            # since it started may count play that no longer happened, so they stay unknown until a full report gives
            # them again, which may be this one.
            before = start_totals.pop(number if restarts_round else matched.number, {})
            for player_id, totals in player_totals.items():
                if before.get(player_id) != totals:
                    totals.observe({}, False)
        if observed is None:
            doubt_totals(player_totals)
        else:
            for player_id, post in observed.items():
                player_totals.setdefault(player_id, PlayerTotals()).observe(post, full)
        if kind == "game-started-round":
            start_totals[number] = {player_id: replace(totals) for player_id, totals in player_totals.items()}
        if ends_game:
            game_ended = True
        if check_rounds:
            teams = replay_teams(game, check_rounds=True)
            delta_teams = replay_teams(delta, check_rounds=True)
        if kind in {"game-started-round", "game-!started-round", "game-!ended-round"}:
            # A round that starts, or has its start or end undone, has no result yet, even one reported with this
            # event. A later report can give it again.
            reopened = number if kind == "game-started-round" else matched.number
            final_segments = [segment for segment in final_segments if round_result_number(segment) != reopened]
            game_end_results.discard(reopened)
            end_results.discard(reopened)
        if kind == "game-!started-round":
            del rounds[matched.number]
            ended.discard(matched.number)
            if current is matched:
                current = None
            continue
        if kind == "game-!ended-round":
            ended.discard(matched.number)
            current = matched
            current.ended_at = None
        elif kind == "game-started-round":
            ended.discard(number)
            # A start makes its round the latest one, even when it reuses a round number.
            rounds.pop(number, None)
            current = rounds[number] = RoundData(number, round_id=round_id, started_at=at)
            if round_id is not None:
                round_id_numbers[round_id] = number
        if current is None or (after_game_end and not boundary):
            # Replay skips player observations while no round is being played. The game end's own report still
            # counts for a round left open, as a round end's does, and a round event still counts.
            continue
        if kind in {"game-started-round", "game-!ended-round"}:
            # Replay can recover when an event opens a round with an unreadable actor or target; adding a game can't.
            for role in ("actor", "target"):
                entity = event.get(role)
                if entity is None:
                    continue
                if isinstance(entity, dict):
                    entity_id = entity.get("id")
                    if entity_id is None or isinstance(entity_id, str):
                        continue
                    replacement = {**entity, "id": None}
                else:
                    replacement = None
                if check_rounds:
                    raise InvalidRounds("A round event has an unreadable actor or target.")
                event = {**event, role: replacement}
        if not check_rounds:
            teams = replay_teams(game, check_rounds=False)
            delta_teams = replay_teams(delta, check_rounds=False)
        if kind == "round-!ended-freezetime":
            current.economy.clear()
            current.barriers_dropped_at = None
        elif kind == "round-ended-freezetime":
            current.barriers_dropped_at = at
            if full:
                current.economy = {
                    t["id"]: {"money": t.get("money"), "loadoutValue": t.get("loadoutValue")} for t in teams
                }
        for team in teams:
            if nonblank_text(team.get("side")):
                current.sides[team["id"]] = team["side"]
        current.observe_event(event, at, teams, delta_teams, supplement)
        if kind == "game-ended-round":
            ended.add(current.number)
            current.ended_at = at
            # A round keeps the ID from its start, or the first one an end gives it when its start gave none, so a
            # later reversal can name it.
            if current.round_id is None:
                current.round_id = round_id
            current = None

    # Adding a game has already checked every results list as it came, so Replay skips what it can't read.
    for segment in final_segments:
        number = round_result_number(segment)
        if number is None or number < 1:
            continue
        if number in reported_during or (current is not None and number == current.number and not game_ended):
            # It was listed while that round was being played, so it isn't the round's result. A round still open at
            # the end of the feed never ended, so without a game end it has no result.
            continue
        if restarted and number not in end_results and number not in game_end_results:
            # After a restart, a report can still list the abandoned attempt's results, so the new attempt takes a
            # result only for a round whose own end report names its winner, or one the game end's own full report
            # names a winner for.
            continue
        if number not in rounds:
            rounds[number] = RoundData(number)
        result = rounds[number]
        result_teams = segment.get("teams")
        for team in result_teams if isinstance(result_teams, list) else []:
            team_id = nonblank_text(team.get("id")) if isinstance(team, dict) else None
            if team_id is None:
                continue
            if nonblank_text(team.get("side")):
                result.sides[team_id] = team["side"]
            # Only a won flag of true names the winner.
            if team.get("won") is True:
                result.winner = team_id
                result.reason = nonblank_text(team.get("winType"))

    if check_rounds and not unmatched_ends.issubset(rounds):
        raise InvalidRounds("A round ends without a matching start or result.")
    scores = running_score(((n, r.winner) for n, r in rounds.items()), [team.id for team in entry.game.teams])
    summaries = [rounds[n].summary(entry.game, scores[n]) for n in sorted(rounds)]
    detail = GameDetail(game=entry.game, rounds=summaries or None)
    # Without the game's end, play that changed the totals may be missing from the feed.
    return GameReplay(detail, rounds, player_totals if game_ended else {}, reported_teams)
