"""Exercise the OpenAI adapter with an invented server on this machine. The real API is never called."""

import http.client
import json
import sys
import traceback
from time import monotonic

import pytest
from fake_openai_server import fake_openai

import time_little_homie
from scouter.catalog import sample_catalog
from scouter.harness.model import ModelOutOfRoom, ModelReply, ModelTimeout, ModelUnavailable
from scouter.harness.openai_model import BUSY, NOT_SET_UP, OUT_OF_BUDGET, OUT_OF_REACH, OpenAIModel
from scouter.harness.source import CatalogGameSource

KEY = "invented-openai-key"
TOOLS = [
    {
        "type": "function",
        "function": {"name": "write_answer", "description": "Answer.", "parameters": {"type": "object"}},
    }
]
REASONING = {"type": "reasoning", "id": "rs_1", "summary": [], "encrypted_content": "invented"}


@pytest.fixture
def openai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", f" {KEY}\n")
    with fake_openai() as fake:
        yield fake


def function(name, arguments, call_id="call_1", **fields):
    return {"type": "function_call", "call_id": call_id, "name": name, "arguments": json.dumps(arguments), **fields}


def response(*output, status="completed"):
    return {"body": {"status": status, "output": list(output)}}


def refused(status, code=None, message="Invented refusal."):
    return {"status": status, "body": {"error": {"code": code, "message": message}}}


def ask(fake, reply, *, seconds=2.0, **settings):
    fake.replies = [reply]
    return OpenAIModel(connect=fake.connect, **settings).reply(
        [{"role": "user", "content": "Hi"}], TOOLS, seconds=seconds
    )


def test_request_and_reply(openai):
    text = {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "a reply"}]}
    output = [REASONING, function("count_kills", {"kind": "kills"}), text, function("map_areas", {}, "call_2")]
    openai.replies = [response(*output), response()]
    model = OpenAIModel(connect=openai.connect)
    messages = [{"role": "system", "content": "Rules"}, {"role": "user", "content": "Question"}]
    with model.in_use():
        reply = model.reply(messages, TOOLS, seconds=2)
        assert (reply.text, [(call.id, call.name, call.arguments) for call in reply.calls]) == (
            "a reply",
            [("call_1", "count_kills", '{"kind": "kills"}'), ("call_2", "map_areas", "{}")],
        )
        # The next turn, as the harness writes it.
        calls = [
            {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": call.arguments}}
            for call in reply.calls
        ]
        assistant = {"role": "assistant", "content": reply.text, "tool_calls": calls}
        results = [{"role": "tool", "tool_call_id": call.id, "content": "counted"} for call in reply.calls]
        model.reply([*messages, assistant | {"reasoning_content": reply.reasoning}, *results], TOOLS, seconds=2)

    first, second = openai.requests
    assert first["path"] == "/v1/responses"
    assert first["headers"]["Authorization"] == f"Bearer {KEY}"
    assert first["body"] == {
        "model": "gpt-6-luna",
        "input": messages,
        "tools": [{"type": "function", **TOOLS[0]["function"], "strict": False}],
        "tool_choice": "required",
        "reasoning": {"effort": "low"},
        "max_output_tokens": 2000,
        "store": False,
    }
    # The model's own items go back as they came, each call with its result.
    assert second["body"]["input"] == [
        *messages,
        *output,
        {"type": "function_call_output", "call_id": "call_1", "output": "counted"},
        {"type": "function_call_output", "call_id": "call_2", "output": "counted"},
    ]
    assert all("reasoning_content" not in json.dumps(request["body"]) for request in openai.requests)
    assert all(KEY not in json.dumps(request["body"]) for request in openai.requests)


def test_messages_without_the_models_own_items(openai):
    calls = [{"id": "call_1", "type": "function", "function": {"name": "map_areas", "arguments": "{}"}}]
    openai.replies = [response()]
    OpenAIModel(connect=openai.connect).reply(
        [{"role": "assistant", "content": None}, {"role": "assistant", "content": "text", "tool_calls": calls}],
        TOOLS,
        seconds=2,
    )
    assert openai.requests[0]["body"]["input"] == [
        {"role": "assistant", "content": "text"},
        {"type": "function_call", "call_id": "call_1", "name": "map_areas", "arguments": "{}"},
    ]


def test_settings(openai, monkeypatch):
    monkeypatch.setenv("SCOUTER_OPENAI_MODEL", "invented-model")
    monkeypatch.setenv("SCOUTER_OPENAI_REASONING", "medium")
    ask(openai, response())
    ask(openai, response(), name="chosen-model")
    first, second = (request["body"] for request in openai.requests)
    assert (first["model"], first["reasoning"]) == ("invented-model", {"effort": "medium"})
    assert second["model"] == "chosen-model"


def test_a_reply_cut_off_by_its_length_keeps_only_whole_calls(openai):
    cut = function("write_answer", {}, "call_2", status="incomplete")
    assert ask(openai, response(REASONING, cut, status="incomplete")) == ModelReply(None, [])
    whole = function("map_areas", {}, status="completed")
    reply = ask(openai, response(REASONING, whole, cut, status="incomplete"))
    assert [call.name for call in reply.calls] == ["map_areas"]
    assert json.loads(reply.reasoning) == [REASONING, whole]


@pytest.mark.parametrize(
    "reply", [{"raw": b"unreadable"}, {"body": []}, {"body": {}}, response({"type": "function_call"})]
)
def test_a_reply_that_cannot_be_read_is_empty(openai, reply):
    assert ask(openai, reply) == ModelReply(None, [])


@pytest.mark.parametrize(
    ("reply", "message"),
    [
        (refused(401, "invalid_api_key"), NOT_SET_UP),
        (refused(403), NOT_SET_UP),
        (refused(404, "model_not_found"), NOT_SET_UP),
        (refused(400, "unsupported_parameter"), NOT_SET_UP),
        (refused(429, "rate_limit_exceeded"), BUSY),
        (refused(429, "project_spend_limit_exceeded"), OUT_OF_BUDGET),
        (refused(429, "credit_balance_exhausted"), OUT_OF_BUDGET),
        (refused(500), OUT_OF_REACH),
        ({"status": 503, "raw": b"<html>"}, OUT_OF_REACH),
        ({"body": {"status": "failed", "error": {"code": "server_error"}}}, OUT_OF_REACH),
        ({"body": {"status": "failed", "error": {"code": "rate_limit_exceeded"}}}, BUSY),
    ],
)
def test_refusals_are_told_plainly_without_the_key(openai, reply, message):
    if isinstance(error := reply.get("body", {}).get("error"), dict):
        error["message"] = f"Incorrect API key provided: {KEY}"
    with pytest.raises(ModelUnavailable) as raised:
        ask(openai, reply)
    assert str(raised.value) == message
    assert raised.value.__notes__[0].startswith("OpenAI answered ")
    assert KEY not in "".join(traceback.format_exception(raised.value))


def test_a_code_that_is_not_a_plain_word_is_not_logged(openai):
    with pytest.raises(ModelUnavailable) as raised:
        ask(openai, refused(401, KEY))
    assert raised.value.__notes__ == ["OpenAI answered 401 (no code)."]


@pytest.mark.parametrize("sent", [{}, {"close": True}, {"chunked": True, "piece": 7}, {"chunked": True, "close": True}])
def test_reads_a_reply_however_it_is_sent(openai, sent):
    reply = ask(openai, response(function("map_areas", {})) | sent)
    assert [call.name for call in reply.calls] == ["map_areas"]


def test_out_of_room(openai):
    with pytest.raises(ModelOutOfRoom):
        ask(openai, refused(400, "context_length_exceeded"))


@pytest.mark.parametrize("reply", [{"delay": 1}, {"raw": b" " * 40, "piece": 1, "pause": 0.05}])
def test_timeout_covers_the_whole_reply(openai, reply):
    began = monotonic()
    with pytest.raises(ModelTimeout):
        ask(openai, reply, seconds=0.3)
    assert monotonic() - began < 0.9
    with pytest.raises(ModelTimeout):
        ask(openai, reply, seconds=0)


@pytest.mark.parametrize("key", ["", "two words", "bad\nkey", "clé"])
def test_no_usable_key_asks_nobody(openai, monkeypatch, key):
    monkeypatch.setenv("OPENAI_API_KEY", key)
    with pytest.raises(ModelUnavailable) as raised:
        ask(openai, response())
    assert str(raised.value) == NOT_SET_UP
    assert openai.requests == []
    assert not key or key not in "".join(traceback.format_exception(raised.value))


def test_no_connection(openai):
    def closed_port(seconds):
        return http.client.HTTPConnection("127.0.0.1", 1, timeout=seconds)

    with pytest.raises(ModelUnavailable) as raised:
        OpenAIModel(connect=closed_port).reply([], TOOLS, seconds=1)
    assert str(raised.value) == OUT_OF_REACH


def test_it_connects_only_to_openai_over_https():
    connection = OpenAIModel()._connect(3.0)
    assert isinstance(connection, http.client.HTTPSConnection)
    assert (connection.host, connection.port, connection.timeout) == ("api.openai.com", 443, 3.0)


def test_answer_question_through_openai(openai):
    case = next(case for case in time_little_homie.load_questions() if case["id"] == "kills-by-place")
    (count,) = case["expected_calls"]
    openai.replies = [
        response(REASONING, function(count["tool"], count["arguments"])),
        response(function("write_answer", case["drafts"][0], "call_2")),
    ]
    model = OpenAIModel(connect=openai.connect)
    answer = time_little_homie.ask_sample(case, model, CatalogGameSource(sample_catalog()))
    assert answer.status == case["expected_answer"]["status"]
    assert [fact.text for fact in answer.claims] == case["expected_answer"]["facts"]
    assert openai.requests[1]["body"]["input"][-3] == REASONING


def test_timing_script_uses_the_chosen_openai_model_and_not_the_local_one(openai, monkeypatch, capsys):
    monkeypatch.setattr(
        time_little_homie,
        "OpenAIModel",
        type(
            "Fake",
            (OpenAIModel,),
            {"__init__": lambda self, name: OpenAIModel.__init__(self, name, connect=openai.connect)},
        ),
    )
    monkeypatch.setattr(sys, "argv", ["time_little_homie.py", "--openai", "invented-model"])
    openai.replies = [response(REASONING, function("map_areas", {})), refused(401), refused(401)]
    with pytest.raises(SystemExit) as stopped:
        time_little_homie.main()
    printed = capsys.readouterr().out
    assert "OpenAI invented-model, reasoning low" in printed and "Tool map_areas {}" in printed
    assert "encrypted_content" not in printed
    assert "Example 1: first failed, second failed" in printed and NOT_SET_UP in printed
    assert stopped.value.code == 1
    assert openai.requests[0]["body"]["model"] == "invented-model"
