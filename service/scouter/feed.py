from collections.abc import Iterable
from compression import zstd
from dataclasses import dataclass, field
from pathlib import Path

import orjson

from .catalog import Entry
from .models import (
    Ability,
    Cast,
    GameDetail,
    Kill,
    PlayerSample,
    Position,
    Round,
    RoundEvent,
    RoundTeam,
    Spike,
    Timeline,
)


def records(path: Path):
    if path.suffix == ".json":  # The small, hand-written sample is a readable JSON array.
        yield from orjson.loads(path.read_bytes())
    else:
        with zstd.open(path, "rb") as stream:
            for line in stream:
                yield orjson.loads(line)


def position(value: dict | None) -> Position | None:
    if value and value.get("x") is not None and value.get("y") is not None:
        return Position(x=value["x"], y=value["y"])
    return None


def supplement_positions(entry: Entry) -> dict:
    if not entry.supplement or not entry.supplement.is_file():
        return {}
    return {
        cast["grid_event_id"]: position((cast.get("interpolated") or {}).get("position"))
        for cast in records(entry.supplement)
        if cast["game_id"] == entry.grid_id and cast.get("in_grid")
    }


KILL_EVENTS = {"player-killed-player", "player-teamkilled-player", "player-selfkilled-player"}


def reported_event(event, at, supplement):
    kind = event["type"]
    actor = event.get("actor") or {}
    target = event.get("target") or {}
    if kind == "player-used-ability":
        state = actor.get("state") or {}
        precise = supplement.get(event["id"])
        point = precise or position(state.get("position") or (state.get("game") or {}).get("position"))
        return Cast(
            at=at,
            player_id=actor["id"],
            ability_id=target["id"],
            charges_left=(target.get("state") or {}).get("charges"),
            cast_position=point,
            position_source="supplement" if precise else "feed" if point else None,
        )
    if kind in KILL_EVENTS:
        return Kill(at=at, killer_id=actor["id"], victim_id=target["id"])
    if "Bomb" in kind:
        return Spike(at=at, action=kind, player_id=actor.get("id") if actor.get("type") == "player" else None)
    return None


def player_patches(teams, delta_teams, cast, caster_team):
    """Pair player reports by identity. A cast target can also report the caster's remaining charges."""
    posts = {p["id"]: (t["id"], p) for t in teams for p in t.get("players") or []}
    deltas = {p["id"]: (t["id"], p) for t in delta_teams for p in t.get("players") or []}
    if cast:
        delta_team, delta = deltas.get(cast.player_id, (caster_team, {}))
        team, post = posts.get(cast.player_id, (delta_team, {}))
        report = delta | post
        # Explicit null and empty inventories take precedence. With no inventory report,
        # the target's remaining count (possibly unknown) is the observation for this cast.
        accepts_target_count = "abilities" not in report or bool(report["abilities"])
        has_charge_delta = any(a["id"] == cast.ability_id and "charges" in a for a in delta.get("abilities") or [])
        if team and accepts_target_count and (cast.charges_left is not None or not has_charge_delta):
            ability = {"id": cast.ability_id, "charges": cast.charges_left}
            posts[cast.player_id] = team, post | {"abilities": [ability, *post.get("abilities", [])]}

    for player_id, (team_id, post) in posts.items():
        _, delta = deltas.pop(player_id, (team_id, {}))
        yield team_id, player_id, post, delta
    for player_id, (team_id, delta) in deltas.items():
        yield team_id, player_id, {}, delta


def charge_after(previous, increment):
    return previous + increment if previous is not None and increment is not None else None


def ability_changes(previous, feed_charges, post, delta, full):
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
    for ability in post.get("abilities") or []:
        key = ability["id"]
        if "charges" in ability:
            increments.pop(key, None)
            charges[key] = ability["charges"]
        else:
            charges.setdefault(key, None)

    # Record the movement from the corrected balance. Absolute readings also describe
    # a movement when both ends are known, so they replay correctly after a later undo.
    for key, value in charges.items():
        if value is not None and previous.get(key) is not None:
            difference = value - previous[key]
            if difference:
                increments[key] = difference
            else:
                increments.pop(key, None)
        elif previous.get(key) != feed_charges.get(key):
            increments.pop(key, None)
    return charges, increments


def player_state(old, post, delta, full, feed_state):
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
        state["abilities"], increments = ability_changes(previous, feed_charges, post, delta, full)
    return state, increments


def rebase_fields(before, after, current, increments):
    """Replay the entries that changed in a position or inventory onto the corrected state."""
    previous = before or {}
    result = dict(current or {})
    for key in previous.keys() - after.keys():
        result.pop(key, None)
    for key, value in after.items():
        if key in increments:
            result[key] = charge_after(result.get(key), increments[key])
        elif key not in previous or previous[key] != value:
            result[key] = value
    return result


def event_effects(event, player_id, delta):
    """Identify which replay fields this action owns inside a broader player observation."""
    kind = event["type"]
    actor = event.get("actor") or {}
    target = event.get("target") or {}
    if kind in KILL_EVENTS or kind in {"game-respawned-player", "player-respawned-player"}:
        return ({"alive"} if player_id == target.get("id") else set()), set()
    if kind == "player-used-ability":
        return set(), ({target["id"]} if player_id == actor.get("id") else set())
    if "Bomb" in kind:
        return set(), set()

    # For other actions, only explicitly changed fields of a player involved in the action are attributable.
    for entity in (actor, target):
        if entity.get("type") == "player" and entity.get("id") == player_id:
            changed = ((entity.get("stateDelta") or {}).get("game") or {}) | delta
            fields = {"name", "position", "alive"} & changed.keys()
            if "character" in changed:
                fields.add("agent")
            if "abilities" in changed and not changed["abilities"]:
                fields.add("abilities")
            return fields, {a["id"] for a in changed.get("abilities") or [] if "charges" in a}
    return set(), set()


@dataclass
class PlayerChange:
    player_id: str
    before: dict
    after: dict
    increments: dict
    effect_fields: set[str]
    effect_charges: set[str]

    def undo_effects(self):
        if not self.effect_fields and not self.effect_charges:
            return
        # Replace the snapshot instead of mutating it: later changes share it as their baseline.
        state = self.after.copy()
        previous_charges = self.before.get("abilities") or {}
        if "abilities" in self.effect_fields:
            self.effect_charges.update(previous_charges)
            self.effect_charges.update(state.get("abilities") or {})
        elif self.effect_charges:
            observed_charges = state.get("abilities") or {}
            if self.effect_charges.intersection(previous_charges.keys() | observed_charges.keys()):
                charges = {k: v for k, v in observed_charges.items() if k not in self.effect_charges}
                charges.update((k, v) for k, v in previous_charges.items() if k in self.effect_charges)
                if charges or self.before.get("abilities") is not None:
                    state["abilities"] = charges
                else:
                    # The cast was the only evidence of an inventory.
                    self.effect_fields.add("abilities")
        for key in self.effect_fields:
            if key in self.before:
                state[key] = self.before[key]
            else:
                state.pop(key, None)
        self.after = state
        self.increments = {key: value for key, value in self.increments.items() if key not in self.effect_charges}

    def apply(self, states):
        old = states.get(self.player_id, {})
        if old == self.before:
            state = self.after
        else:
            # An earlier event was removed. Carry forward only fields that changed at this event.
            state = old.copy()
            for key in self.before.keys() | self.after.keys():
                before = self.before.get(key)
                after = self.after.get(key)
                increments = self.increments if key == "abilities" else {}
                if before == after and not increments:
                    continue
                if isinstance(after, dict) and after:
                    state[key] = rebase_fields(before, after, old.get(key), increments)
                else:
                    state[key] = after
        states[self.player_id] = state
        return state if old != state else None

    def sample(self, at, state):
        abilities = state.get("abilities")
        return PlayerSample(
            at=at,
            player_id=self.player_id,
            team_id=state["team_id"],
            name=state.get("name"),
            agent=state.get("agent"),
            position=position(state.get("position")),
            alive=state.get("alive"),
            abilities=[Ability(id=k, charges=v) for k, v in abilities.items()] if abilities is not None else None,
        )


@dataclass
class ReplayFrame:
    at: str
    players: list[PlayerChange]
    action: RoundEvent | None


@dataclass
class RoundData:
    number: int
    started_at: str | None = None
    ended_at: str | None = None
    winner: str | None = None
    reason: str | None = None
    sides: dict = field(default_factory=dict)
    economy: dict = field(default_factory=dict)
    states: dict = field(default_factory=dict)
    frames: list[ReplayFrame] = field(default_factory=list)
    reversals: dict[tuple, list[int | None]] = field(default_factory=dict)

    def observe_event(self, event, at, teams, delta_teams, supplement):
        kind = event["type"]
        key = (kind.replace("-!", "-"), (event.get("actor") or {}).get("id"), (event.get("target") or {}).get("id"))
        reverse = "-!" in kind
        feed_states = self.states
        if reverse and self.reversals.get(key):
            index = self.reversals[key].pop()
            if index is not None:
                reversed_frame = self.frames[index]
                for change in reversed_frame.players:
                    change.undo_effects()
                reversed_frame.action = None
                self.states = {}
                for frame in self.frames:
                    for change in frame.players:
                        change.apply(self.states)

        full = event.get("includesFullState", False)
        action = None if reverse else reported_event(event, at, supplement)
        cast = action if isinstance(action, Cast) and not full else None
        caster_team = None
        if cast:
            caster_team = (event["actor"].get("state") or {}).get("teamId") or self.states.get(cast.player_id, {}).get(
                "team_id"
            )
        players = []
        for team_id, player_id, post, delta in player_patches(teams, delta_teams, cast, caster_team):
            if full and not post:
                continue
            old = self.states.get(player_id, {})
            state, increments = player_state(old, post, {} if full else delta, full, feed_states.get(player_id, {}))
            state["team_id"] = team_id
            if old != state or increments:
                fields, charges = event_effects(event, player_id, delta)
                players.append(PlayerChange(player_id, old, state, increments, fields, charges))
                self.states[player_id] = state
        index = None
        if players or action:
            index = len(self.frames)
            self.frames.append(ReplayFrame(at, players, action))
        if not reverse:
            self.reversals.setdefault(key, []).append(index)

    def summary(self, game):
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
        )

    def timeline(self, game_id):
        states = {}
        samples = []
        actions = []
        for frame in self.frames:
            if frame.action:
                actions.append(frame.action)
            for change in frame.players:
                state = change.apply(states)
                if state is not None:
                    samples.append(change.sample(frame.at, state))
        return Timeline(
            game_id=game_id,
            round_number=self.number,
            players=sorted(samples, key=lambda p: p.at) or None,
            events=sorted(actions, key=lambda e: e.at) if self.started_at else None,
        )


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
            games = (event.get("seriesState") or {}).get("games") or []
            changed = (event.get("seriesStateDelta") or {}).get("games") or []
            if kind in {"series-started-game", "series-!started-game", "series-ended-game"}:
                current_game = event["target"]["id"]
            elif kind in {"game-started-round", "game-ended-round", "game-!started-round"}:
                current_game = event["actor"]["id"]
            elif changed:
                current_game = changed[-1]["id"]
            elif len(games) == 1:
                current_game = games[0]["id"]
            if current_game == entry.grid_id:
                state = next((g for g in games if g["id"] == entry.grid_id), {})
                delta = next((g for g in changed if g["id"] == entry.grid_id), {})
                yield envelope["occurredAt"], event, state, delta


def round_number(target: dict) -> int | None:
    number = (target.get("state") or {}).get("sequenceNumber")
    if number is not None:
        return number
    suffix = target.get("id", "").rsplit("-", 1)[-1]
    return int(suffix) if suffix.isdigit() else None


def read_game(entry: Entry) -> tuple[GameDetail, dict[int, RoundData]]:
    supplement = supplement_positions(entry)
    rounds = {}
    current = None
    final_segments = []
    for at, event, game, delta in game_events(records(entry.feed), entry):
        kind = event["type"]
        full = event.get("includesFullState", False)
        if full and "segments" in game:
            final_segments = game["segments"] or []
        target = event.get("target") or {}
        if kind == "game-!started-round":
            number = round_number(target)
            rounds.pop(number, None)
            if current and current.number == number:
                current = None
            continue
        if kind == "game-!ended-round":
            current = rounds.get(round_number(target))
            if current:
                current.ended_at = None
        if kind == "game-started-round":
            number = round_number(target)
            current = RoundData(number, started_at=at) if number is not None else None
            if current:
                rounds[number] = current
        if current is None:
            continue
        teams = game.get("teams") or []
        if kind == "round-!ended-freezetime":
            current.economy.clear()
        elif kind == "round-ended-freezetime" and full:
            current.economy = {t["id"]: {"money": t.get("money"), "loadoutValue": t.get("loadoutValue")} for t in teams}
        for team in teams:
            if team.get("side"):
                current.sides[team["id"]] = team["side"]
        current.observe_event(event, at, teams, delta.get("teams") or [], supplement)
        if kind == "game-ended-round":
            current.ended_at = at
            current = None

    for segment in final_segments:
        if segment.get("type") != "round":
            continue
        number = segment["sequenceNumber"]
        if number not in rounds:
            rounds[number] = RoundData(number)
        result = rounds[number]
        for team in segment.get("teams") or []:
            if team.get("side"):
                result.sides[team["id"]] = team["side"]
            if team.get("won"):
                result.winner = team["id"]
                result.reason = team.get("winType") or None

    summaries = [rounds[n].summary(entry.game) for n in sorted(rounds)]
    return GameDetail(game=entry.game, rounds=summaries or None), rounds
