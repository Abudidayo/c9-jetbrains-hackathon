"""Names from the same ability catalog as the Utility panel."""

import json
import re
from functools import cache

from .agents import agent_name, name_key
from .places import MAP_DATA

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
