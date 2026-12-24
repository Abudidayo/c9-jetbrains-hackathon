"""The chat interface shared by the scripted tests and the local model."""

from collections.abc import Callable
from contextlib import AbstractContextManager, ExitStack
from dataclasses import dataclass, field
from time import monotonic
from typing import Protocol, Self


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
    # What the server sent when it can't be read, for whoever runs the model. The coach never sees it.
    problem: str | None = field(default=None, compare=False)


class Model(Protocol):
    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        """Reply within `seconds`, or stop and raise `ModelTimeout`: nothing else holds a reply to the time limit."""
        ...


class QuestionModel(Model, Protocol):
    def in_use(self) -> AbstractContextManager[None]:
        """Get the model ready and keep it available for the whole question."""
        ...


class HeldModel:
    """A question model held for one question from its first reply on, so an answer that plain code gives on its own
    never waits for the model to load, or fails because it can't. Pass `clock` to the question too: it stops while the
    model gets ready, so loading takes none of the question's time."""

    def __init__(self, model: QuestionModel, clock: Callable[[], float] = monotonic):
        self._model = model
        self._time = clock
        self._held = ExitStack()
        self._ready = False
        self._waited = 0.0

    def clock(self) -> float:
        return self._time() - self._waited

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        if not self._ready:
            started = self._time()
            try:
                self._held.enter_context(self._model.in_use())
            finally:
                self._waited += self._time() - started
            self._ready = True
        return self._model.reply(messages, tools, seconds=seconds)

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self._held.close()


class ModelTimeout(Exception):
    """The time ran out before the reply was ready. The coach gets what was found so far."""


class ModelOutOfRoom(ModelTimeout):
    """The question no longer fits in the model. The coach gets what was found so far."""


class ModelUnavailable(Exception):
    """The model isn't running or stopped. It goes through to whoever asked, who tells the coach."""
