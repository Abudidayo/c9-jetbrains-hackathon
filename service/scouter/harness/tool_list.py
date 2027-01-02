"""Expose the runner's argument types as OpenAI function schemas."""

import json
from collections.abc import Sequence
from functools import lru_cache, reduce
from inspect import Parameter, signature, unwrap
from operator import or_
from types import UnionType
from typing import Annotated, Literal, get_args, get_origin

from pydantic import BaseModel, ConfigDict, Field, ValidationError, create_model

from ..agents import name_key
from ..places import places_for_map
from ..weapons import GUNS_BY_KEY
from .count import CountTools
from .find import FindTools
from .reference import agent_abilities
from .results import GameRow
from .runner import ToolRunner

COUNTS = {
    "rounds_won": "Rounds a team won out of those with a known winner.",
    "kill_totals": "Total kills or deaths per player, most first.",
    "economy": "How often a team bought at each level.",
    "duels": "Who won the fights between players on opposite teams.",
    "count_kills": "Where a team or player got kills or died.",
    "weapon_use": "Which guns a team or player had after the buy phase, or got kills with.",
    "position_heat": "Where a team or player was standing, from the recorded positions.",
    "ability_use": "Which abilities a team used, and where the player stood and faced.",
    "spike": "Where and by whom the spike was planted or defused.",
    "ability_order": "Which abilities a team used close together, and which came first.",
}
DESCRIPTIONS = {
    "find_rounds": "Make a round set that isn't ready yet, such as rounds won.",
    **COUNTS,
    "compare": "Run the same count on two round sets.",
    "agent_abilities": "What our agents' abilities do. Needed before you give an option.",
    "write_answer": "Send the rows that answer the question, and options if the coach asks what to do.",
}
ARGUMENTS = {
    "team": "Leave out. Only set it to count the other team in these rounds.",
    "map": "Map name.",
    "side": "The named team's side.",
    "agents": "Our agents.",
    "round_set": "Round set name, such as R1.",
    "buy_level": "The named team's buy level.",
    "pistol": "True for pistol rounds, false for other rounds.",
    "plant_site": "Site where the spike was planted on the open map.",
    "winner": "Which team won the round.",
    "player": "Player name.",
    "against": "Name of the opposing player.",
    "agent": "Agent name.",
    "ability": "Ability name. Leave out to count every ability.",
    "with_ability": "Name of the other ability in the pair.",
    "area": "Place to count in. Leave out to count every place.",
    "facing": "Place the player faced. Leave out to see every place they faced.",
    "split_by": "Give a separate row for each of these.",
    "part": "Part of the round to count. Leave out for the whole round.",
    "kind": "Count kills or deaths.",
    "gun": "Gun name. Leave out to count every gun.",
    "action": "Count plants or defuses.",
    "within_seconds": "Most seconds allowed between uses.",
    "tool": "The count to run on both round sets.",
    "first": "First round set name.",
    "second": "Second round set name.",
    "filters": "Arguments for the chosen count, excluding round_set.",
}
TOOL_ARGUMENTS = {"weapon_use": {"action": "Count guns held at the end of the buy phase, or kills made with them."}}
# The app fills in the game set. An end reason is free text in the records.
HIDDEN_ARGUMENTS = {"game_set", "end_reason"}
STRICT = ConfigDict(extra="forbid", strict=True)
RoundSetName = Annotated[str, Field(pattern=r"^R[0-9]+$")]
RowName = Annotated[str, Field(pattern=r"^C[0-9]+\.[0-9]+$")]
MAX_CLAIMS = 5
MAX_OPTIONS = 3


def _choices(names: Sequence[str | None], *, shared: bool = False):
    if not names or any(not name or not name.strip() for name in names):
        return str
    unique = dict.fromkeys(names)
    if len({name_key(name) for name in names}) != len(unique if shared else names):
        return str
    return Literal[tuple(unique)]


def _narrow(annotation, choices):
    if annotation is str:
        return choices
    if get_origin(annotation) is list:
        return list[choices]
    if isinstance(annotation, UnionType) and type(None) in get_args(annotation):
        return _narrow(next(arg for arg in get_args(annotation) if arg is not type(None)), choices) | None
    if get_origin(annotation) is Annotated:
        item, *metadata = get_args(annotation)
        return Annotated[_narrow(item, choices), *metadata]
    return annotation


def _fields(tool: str, function, enums: dict) -> dict:
    fields = {}
    descriptions = ARGUMENTS | TOOL_ARGUMENTS.get(tool, {})
    for name, parameter in signature(unwrap(function)).parameters.items():
        if parameter.kind is Parameter.POSITIONAL_ONLY and name != "round_set":
            continue
        if name in HIDDEN_ARGUMENTS:
            continue
        annotation = RoundSetName if name == "round_set" else parameter.annotation
        if name in enums:
            annotation = _narrow(annotation, enums[name])
        default = ... if parameter.default is Parameter.empty else parameter.default
        fields[name] = (annotation, Field(default, description=descriptions[name]))
    return fields


def _compact_schema(value):
    if isinstance(value, list):
        return [_compact_schema(item) for item in value]
    if not isinstance(value, dict):
        return value
    compact = {
        key: _compact_schema(item)
        for key, item in value.items()
        if key != "title" and (key != "default" or item is not None)
    }
    if alternatives := compact.get("anyOf"):
        choices = [item for item in alternatives if item.get("type") != "null"]
        if len(choices) == 1:
            del compact["anyOf"]
            compact.update(choices[0])
        elif choices:
            compact["anyOf"] = choices
    return compact


@lru_cache(maxsize=128)
def _parameters(model: type[BaseModel]) -> dict:
    return _compact_schema(model.model_json_schema())


def _argument_error(error: ValidationError, *, prefix: str = "") -> ValueError:
    first = error.errors(include_input=False, include_url=False)[0]
    kind = first["type"]
    field = prefix.rstrip(".")
    if first["loc"]:
        field = prefix + ".".join(map(str, first["loc"]))
    if kind in {"json_invalid", "model_type"} and not field:
        return ValueError("Give the arguments as a valid JSON object.")
    if kind == "missing":
        return ValueError(f"Add the required argument '{field}'.")
    if kind == "too_long":
        return ValueError(f"Give at most {first['ctx']['max_length']} {field}.")
    if kind == "string_pattern_mismatch":
        return ValueError(f"Give only the name in '{field}', such as {'C1.3' if 'rows' in field else 'R1'}.")
    if kind == "extra_forbidden":
        return ValueError(f"Remove the unknown argument '{field}'.")
    if kind == "literal_error" and field:
        return ValueError(f"Give '{field}' one of: {first['ctx']['expected']}.")
    return ValueError(f"Give '{field or 'arguments'}' a value allowed by the tool.")


type Names = tuple[str | None, ...]


# Building these and their schemas takes longer than most counts, and every question on a game needs the same ones.
@lru_cache(maxsize=8)
def _models(
    names: Names, all_agents: Names, ours: Names, player_names: Names, map_name: str | None, player_totals: bool
) -> tuple[dict[str, type[BaseModel]], dict[str, type[BaseModel]]]:
    agents = _choices(all_agents, shared=True)
    our_agents = _choices(ours, shared=True)
    player_names = _choices(player_names)
    map_places = places_for_map(map_name)
    places = _choices(list(dict.fromkeys(place.name for place in map_places)))
    enums = dict(
        team=_choices(names),
        player=player_names,
        against=player_names,
        agent=agents,
        # Options are only about the coach's own agents.
        agents=our_agents,
        area=places,
        facing=places,
        plant_site=_choices([place.name for place in map_places if place.region == "Site"], shared=True),
        gun=_choices(list(GUNS_BY_KEY.values())),
    )
    counts = (
        COUNTS
        if player_totals
        else {tool: description for tool, description in COUNTS.items() if tool != "kill_totals"}
    )
    functions = {
        "find_rounds": FindTools.find_rounds,
        **{tool: getattr(CountTools, tool) for tool in counts},
        "compare": ToolRunner._compare,
        "agent_abilities": agent_abilities,
        # The schemas already list the open map's places and the app names the highlight.
    }
    models = {}
    compare_filters = {}
    for tool, function in functions.items():
        fields = _fields(tool, function, enums)
        if tool in counts:
            compare_filters[tool] = create_model(
                f"{tool}_filters", __config__=STRICT, **{k: v for k, v in fields.items() if k != "round_set"}
            )
        if tool == "compare":
            fields["tool"] = (Literal[tuple(counts)], Field(description=ARGUMENTS["tool"]))
            fields["first"] = (RoundSetName, Field(description=ARGUMENTS["first"]))
            fields["second"] = (RoundSetName, Field(description=ARGUMENTS["second"]))
            filters = reduce(or_, compare_filters.values())
            fields["filters"] = (filters | None, Field(None, description=ARGUMENTS["filters"]))
        models[tool] = create_model(tool, __config__=STRICT, **fields)
    option = create_model(
        "WrittenOption",
        __config__=STRICT,
        agent=(
            our_agents,
            Field(min_length=1),
        ),
        ability=(str, Field(min_length=1, description="Ability name from agent_abilities.")),
        text=(str, Field(min_length=1, description="One sentence about what this ability can do here.")),
    )
    models["write_answer"] = create_model(
        "write_answer",
        __config__=STRICT,
        rows=(
            list[RowName],
            Field(default_factory=list, max_length=MAX_CLAIMS, description="Rows to show, such as C1.3."),
        ),
        options=(list[option], Field(default_factory=list, max_length=MAX_OPTIONS)),
        cannot_answer=(bool, Field(False, description="True if the question cannot be answered from this game.")),
    )
    return models, compare_filters


class ToolList:
    def __init__(self, game: GameRow, coach_team_id: str, teams: dict[str, str | None], *, player_totals: bool = True):
        names = list(teams.values())
        # Other games in the list can hold another team with this name, so the tools get the id of the open game's team.
        self.team_ids = {name: team_id for team_id, name in teams.items() if name and names.count(name) == 1}
        players = game.players or []
        models, compare_filters = _models(
            tuple(names),
            tuple(player.agent for player in players),
            tuple(player.agent for player in players if player.team_id == coach_team_id),
            tuple(player.player_name for player in players),
            game.label.map,
            player_totals,
        )
        # Copies, as a question can take tools off its own list.
        self.models, self.compare_filters = models.copy(), compare_filters.copy()

    def schemas(self, *, only_write: bool = False) -> list[dict]:
        return [
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": DESCRIPTIONS[name],
                    "parameters": _parameters(model),
                },
            }
            for name, model in self.models.items()
            if not only_write or name == "write_answer"
        ]

    def parse(self, name: str, arguments: str) -> dict:
        if name not in self.models:
            raise ValueError("Choose a tool from the tool list.")
        try:
            if name == "compare":
                data = json.loads(arguments)
                if (
                    isinstance(data, dict)
                    and isinstance(tool := data.get("tool"), str)
                    and tool in self.compare_filters
                ):
                    # A field allowed by another count may be unknown to the chosen count.
                    filters = data.get("filters")
                    try:
                        self.compare_filters[tool].model_validate({} if filters is None else filters)
                    except ValidationError as error:
                        raise _argument_error(error, prefix="filters.") from None
            parsed = self.models[name].model_validate_json(arguments)
        except ValidationError as error:
            raise _argument_error(error) from None
        except json.JSONDecodeError:
            raise ValueError("Give the arguments as a valid JSON object.") from None
        args = parsed.model_dump(exclude_unset=True)
        for filters in (args, args.get("filters") or {}):
            if team := filters.get("team"):
                filters["team"] = self.team_ids.get(team, team)
        return args
