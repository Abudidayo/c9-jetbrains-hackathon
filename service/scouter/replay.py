"""Ordered player observations. An undo takes the matched action's own changes back, also out of reported counts."""

from dataclasses import dataclass, replace
from typing import Literal

from .models import Ability, PlayerSample, Position

MISSING = object()


def position(value: dict | None) -> Position | None:
    if value and value.get("x") is not None and value.get("y") is not None:
        return Position(x=value["x"], y=value["y"])
    return None


def without(count, change):
    return count - change if None not in (count, change) else None


@dataclass(frozen=True, slots=True)
class Edit:
    field: str
    key: str | None
    value: object
    operation: Literal["set", "add", "remove"] = "set"
    # A mixed edit can hold other changes next to the action's own.
    owner: Literal["observation", "action", "mixed"] = "observation"
    # For a change worked out from a count the feed reported, that count.
    reading: int | None = None

    def apply(self, state, undone):
        """Change the player's state. Once the action is undone, `undone` is what it did itself to their charges."""
        value, reading = self.value, self.reading
        if undone is not None and self.owner != "observation":
            change = undone.get(self.key) if self.field == "abilities" else None
            # Only a count reported with the action can hold more than the action's own change.
            count = reading if self.operation == "add" else value
            if self.operation == "remove" or (self.owner == "action" and None in (count, change)):
                return
            # Remove just the action's own signed change from this recorded total.
            value, reading = without(value, change), without(reading, change)
        target = state
        key = self.field
        if self.key is not None:
            target = dict(state.get(self.field) or {})
            state[self.field] = target
            key = self.key
        if self.operation == "remove":
            target.pop(key, None)
            return
        if self.operation == "add":
            before = target.get(key)
            if self.field == "health" and before is None:
                return  # A change without a known balance adds no new observation.
            # A count the feed reported sets a balance that the changes before it can't give.
            value = reading if before is None else None if value is None else before + value
        # A count worked out below 0 can't be right, so it is unknown.
        target[key] = None if self.field in ("abilities", "health") and isinstance(value, int) and value < 0 else value


def edits_for_player(before, after, increments, effect_fields, effect_charges, mixed, listed, reported):
    for field, value in after.items():
        previous = before.get(field, MISSING)
        owner = "action" if field in effect_fields else "observation"
        if not isinstance(value, dict) or not value:
            if value != previous:
                yield Edit(field, None, value, owner=owner)
            continue

        members = previous if isinstance(previous, dict) else {}
        for key in (*sorted(members.keys() - value.keys()), *value):
            source = owner
            if field == "abilities" and key in mixed:
                source = "mixed"
            elif field == "abilities" and key in effect_charges:
                source = "action"
            if key not in value:
                yield Edit(field, key, None, "remove", source)
                continue

            prior = members.get(key, MISSING)
            reading = value[key]
            if field == "abilities":
                movement = increments.get(key, MISSING)
                if prior is not MISSING and prior is not None and reading is not None:
                    movement = reading - prior
                if movement is not MISSING:
                    # A zero net change may still include the action's own and another one. A count the feed reports is
                    # kept even when it matches, so it can set the balance again if an undo changes the one before it.
                    if movement != 0 or prior is MISSING or source == "mixed" or key in reported:
                        yield Edit(field, key, movement, "add", source, reading if key in reported else None)
                    continue
            # A missing count is kept even when the one before it is missing too, as an undo can bring that one back.
            if reading != prior or source == "mixed" or (field == "abilities" and key in reported):
                if source == "mixed" and reading is None and key not in listed:
                    # The player reports no other change of this ability, so the missing count is all the cast's doing.
                    # Undoing the cast brings the count before it back.
                    source = "action"
                yield Edit(field, key, reading, owner=source)

    for field in before.keys() - after.keys():
        owner = "action" if field in effect_fields else "observation"
        yield Edit(field, None, None, "remove", owner)


@dataclass(slots=True)
class PlayerUpdate:
    player_id: str
    edits: tuple[Edit, ...]

    def take_out(self, ability_id, change):
        """A count the feed reports after an action includes it, so undoing the action changes that count too."""

        def corrected(edit):
            if (edit.field, edit.key) != ("abilities", ability_id):
                return edit
            # The value of an "add" is a change, so only its reading is a count that includes the action.
            value = without(edit.value, change) if edit.operation == "set" else edit.value
            return replace(edit, value=value, reading=without(edit.reading, change))

        self.edits = tuple(map(corrected, self.edits))

    def apply(self, states, undone=None):
        previous = states.get(self.player_id, {})
        state = previous.copy()
        for edit in self.edits:
            edit.apply(state, undone)
        states[self.player_id] = state
        return state if state != previous else None

    def sample(self, at, previous_event_at, state):
        abilities = state.get("abilities")
        sample = PlayerSample(
            at=at,
            previous_event_at=previous_event_at,
            player_id=self.player_id,
            team_id=state["team_id"],
            name=state.get("name"),
            agent=state.get("agent"),
            position=position(state.get("position")),
            alive=state.get("alive"),
            weapon=state.get("weapon"),
            abilities=[Ability(id=k, charges=v) for k, v in abilities.items()] if abilities is not None else None,
            health=state.get("health"),
        )
        sample._ultimate_points = state.get("ultimate_points")
        if "ability_ready" in state:
            sample._ability_ready = state["ability_ready"]
        return sample
