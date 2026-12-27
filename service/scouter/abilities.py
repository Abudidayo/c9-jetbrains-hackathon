"""Names from the same ability catalog as the Utility panel."""

import json
import re
from collections.abc import Iterable
from functools import cache
from typing import Literal

from pydantic import BaseModel

from .agents import agent_name, name_key
from .places import MAP_DATA

# What each ability does, in Riot's own words, from the same public list and script as the catalog's names (D-049).
ABILITY_TEXT = MAP_DATA.with_name("ability-descriptions.json")
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", re.I)


def _sentence_name(name: str) -> str:
    if not name.isupper():
        return name
    return re.sub(r"(^|[\s/-])([^\W\d_])", lambda match: match[0].upper(), name.lower())


@cache
def _catalog() -> dict[str, dict[str, str]]:
    return {
        agent_name(agent["id"]): {
            name_key(ability["name"]): _sentence_name(ability["name"]) for ability in agent["abilities"]
        }
        for agent in json.loads(MAP_DATA.read_text())["agents"]
    }


class AbilityText(BaseModel):
    name: str
    kind: Literal["ability", "ultimate", "passive"]
    description: str | None


@cache
def _ability_texts() -> dict[str, tuple[AbilityText, ...]]:
    kinds = {"Ultimate": "ultimate", "Passive": "passive"}
    return {
        agent_name(agent["id"]): tuple(
            AbilityText(
                name=_sentence_name(ability["name"]),
                kind=kinds.get(ability["slot"], "ability"),
                description=ability["description"],
            )
            for ability in agent["abilities"]
        )
        for agent in json.loads(ABILITY_TEXT.read_text(encoding="utf-8"))["agents"]
    }


def ability_texts(agent: str) -> tuple[AbilityText, ...]:
    """Each ability of an agent and what it does, or none for an agent the list doesn't have."""
    return _ability_texts().get(agent_name(agent), ())


def riots_texts(abilities: Iterable[str], agents: Iterable[str]) -> list[str]:
    """Riot's text of each of these abilities, whichever agent has it, and of every ability of these agents."""
    keys, named = set(map(name_key, abilities)), set(map(agent_name, agents))
    return [
        ability.description
        for agent, texts in _ability_texts().items()
        for ability in texts
        if ability.description and (agent in named or name_key(ability.name) in keys)
    ]


@cache
def _ultimates() -> dict[str, str]:
    return {
        agent_name(agent["id"]): name_key(ability["name"])
        for agent in json.loads(MAP_DATA.read_text())["agents"]
        for ability in agent["abilities"]
        if ability["slot"] == "Ultimate"
    }


@cache
def _roles() -> dict[str, str]:
    return {agent_name(agent["id"]): agent["role"] for agent in json.loads(MAP_DATA.read_text())["agents"]}


def site_opening_rank(agent: str) -> int:
    """How early to name an agent for getting onto a place, by Riot's own role for it: Duelists and Initiators open one,
    Controllers cover the way in, and Sentinels mostly watch a place. An agent the list doesn't have is in between."""
    return {"Duelist": 0, "Initiator": 0, "Sentinel": 2}.get(_roles().get(agent_name(agent), ""), 1)


def is_ultimate(agent: str | None, ability_id: str) -> bool:
    """Whether a recorded ability is its agent's ultimate, by the catalog's slots. An unknown agent has none."""
    return bool(agent) and _ultimates().get(agent_name(agent)) == name_key(ability_id)


def ability_names() -> set[str]:
    return {name for names in _catalog().values() for name in names.values()}


def ability_name(agent: str | None, ability_id: str) -> str | None:
    if agent and (name := _catalog().get(agent_name(agent), {}).get(name_key(ability_id))):
        return name
    words = re.sub(r"[-_\s]+", " ", ability_id).strip()
    return (
        words[:1].upper() + words[1:]
        if any(letter.isalnum() for letter in words) and not UUID.fullmatch(ability_id.strip())
        else None
    )


def catalog_ability(selector: str) -> tuple[tuple[str, str], ...]:
    """The catalog agents and display names matching the requested ability."""
    key = name_key(selector)
    return tuple((agent, names[key]) for agent, names in _catalog().items() if key in names)
