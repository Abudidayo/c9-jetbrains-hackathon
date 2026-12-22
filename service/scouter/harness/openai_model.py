"""Run little homie's model at OpenAI, for the hosted sample site only (DECISIONS D-059).

Only the invented sample may go through here: GRID match data never leaves the coach's machine (DATA_LICENSING rule 4).
It uses OpenAI's Responses API because GPT-6 Luna takes tools on the Chat Completions API only with reasoning off:
https://developers.openai.com/api/docs/models/gpt-6-luna
"""

import http.client
import json
import os
import re
import socket
from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from time import monotonic

from .model import ModelOutOfRoom, ModelReply, ModelTimeout, ModelUnavailable, ToolCall

_HOST = "api.openai.com"
_PATH = "/v1/responses"
# It includes the model's reasoning, so it is set higher than the local model's 600 (D-059).
_REPLY_TOKENS = 2000

NOT_SET_UP = "Little homie is not set up properly on this site. Please tell the Team Scouter team."
BUSY = "Little homie is busy right now. Wait a minute and ask again."
OUT_OF_BUDGET = "Little homie has used up its budget for now. Please tell the Team Scouter team."
OUT_OF_REACH = "Little homie can't be reached right now. Try again in a few minutes."
_BUDGET_CODES = {
    "credit_balance_exhausted",
    "insufficient_quota",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
}


class OpenAIModel:
    def __init__(
        self,
        name: str | None = None,
        *,
        connect: Callable[[float], http.client.HTTPConnection] = lambda seconds: http.client.HTTPSConnection(
            _HOST, timeout=seconds
        ),
    ):
        self.name = name or os.environ.get("SCOUTER_OPENAI_MODEL") or "gpt-6-luna"
        self.reasoning = os.environ.get("SCOUTER_OPENAI_REASONING") or "low"
        self._key = os.environ.get("OPENAI_API_KEY", "").strip()
        self._connect = connect

    def in_use(self) -> AbstractContextManager[None]:
        """Nothing to start: the model is always running at OpenAI."""
        return nullcontext()

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        # An odd character would make the HTTP client raise an error that quotes the key.
        if not re.fullmatch(r"[!-~]+", self._key):
            raise ModelUnavailable(NOT_SET_UP)
        deadline = monotonic() + seconds
        body = {
            "model": self.name,
            "input": [item for message in messages for item in _input_items(message)],
            # Our tools have optional fields, which strict mode doesn't take.
            "tools": [{"type": "function", **tool["function"], "strict": False} for tool in tools],
            "tool_choice": "required",
            "reasoning": {"effort": self.reasoning},
            "max_output_tokens": _REPLY_TOKENS,
            "store": False,
        }
        # On a timeout the connection closes. No temperature: the API refuses it while the model reasons.
        connection = self._connect(_left(deadline))
        try:
            connection.connect()
            sock = connection.sock
            sock.settimeout(_left(deadline))
            connection.request(
                "POST",
                _PATH,
                json.dumps(body),
                {"Content-Type": "application/json", "Authorization": f"Bearer {self._key}"},
            )
            sock.settimeout(_left(deadline))
            with connection.getresponse() as response:
                status, payload = response.status, _read(response, sock, deadline)
        except TimeoutError:
            raise ModelTimeout() from None
        except OSError, http.client.HTTPException:
            raise ModelUnavailable(OUT_OF_REACH) from None
        finally:
            connection.close()

        try:
            data = json.loads(payload)
        except ValueError:
            data = None
        if status != 200 or isinstance(data, dict) and data.get("status") == "failed":
            raise _refusal(status, data)
        try:
            return _parse_reply(data)
        except ValueError, TypeError, KeyError, AttributeError:
            return ModelReply(None, [])


def _left(deadline: float) -> float:
    if (left := deadline - monotonic()) <= 0:
        raise ModelTimeout()
    return left


def _read(response: http.client.HTTPResponse, sock: socket.socket, deadline: float) -> bytes:
    """The whole body, by the deadline. A socket's own timeout starts again with every piece that arrives."""
    pieces = []
    # The response closes itself, and maybe the socket, with its last piece.
    while not response.isclosed():
        sock.settimeout(_left(deadline))
        if not (piece := response.read1(65536)):
            break
        pieces.append(piece)
    return b"".join(pieces)


def _refusal(status: int, data: object) -> Exception:
    """What to tell the judge. OpenAI's own words are never passed on: they can quote part of a refused key."""
    error = data.get("error") if isinstance(data, dict) else None
    code = error.get("code") if isinstance(error, dict) else None
    if not isinstance(code, str) or not re.fullmatch(r"[a-z_]{1,60}", code):
        code = "no code"
    if code == "context_length_exceeded":
        return ModelOutOfRoom()
    if code in _BUDGET_CODES:
        message = OUT_OF_BUDGET
    elif status == 429 or code == "rate_limit_exceeded":
        message = BUSY
    elif status in (200, 408) or status >= 500:
        message = OUT_OF_REACH
    else:
        message = NOT_SET_UP
    unavailable = ModelUnavailable(message)
    # For the service's log, not for the judge.
    unavailable.add_note(f"OpenAI answered {status} ({code}).")
    return unavailable


def _input_items(message: dict) -> list[dict]:
    """One of the harness's messages in the Responses API's form."""
    if message["role"] == "tool":
        return [{"type": "function_call_output", "call_id": message["tool_call_id"], "output": message["content"]}]
    if sent_back := message.get("reasoning_content"):
        return json.loads(sent_back)  # Written by `_parse_reply`, with the message's text and calls.
    items = [{"role": message["role"], "content": message["content"]}] if message.get("content") else []
    for call in message.get("tool_calls", []):
        items.append({"type": "function_call", "call_id": call["id"], **call["function"]})
    return items


def _parse_reply(data: dict) -> ModelReply:
    output, text, calls = [], [], []
    for item in data["output"]:
        if item["type"] == "function_call":
            # A call cut off by the reply's length can't be run, and one sent back without a result is refused.
            if item.get("status", "completed") != "completed":
                continue
            call = ToolCall(item["call_id"], item["name"], item["arguments"])
            if not all(isinstance(value, str) and value for value in (call.id, call.name, call.arguments)):
                raise ValueError("Expected a function call.")
            calls.append(call)
        elif item["type"] == "message":
            text.extend(part["text"] for part in item["content"] if part["type"] == "output_text")
        output.append(item)
    # OpenAI doesn't keep the reply for the next turn (`store` is off), so its reasoning, which it sends encrypted, goes
    # back with the calls it led to, exactly as it came.
    return ModelReply("".join(text) or None, calls, json.dumps(output) if calls else None)
