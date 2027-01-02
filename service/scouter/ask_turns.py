"""Whose turn it is to ask little homie."""

import logging
import os
from collections import OrderedDict
from collections.abc import Hashable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from threading import Lock
from typing import Self

from fastapi import HTTPException

from .auth import email_key
from .harness.answer import Answer

STILL_ANSWERING = "Little homie is still answering the last question."
STILL_BUSY = "Little homie is still busy with the last thing you asked."
# Someone else on the same machine is asking. It says nothing of who, or what.
BUSY_ELSEWHERE = "Little homie is busy right now. Try again in a moment."
NOT_A_JUDGE = "This login can't ask little homie. Sign in with the login you were given for judging."
KEPT_ANSWERS = 200
DAILY_LIMIT = 200  # All the judges share one login (DECISIONS D-060).
logger = logging.getLogger("uvicorn.error")


class AskTurns:
    """The coach's own service: one model on their machine, so one question or snapshot note at a time. Someone invited
    to a game there shares that one turn, but is never told what the other person asked, or that it was them."""

    one_at_a_time = True

    def __init__(self):
        self._lock = Lock()
        self._asking: set[str] = set()

    def _login(self, email: str) -> str:
        return email_key(email) or email.strip()

    @contextmanager
    def turn(self, email: str, busy: str = STILL_ANSWERING) -> Iterator[None]:
        """Little homie does one thing at a time for each login: `busy` says why the next thing has to wait."""
        login = self._login(email)
        with self._lock:
            if login in self._asking:
                raise HTTPException(409, busy)
            if self.one_at_a_time and self._asking:
                raise HTTPException(409, BUSY_ELSEWHERE)
            self._asking.add(login)
        try:
            yield
        finally:
            with self._lock:
                self._asking.discard(login)

    def count(self, email: str) -> None:
        """Count a question about to be asked. The coach's own model has no limit."""


class JudgeTurns(AskTurns):
    """The hosted sample site (DECISIONS D-060): only the judges' logins, each with one question at a time and a daily
    limit. The counts are in memory, so they start again when the service does."""

    one_at_a_time = False

    def __init__(self, emails: frozenset[str], daily_limit: int = DAILY_LIMIT):
        super().__init__()
        self.emails = emails
        self.daily_limit = daily_limit
        self._asked: dict[str, tuple[datetime, int]] = {}

    @classmethod
    def from_environment(cls) -> Self | None:
        """None when the site isn't set up for questions, and then it has no ask route."""
        emails = ask_emails()
        if not emails or not os.environ.get("OPENAI_API_KEY", "").strip():
            return None
        return cls(emails, _daily_limit(os.environ.get("SCOUTER_ASK_DAILY_LIMIT", "")))

    def _login(self, email: str) -> str:
        login = email_key(email)
        if login is None or login not in {email_key(judge) for judge in self.emails}:
            raise HTTPException(403, NOT_A_JUDGE)
        return login

    def count(self, email: str) -> None:
        login = self._login(email)
        today = _now().replace(hour=0, minute=0, second=0, microsecond=0)
        with self._lock:
            day, asked = self._asked.get(login, (today, 0))
            if day != today:
                asked = 0
            if asked >= self.daily_limit:
                again = today + timedelta(days=1)
                questions = "1 question" if self.daily_limit == 1 else f"{self.daily_limit} questions"
                raise HTTPException(
                    429,
                    f"You have reached today's limit of {questions}. "
                    f"You can ask again from midnight UTC, the start of {again.day} {again:%B}.",
                )
            self._asked[login] = today, asked + 1


def ask_emails() -> frozenset[str]:
    """The judges' emails from `SCOUTER_ASK_EMAILS`, in the form they are compared in."""
    found = (email_key(email) for email in os.environ.get("SCOUTER_ASK_EMAILS", "").split(","))
    return frozenset(email for email in found if email)


def _daily_limit(setting: str) -> int:
    """The setting, or the default if it isn't a whole number from 0: a typo must not stop the whole hosted site."""
    if not setting.strip():
        return DAILY_LIMIT
    try:
        if (limit := int(setting)) >= 0:
            return limit
    except ValueError:
        pass
    logger.error("SCOUTER_ASK_DAILY_LIMIT isn't a whole number of 0 or more, so each login gets %d a day.", DAILY_LIMIT)
    return DAILY_LIMIT


def _now() -> datetime:
    return datetime.now(UTC)


class KeptAnswers:
    """The hosted sample site's answers, so a question asked again there, such as a suggested one, doesn't wait for the
    model again or count towards the day's limit. Its games never change while it runs. Only whole answers are kept: one
    that failed or had a part left out may do better next time. They go when the service stops."""

    def __init__(self):
        self._lock = Lock()
        self._answers: OrderedDict[Hashable, Answer] = OrderedDict()

    def find(self, question: Hashable) -> Answer | None:
        with self._lock:
            if (answer := self._answers.get(question)) is not None:
                self._answers.move_to_end(question)
            return answer

    def keep(self, question: Hashable, answer: Answer) -> None:
        if answer.status != "answered" or answer.left_out:
            return
        with self._lock:
            self._answers[question] = answer
            self._answers.move_to_end(question)
            while len(self._answers) > KEPT_ANSWERS:
                self._answers.popitem(last=False)
