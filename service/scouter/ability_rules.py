"""What each ability does to its charges on each patch, from the rules file next to this module (D-061).

The file is public game knowledge from patch notes and the wiki, not match data. Values change between patches, so each
ability has a list of entries for patch ranges. A value that wasn't verified is null, which means unknown, never zero.
"""

import json
import re
from functools import cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .agents import AGENT_NAMES, agent_name, name_key

RULES_FILE = Path(__file__).with_name("ability_rules.json")
PATCH = re.compile(r"(\d+)\.(\d+)")


def patch_key(patch: str | None) -> tuple[int, int] | None:
    """A patch such as "11.04" as numbers that sort in release order. One that can't be read is None."""
    match = PATCH.fullmatch(patch.strip()) if isinstance(patch, str) else None
    return (int(match[1]), int(match[2])) if match else None


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Cooldown(Strict):
    kind: Literal["cooldown"]
    seconds: float | None = Field(gt=0)


class Kills(Strict):
    kind: Literal["kills"]
    kills: int | None = Field(ge=1)


class NoRecharge(Strict):
    kind: Literal["none"]


type Recharge = Annotated[Cooldown | Kills | NoRecharge, Field(discriminator="kind")]


class Fuel(Strict):
    capacity: float | None = Field(gt=0)
    drain_per_second: float | None = Field(gt=0)
    regen_per_second: float | None = Field(gt=0)
    regen_delay_seconds: float | None = Field(ge=0)
    min_to_activate: float | None = Field(ge=0)
    # How fast the fuel drains with every ability of the pool on at once. It isn't the sum of their own rates.
    drain_all_on_per_second: float | None = Field(None, gt=0)
    # The other abilities of the agent that draw on the same fuel.
    shared_with: list[str] = []


class AbilityRule(Strict):
    from_patch: str
    to_patch: str | None
    name: str
    slot: Literal["basic", "signature", "ultimate"]
    max_charges: int | None = Field(ge=1)
    free_charges: int | None = Field(ge=0)
    cost: int | None = Field(ge=0)
    recharge: Recharge | None
    fuel: Fuel | None
    duration_seconds: float | None = Field(gt=0)
    ult_points: int | None = Field(ge=1)
    notes: str | None = None
    sources: list[str] = Field(min_length=1)

    @model_validator(mode="after")
    def readable_patches(self):
        start, end = patch_key(self.from_patch), patch_key(self.to_patch)
        if start is None or (self.to_patch is not None and (end is None or end < start)):
            raise ValueError(f"{self.name} has a patch range that can't be read: {self.from_patch} to {self.to_patch}.")
        return self


class Covers(Strict):
    from_patch: str
    to_patch: str


class RulesFile(Strict):
    version: Literal[1]
    covers: Covers
    agents: dict[str, dict[str, list[AbilityRule]]]

    @model_validator(mode="after")
    def ranges_in_order(self):
        known_agents = set(AGENT_NAMES.values())
        for agent, abilities in self.agents.items():
            if agent not in known_agents:
                raise ValueError(f"{agent} is not an agent name as agents.py gives it.")
            keys = [name_key(ability_id) for ability_id in abilities]
            if len(set(keys)) != len(keys):
                raise ValueError(f"{agent} lists one ability twice.")
            for ability_id, entries in abilities.items():
                if not entries:
                    raise ValueError(f"{agent} {ability_id} has no entries.")
                for earlier, later in zip(entries, entries[1:], strict=False):
                    # Some patch numbers were never released, such as one between two whose notes follow each other,
                    # so a gap is allowed. A patch in a gap has no entry, which means unknown.
                    end = patch_key(earlier.to_patch)
                    if end is None or patch_key(later.from_patch) <= end:
                        raise ValueError(f"{agent} {ability_id}: patch ranges must be oldest first and not overlap.")
        return self


class RuleMatch(BaseModel):
    """The rule for one ability on one game's patch, and which ability it is in the file."""

    model_config = ConfigDict(frozen=True)

    agent: str
    ability_id: str
    patch: str
    rule: AbilityRule


def read_rules(path: Path = RULES_FILE) -> RulesFile:
    try:
        return RulesFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError, ValidationError) as error:
        raise ValueError(f"The ability rules file {path.name} can't be read: {error}") from error


@cache
def _rules() -> RulesFile:
    return read_rules()


def _build_index(rules: RulesFile) -> dict[tuple[str, str], tuple[str, list[AbilityRule]]]:
    return {
        (agent, name_key(ability_id)): (ability_id, entries)
        for agent, abilities in rules.agents.items()
        for ability_id, entries in abilities.items()
    }


@cache
def _default_index():
    return _build_index(_rules())


def _index(rules: RulesFile | None):
    """Abilities by agent and name key, so "vipers-pit" finds "viper's-pit"."""
    return _default_index() if rules is None else _build_index(rules)


def has_rules(agent: str | None, ability_id: str, rules: RulesFile | None = None) -> bool:
    """Whether the file has the ability on any patch, so a game outside its patches still says the rule is unknown."""
    return bool(agent) and (agent_name(agent), name_key(ability_id)) in _index(rules)


def rule_for(agent: str | None, ability_id: str, patch: str | None, rules: RulesFile | None = None) -> RuleMatch | None:
    """The entry for an agent's ability on a game's patch, or None when the agent, ability or patch is unknown to the
    file. A patch outside what the file covers has no entry, even when the newest entry has no end."""
    key = patch_key(patch)
    if not agent or key is None:
        return None
    covers = (rules or _rules()).covers
    if not patch_key(covers.from_patch) <= key <= patch_key(covers.to_patch):
        return None
    found = _index(rules).get((agent_name(agent), name_key(ability_id)))
    if found is None:
        return None
    file_id, entries = found
    for entry in entries:
        end = patch_key(entry.to_patch)
        if patch_key(entry.from_patch) <= key and (end is None or key <= end):
            return RuleMatch(agent=agent_name(agent), ability_id=file_id, patch=patch.strip(), rule=entry)
    return None


def ultimate_rule(agent: str | None, patch: str | None, rules: RulesFile | None = None) -> RuleMatch | None:
    """The agent's ultimate on a game's patch, the one source for the points an ultimate needs."""
    if not agent:
        return None
    for (agent_key, _), (ability_id, entries) in _index(rules).items():
        if agent_key == agent_name(agent) and any(entry.slot == "ultimate" for entry in entries):
            return rule_for(agent, ability_id, patch, rules)
    return None


def ultimate_points_needed(agent: str | None, patch: str | None, rules: RulesFile | None = None) -> int | None:
    """The points an agent's ultimate needs on a game's patch, or None when the rules don't say."""
    match = ultimate_rule(agent, patch, rules)
    return match.rule.ult_points if match else None
