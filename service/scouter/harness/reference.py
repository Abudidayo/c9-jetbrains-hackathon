"""Facts that are not match data: the named places of a map, and what each agent's abilities do."""

from typing import Annotated

from pydantic import BaseModel, Field, FiniteFloat, model_validator, validate_call

from ..abilities import AbilityText, ability_texts
from ..agents import agent_name
from ..models import Position
from ..places import nearest_place, places_for_map


class MapBox(BaseModel):
    x_min: FiniteFloat
    y_min: FiniteFloat
    x_max: FiniteFloat
    y_max: FiniteFloat

    @model_validator(mode="after")
    def ordered(self):
        if self.x_min > self.x_max or self.y_min > self.y_max:
            raise ValueError("The lower bounds of the box must come before the upper bounds.")
        return self


class MapAreas(BaseModel):
    map: str
    names: list[str]
    reason: str | None = None


class AgentKit(BaseModel):
    agent: str
    abilities: list[AbilityText]
    reason: str | None = None


class AgentAbilities(BaseModel):
    agents: list[AgentKit]


@validate_call
def agent_abilities(agents: Annotated[list[str], Field(min_length=1)]) -> AgentAbilities:
    """What each ability of the agents does, in Riot's own words (D-049). One call can ask for a whole team."""
    kits = []
    for agent in dict.fromkeys(map(agent_name, agents)):
        abilities = list(ability_texts(agent))
        reason = None if abilities else "This agent isn't on the list of agents and abilities."
        kits.append(AgentKit(agent=agent, abilities=abilities, reason=reason))
    return AgentAbilities(agents=kits)


@validate_call
def map_areas(
    map: str, box: MapBox | tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat] | None = None
) -> MapAreas:
    if isinstance(box, tuple):
        box = MapBox(x_min=box[0], y_min=box[1], x_max=box[2], y_max=box[3])
    places = places_for_map(map)
    if not places:
        return MapAreas(map=map, names=[], reason="Unknown map or no recorded named places.")
    if box is None:
        return MapAreas(map=map, names=list(dict.fromkeys(place.name for place in places)))
    names = dict.fromkeys(
        place.name for place in places if box.x_min <= place.x <= box.x_max and box.y_min <= place.y <= box.y_max
    )
    if names:
        return MapAreas(map=map, names=list(names))
    center = Position(x=box.x_min / 2 + box.x_max / 2, y=box.y_min / 2 + box.y_max / 2)
    name, _ = nearest_place(places, center)
    if name is not None:
        return MapAreas(map=map, names=[name])
    return MapAreas(map=map, names=[], reason="No named place is near the centre of this box.")
