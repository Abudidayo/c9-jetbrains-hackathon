"""Run little homie's model on the coach's own machine."""

import atexit
import http.client
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock, Timer, current_thread
from time import monotonic, sleep
from uuid import uuid4

from .model import ModelOutOfRoom, ModelReply, ModelTimeout, ModelUnavailable, ToolCall

_HOST = "127.0.0.1"
_GUARD = Path(__file__).with_name("model_guard.py")
_MODEL_STOPPED = "Little homie's model is not running."
_SETUP = "See the setup steps in service/README.md."


def _app_folder() -> Path:
    return Path.home() / "Library/Application Support/Team Scouter"


def _server_command() -> str:
    command = os.getenv("SCOUTER_LLAMA_SERVER") or shutil.which("llama-server")
    if command:
        return command
    for folder in ("/opt/homebrew/bin", "/usr/local/bin"):
        if path := shutil.which(f"{folder}/llama-server"):
            return path
    return "llama-server"


def _model_file() -> Path:
    if path := os.getenv("SCOUTER_MODEL_FILE"):
        return Path(path).expanduser()
    return _app_folder() / "models/gpt-oss-20b-MXFP4.gguf"


@dataclass(frozen=True)
class LocalModelSettings:
    server_command: str | Sequence[str] = field(default_factory=_server_command)
    model_file: Path = field(default_factory=_model_file)
    log_file: Path = field(default_factory=lambda: _app_folder() / "logs/model-server.log")
    context: int = 16384
    reasoning: str = "low"
    idle_seconds: float = 300
    start_seconds: float = 180

    @property
    def command(self) -> tuple[str, ...]:
        if isinstance(self.server_command, str):
            return (self.server_command,)
        return tuple(self.server_command)


class LocalModel:
    def __init__(self, settings: LocalModelSettings | None = None):
        self.settings = settings if settings is not None else LocalModelSettings()
        self._lock = Lock()
        self._guard: subprocess.Popen | None = None
        self._port: int | None = None
        self._key: str | None = None
        self._holders = 0
        self._idle: Timer | None = None
        atexit.register(self.stop)

    @contextmanager
    def in_use(self) -> Iterator[None]:
        """Hold the server open for a question, including the time spent running tools."""
        with self._lock:
            self._cancel_idle()
            if self._guard is None or not _running(self._guard):
                self._stop()
                try:
                    self._start()
                except BaseException:
                    self._stop()
                    raise
            self._holders += 1
        try:
            yield
        finally:
            with self._lock:
                self._holders -= 1
                if not self._holders and self._guard is not None:
                    self._idle = Timer(self.settings.idle_seconds, self._stop_if_idle)
                    self._idle.daemon = True
                    self._idle.start()

    def _cancel_idle(self):
        if self._idle is not None:
            self._idle.cancel()
            self._idle = None

    def _stop_if_idle(self):
        with self._lock:
            if self._idle is current_thread() and not self._holders:
                self._stop()

    def stop(self):
        with self._lock:
            self._stop()

    def _stop(self):
        self._cancel_idle()
        guard = self._guard
        self._guard = None
        self._key = None
        if guard is None:
            return
        assert guard.stdin is not None
        guard.stdin.close()
        if _running(guard):
            # Not Popen.terminate: it collects a guard that has just finished, and with it the group's ID.
            os.kill(guard.pid, signal.SIGTERM)
            deadline = monotonic() + 10
            while _running(guard) and monotonic() < deadline:
                sleep(0.02)
        # The guard and its server share a process group. This also stops a server whose guard was killed on its own.
        # The guard is collected only afterwards, so the group's ID can't have passed to another program.
        try:
            os.killpg(guard.pid, signal.SIGKILL)
        except ProcessLookupError, PermissionError:
            # Nothing is left in the group but the finished guard, which macOS refuses to signal.
            pass
        guard.wait()

    def _failed(self, guard: subprocess.Popen, key: str | None) -> ModelUnavailable:
        """Stop a server that failed during a reply, so the next question starts a new one at once, and say so."""
        error = self._with_last_lines(_MODEL_STOPPED, key)  # Before the next start empties the log.
        with self._lock:
            if self._guard is guard:
                self._stop()
        return error

    def _start(self):
        settings = self.settings
        command = settings.command
        binary = shutil.which(command[0]) if command else None
        if binary is None:
            raise ModelUnavailable(f"Little homie's model isn't installed on this computer. {_SETUP}")
        if not settings.model_file.is_file():
            raise ModelUnavailable(f"Little homie's model file is missing. Put it at {settings.model_file}. {_SETUP}")

        with socket.socket() as reservation:
            reservation.bind((_HOST, 0))
            port = reservation.getsockname()[1]
            # Keep the previous port reserved if the OS offered it again.
            if port == self._port:
                with socket.socket() as other:
                    other.bind((_HOST, 0))
                    port = other.getsockname()[1]
        self._port = port
        self._key = secrets.token_urlsafe(32)
        args = [
            binary,
            *command[1:],
            "-m",
            str(settings.model_file),
            "--host",
            _HOST,
            "--port",
            str(port),
            "-c",
            str(settings.context),
            "--jinja",
            "--offline",
            "--no-ui",
            "-np",
            "1",
            "-ngl",
            "99",
            "--reasoning-effort",
            settings.reasoning,
            "--no-slots",
        ]
        try:
            settings.log_file.parent.mkdir(parents=True, exist_ok=True)
            with settings.log_file.open("wb") as log:
                # The guard runs by its path, in isolated mode, so it starts from any working folder.
                self._guard = subprocess.Popen(
                    [sys.executable, "-I", str(_GUARD), *args],
                    stdin=subprocess.PIPE,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    env=self._server_env(self._key),
                    start_new_session=True,
                )
        except OSError:
            raise ModelUnavailable(f"Little homie's model could not start. {_SETUP}") from None

        deadline = monotonic() + settings.start_seconds
        while (remaining := deadline - monotonic()) > 0:
            self._check_starting()
            connection = http.client.HTTPConnection(_HOST, port, timeout=min(remaining, 0.25))
            try:
                connection.request("GET", "/health")
                with connection.getresponse() as response:
                    if response.status == 200:
                        self._check_starting()
                        return
            except OSError, http.client.HTTPException:
                pass
            finally:
                connection.close()
            sleep(min(0.1, max(0.0, deadline - monotonic())))
        self._check_starting()
        raise ModelUnavailable("Little homie's model did not start in time.")

    @staticmethod
    def _server_env(key: str) -> dict[str, str]:
        """The service's environment without the coach's own llama.cpp settings, such as LLAMA_ARG_LOG_VERBOSITY, which
        could log prompts or open other endpoints."""
        env = {name: value for name, value in os.environ.items() if not name.startswith("LLAMA_")}
        return {**env, "LLAMA_API_KEY": key}

    def _check_starting(self):
        assert self._guard is not None
        if not _running(self._guard):
            raise self._with_last_lines("Little homie's model stopped while starting.", self._key)

    def _with_last_lines(self, message: str, key: str | None) -> ModelUnavailable:
        tail = ""
        try:
            with self.settings.log_file.open("rb") as log:
                log.seek(max(0, log.seek(0, os.SEEK_END) - 4096))
                tail = log.read().decode(errors="replace")
        except OSError:
            pass
        if key:
            tail = tail.replace(key, "[hidden]")
        error = ModelUnavailable(message)
        # The server's own last lines are for the service's log, not for the coach. A crash can end in a long list of
        # where it was.
        if lines := "\n".join(tail.strip().splitlines()[-40:]):
            error.add_note(lines)
        return error

    def reply(self, messages: list[dict], tools: list[dict], *, seconds: float) -> ModelReply:
        if seconds <= 0:
            raise ModelTimeout()
        deadline = monotonic() + seconds
        # Another question may hold the lock while the server starts. This one waits no longer than its own time.
        if not self._lock.acquire(timeout=seconds):
            raise ModelTimeout()
        try:
            guard, port, key = self._guard, self._port, self._key
            if guard is None:
                raise ModelUnavailable(_MODEL_STOPPED)
            if not _running(guard):
                error = self._with_last_lines(_MODEL_STOPPED, key)
                self._stop()
                raise error
        finally:
            self._lock.release()
        if (remaining := deadline - monotonic()) <= 0:
            raise ModelTimeout()
        # On a timeout the connection closes, and llama-server cancels the request.
        connection = http.client.HTTPConnection(_HOST, port, timeout=remaining)
        body = json.dumps(
            {
                "messages": messages,
                "tools": tools,
                "tool_choice": "required",
                "temperature": 0,
                "max_tokens": 600,
                "stream": False,
            }
        )
        try:
            connection.request(
                "POST",
                "/v1/chat/completions",
                body,
                {"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
            )
            with connection.getresponse() as response:
                status = response.status
                payload = response.read()
        except TimeoutError:
            if not _running(guard):
                raise self._failed(guard, key) from None
            raise ModelTimeout() from None
        except OSError, http.client.RemoteDisconnected:
            raise self._failed(guard, key) from None
        except http.client.HTTPException as error:
            if not _running(guard):
                raise self._failed(guard, key) from None
            return ModelReply(None, [], problem=type(error).__name__)
        finally:
            connection.close()

        try:
            if status == 400:
                if json.loads(payload)["error"]["type"] == "exceed_context_size_error":
                    raise ModelOutOfRoom()
            if status == 200:
                return _parse_reply(json.loads(payload))
        except ValueError, TypeError, KeyError, IndexError, AttributeError:
            pass
        return ModelReply(None, [], problem=f"HTTP {status}, {payload[:1000].decode(errors='replace')}")


def _running(guard: subprocess.Popen) -> bool:
    """Whether the guard still runs. A guard that has finished is left uncollected until `_stop` has stopped its
    process group: its ID names the group, and once collected it could pass to another program."""
    if guard.returncode is not None:
        return False
    try:
        return os.waitid(os.P_PID, guard.pid, os.WEXITED | os.WNOHANG | os.WNOWAIT) is None
    except ChildProcessError:
        return False


def _parse_reply(payload: dict) -> ModelReply:
    message = payload["choices"][0]["message"]
    if message["role"] != "assistant" or "content" not in message:
        raise ValueError("Expected an assistant message.")
    text, reasoning = message["content"], message.get("reasoning_content")
    if any(value is not None and not isinstance(value, str) for value in (text, reasoning)):
        raise ValueError("Expected message text.")
    calls = []
    items = message.get("tool_calls", [])
    if not isinstance(items, list):
        raise ValueError("Expected a list of tool calls.")
    for item in items:
        function = item["function"]
        name, arguments = function["name"], function["arguments"]
        call_id = item.get("id")
        if (
            item["type"] != "function"
            or not isinstance(name, str)
            or not name
            or (call_id is not None and not isinstance(call_id, str))
        ):
            raise ValueError("Expected a function call.")
        calls.append(
            ToolCall(call_id or uuid4().hex, name, arguments if isinstance(arguments, str) else json.dumps(arguments))
        )
    return ModelReply(text or None, calls, reasoning or None)
