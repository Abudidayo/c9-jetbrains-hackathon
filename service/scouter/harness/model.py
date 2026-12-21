"""The chat interface shared by the scripted tests and the local model."""

from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass(frozen=True)
class ModelReply:
    text: str | None
    calls: list[ToolCall]
    # The model's own thinking. It goes back to the model with its calls, or it starts each step from nothing. The
    # coach never sees it.
    reasoning: str | None = None


class Model(Protocol):
    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        """Reply within `seconds`, or stop and raise `ModelTimeout`: nothing else holds a reply to the time limit."""
        ...


class QuestionModel(Model, Protocol):
    def in_use(self) -> AbstractContextManager[None]:
        """Get the model ready and keep it available for the whole question."""
        ...


class ModelTimeout(Exception):
    """The time ran out before the reply was ready. The coach gets what was found so far."""


class ModelOutOfRoom(ModelTimeout):
    """The question no longer fits in the model. The coach gets what was found so far."""


class ModelUnavailable(Exception):
    """The model isn't running or stopped. It goes through to whoever asked, who tells the coach."""
