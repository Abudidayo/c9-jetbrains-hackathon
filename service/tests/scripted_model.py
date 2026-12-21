"""Play replies back and check their arguments against the offered schemas."""

import json
import re
from copy import deepcopy
from dataclasses import dataclass
from itertools import count

from scouter.harness.model import ModelReply, ToolCall

JSON_TYPES = {"object": dict, "array": list, "string": str, "integer": int, "boolean": bool, "number": (int, float)}


def _matches(value, schema, definitions):
    if ref := schema.get("$ref"):
        return _matches(value, definitions[ref.removeprefix("#/$defs/")], definitions)
    if alternatives := schema.get("anyOf"):
        return any(_matches(value, choice, definitions) for choice in alternatives)
    if "type" in schema:
        types = JSON_TYPES[schema["type"]]
        if type(value) not in (types if isinstance(types, tuple) else (types,)):
            return False
    if "enum" in schema and value not in schema["enum"]:
        return False
    if "const" in schema and value != schema["const"]:
        return False
    if isinstance(value, dict):
        fields = schema.get("properties", {})
        return (
            set(schema.get("required", ())) <= value.keys()
            and (schema.get("additionalProperties") is not False or value.keys() <= fields.keys())
            and all(_matches(item, fields.get(name, {}), definitions) for name, item in value.items())
        )
    if isinstance(value, list):
        return schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", len(value)) and all(
            _matches(item, schema["items"], definitions) for item in value
        )
    if isinstance(value, str):
        return len(value) >= schema.get("minLength", 0) and bool(re.search(schema.get("pattern", ""), value))
    if type(value) in (int, float):
        return schema.get("minimum", value) <= value <= schema.get("maximum", value)
    return True


@dataclass(frozen=True)
class Turn:
    messages: list[dict]
    tools: list[dict]
    seconds: float


def call(tool, /, **arguments):
    return {"tool": tool, "arguments": arguments}


class ScriptedModel:
    def __init__(self, replies=(), *, validate=True):
        self.replies = iter(replies)
        self.validate = validate
        self.turns: list[Turn] = []
        self.ids = count(1)

    def reply(self, messages, tools, *, seconds):
        self.turns.append(Turn(deepcopy(messages), deepcopy(tools), seconds))
        planned = next(self.replies, None)
        assert planned is not None, f"Unexpected model turn after {messages[-1]}"
        if isinstance(planned, Exception):
            raise planned
        if isinstance(planned, ModelReply):
            reply = planned
        else:
            calls = planned if isinstance(planned, list) else [planned]
            reply = ModelReply(
                None,
                [ToolCall(str(next(self.ids)), item["tool"], json.dumps(item["arguments"])) for item in calls],
            )
        if self.validate:
            offered = {tool["function"]["name"]: tool["function"]["parameters"] for tool in tools}
            for item in reply.calls:
                assert item.name in offered
                schema = offered[item.name]
                assert _matches(json.loads(item.arguments), schema, schema.get("$defs", {})), item
        return reply
