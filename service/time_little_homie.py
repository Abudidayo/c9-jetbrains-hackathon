"""Time little homie on the invented sample game, on the local model or OpenAI's, so the output can be shared."""

import argparse
import json
import os
import platform
import subprocess
import sys
import traceback
from collections import Counter
from collections.abc import Callable
from contextlib import redirect_stdout, suppress
from datetime import datetime
from pathlib import Path
from statistics import median
from textwrap import shorten
from time import monotonic

from pydantic import TypeAdapter

from scouter.catalog import sample_catalog
from scouter.harness.answer import Answer, answer_question
from scouter.harness.local_model import LocalModel, LocalModelSettings
from scouter.harness.model import Model, ModelReply, ModelUnavailable, QuestionModel
from scouter.harness.note import write_note
from scouter.harness.openai_model import OpenAIModel
from scouter.harness.prompt import Asked
from scouter.harness.source import CatalogGameSource
from scouter.store import SnapshotView

HERE = Path(__file__).parent
SAVED = HERE  # Where `--extra` keeps a copy of what it prints.
GAME = "showmatch.1.ascent"
COACH = "blue"


def load_questions(name: str = "questions.json") -> list[dict]:
    return json.loads((HERE / "sample" / name).read_text(encoding="utf-8"))


def sample_question(case: dict) -> Asked:
    return Asked(question=case["question"], highlighted=case["highlighted"], view=case.get("view"))


def ask_sample(case: dict, model: Model, source: CatalogGameSource) -> Answer:
    return answer_question(sample_question(case), model, source, GAME, COACH)


class PrintedModel:
    """Prints each step as it comes: what the model was sent back, thought, wrote and called. A run that stops keeps
    them, and a poor answer can be explained without another run."""

    def __init__(self, model: Model):
        self.model = model
        self.replies = 0
        self.unreadable = 0
        self.messages: list[dict] = []
        self.seen = 0

    def print_results(self):
        for message in self.messages[self.seen :]:
            if message["role"] == "tool":
                print(f"  Result {shorten(message['content'], 600, placeholder=' ...')}")
        self.seen = len(self.messages)

    def check(self):
        """A question without one reply that can be read has failed, whatever the app then shows the coach."""
        if self.unreadable and not self.replies:
            raise RuntimeError("None of the model's replies could be read.")

    def reply(self, messages, tools, *, seconds):
        self.messages = messages
        self.print_results()
        try:
            reply = self.model.reply(messages, tools, seconds=seconds)
        except Exception as error:
            print(f"  No reply: {type(error).__name__}")
            raise
        if reply == ModelReply(None, []):
            # The server's error or an empty message. The app asks again.
            self.unreadable += 1
            print(f"  Unreadable reply: {' '.join((reply.problem or 'nothing in it').split())}")
            return reply
        self.replies += 1
        # OpenAI's reasoning is encrypted.
        thought = None if isinstance(self.model, OpenAIModel) else reply.reasoning
        for name, text in (("Thought", thought), ("Wrote", reply.text)):
            if text:
                print(f"  {name} {' '.join(text.split())}")
        for call in reply.calls:
            print(f"  Tool {call.name} {call.arguments}")
        if not reply.calls:
            print("  No tool call")
        return reply


def ask(asked: Asked, model: Model, source: CatalogGameSource, game_id: str, team_id: str) -> tuple[float, Answer]:
    """Ask one question, and print each step and all a coach sees of the answer."""
    view = asked.view.model_dump(mode="json", exclude={"region", "drawings"}) if asked.view else None
    print(f"  Asked {asked.question}")
    print(f"  Seen {json.dumps(view)}, highlighted {asked.highlighted}, look {asked.look}")
    printed = PrintedModel(model)
    before = monotonic()
    answer = answer_question(asked, printed, source, game_id, team_id)
    elapsed = monotonic() - before
    printed.print_results()  # Why the last draft was turned down.
    print(f"  {elapsed:.2f} s, {printed.replies} model replies, status {answer.status}")
    if answer.title:
        print(f"  Title {answer.title}")
    for item in answer.looked_at:
        rounds = item.problem or "could not be read" if item.round_count is None else f"{item.round_count} rounds"
        print(f"  Looked at {item.game.game_id}{' (weaker)' if item.weaker else ''}, {rounds}")
    if answer.message:
        print(f"  Message {answer.message}{f' Not recorded: {answer.item}.' if answer.item else ''}")
    for claim in answer.claims:
        print(f"  Fact {claim.text}")
        print(f"    Counted over {'. '.join([claim.counted_over, *claim.not_counted])}")
    if answer.left_out:
        print("  Part of the answer was left out")
    for note in answer.notes:
        print(f"  Note {note}")
    for option in answer.options:
        elsewhere = f" (played by {option.player_name} in {option.game_name})" if option.game_name else ""
        print(f"  Option {option.agent} / {option.ability} / {option.text}{elsewhere}")
    for left in answer.not_looked_at:
        print(f"  Not looked at: {left.text}")
    if answer.ask_instead:
        print(f"  Ask instead: {answer.ask_instead}")
    printed.check()
    return elapsed, answer


def time_question(case: dict, model: Model, source: CatalogGameSource) -> tuple[float, bool]:
    elapsed, answer = ask(sample_question(case), model, source, GAME, COACH)
    facts = [claim.text for claim in answer.claims]
    expected = case["expected_answer"]
    matched = answer.status == expected["status"] and set(expected["facts"]).issubset(facts)
    print(f"  Matches expected answer: {'yes' if matched else 'no'}")
    if not matched:
        print(f"  Expected {expected['status']}, {expected['facts']}")
        print(f"  Got {answer.status}, {facts}")
    return elapsed, matched


def ask_extra(case: dict, model: Model) -> tuple[float, str]:
    from extra_games import game

    print(f"  Game {case['game']}")
    source, game_id, team_id = game(case["game"])
    if "asked" in case:
        elapsed, answer = ask(Asked.model_validate(case["asked"]), model, source, game_id, team_id)
        return elapsed, answer.status
    print(f"  Note on {json.dumps(case['note'])}")
    view = TypeAdapter(SnapshotView).validate_python(case["note"])
    printed = PrintedModel(model)
    before = monotonic()
    note = write_note(view, printed, source, game_id, team_id)
    elapsed = monotonic() - before
    print(f"  {elapsed:.2f} s, {printed.replies} model replies")
    print(f"  Written {note.model_dump_json()}")
    printed.check()
    return elapsed, "note" if note.text else "no note"


def ask_each[T](
    cases: list[dict], model: QuestionModel, ask_one: Callable[[dict], tuple[float, T]]
) -> list[tuple[float, T] | None]:
    """Ask every question. One that fails says why and gives None, and the next one is still asked, unless the model
    has failed three times in a row."""
    runs, gone = [], 0
    for number, case in enumerate(cases, 1):
        print(f"\n[{number}/{len(cases)}] {case['id']}")
        try:
            # Each question holds the model on its own, so a server that stopped starts again for the next one.
            with model.in_use():
                runs.append(ask_one(case))
            gone = 0
        except Exception as error:
            print("  Failed")
            traceback.print_exc(file=sys.stdout)
            runs.append(None)
            gone = gone + 1 if isinstance(error, ModelUnavailable) else 0
            if gone == 3:
                print("\nStopped: the model failed three times in a row.")
                break
    return runs


def summary(counts: list[str], runs: list, cases: list[dict]) -> str:
    """Such as "15/24 matched, 1 failed, 3 not asked. Median 3.45 s, longest 13.06 s."."""
    missed = {"failed": runs.count(None), "not asked": len(cases) - len(runs)}
    counts = [*counts, *(f"{count} {what}" for what, count in missed.items() if count)]
    seconds = [run[0] for run in runs if run]
    times = f"Median {median(seconds):.2f} s, longest {max(seconds):.2f} s." if seconds else "None was answered."
    return f"{', '.join(counts)}. {times}"


def describe_machine(settings: LocalModelSettings):
    chip = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    memory = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True)) / 1024**3
    print(f"Invented sample only. {chip}, {memory:g} GB memory, macOS {platform.mac_ver()[0]}")
    code = subprocess.run(["git", "-C", str(HERE), "log", "-1", "--format=%h of %cs"], capture_output=True, text=True)
    print(f"Code {code.stdout.strip() or 'unknown'}")
    try:
        version = subprocess.run([*settings.command, "--version"], capture_output=True, text=True, timeout=30)
        print(f"llama-server {version.stdout.strip() or version.stderr.strip()}")
    except OSError, subprocess.TimeoutExpired:
        print("llama-server not found")
    if settings.model_file.is_file():
        print(f"Model {settings.model_file.name}, {settings.model_file.stat().st_size:,} bytes", flush=True)


def run(args: argparse.Namespace):
    questions = load_questions()
    example = next(case for case in questions if case["id"] == "example-1")
    source = CatalogGameSource(sample_catalog())
    model = OpenAIModel(args.openai) if args.openai else LocalModel()
    try:
        if isinstance(model, OpenAIModel):
            print(f"Invented sample only. OpenAI {model.name}, reasoning {model.reasoning}")
        else:
            describe_machine(model.settings)
        before = monotonic()
        with model.in_use():
            print(f"Model started in {monotonic() - before:.2f} s")
            twice = ask_each([example, example], model, lambda case: time_question(case, model, source))
        first, second = (f"{run[0]:.2f} s" if run else "failed" for run in twice)
        matches = " and ".join("yes" if run and run[1] else "no" for run in twice)
        print(f"\nExample 1: first {first}, second {second}, matches expected: {matches}.")
        if args.all or args.extra:
            runs = ask_each(questions, model, lambda case: time_question(case, model, source))
            matched = f"{sum(run[1] for run in runs if run)}/{len(questions)} matched"
            print(f"\n{summary([matched], runs, questions)}")
        if args.extra:
            extra = load_questions("extra_questions.json")
            runs = ask_each(extra, model, lambda case: ask_extra(case, model))
            counts = [f"{count} {status}" for status, count in Counter(run[1] for run in runs if run).most_common()]
            print(f"\nExtra: {summary(counts, runs, extra)}")
        if not any(twice):
            sys.exit(1)
    except ModelUnavailable as error:
        # With the server's own last lines, which help whoever sets it up.
        print("\n".join(["", str(error), *getattr(error, "__notes__", [])]))
        sys.exit(1)
    finally:
        if isinstance(model, LocalModel):
            model.stop()


class Both:
    """Prints to a file and to the terminal. The file goes on when the terminal stops reading, as with `| head`."""

    def __init__(self, file, terminal):
        self.file, self.terminal = file, terminal

    def write(self, text: str):
        self.file.write(text)
        with suppress(OSError):
            self.terminal.write(text)

    def flush(self):
        self.file.flush()
        with suppress(OSError):
            self.terminal.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all", action="store_true", help="Also run every invented question once.")
    parser.add_argument("--extra", action="store_true", help="After those, ask 219 more on the local model only.")
    parser.add_argument("--openai", metavar="MODEL", help="Use this OpenAI model instead, with OPENAI_API_KEY.")
    args = parser.parse_args()
    if args.extra and args.openai:
        parser.error("--extra is for the local model only")
    # Each answer is printed as it comes, so a run that stops halfway keeps the ones before.
    sys.stdout.reconfigure(line_buffering=True)
    if not args.extra:
        return run(args)
    # The invented games of the extra questions are built by the tests. The Mac stays awake until this ends.
    sys.path.insert(0, str(HERE / "tests"))
    if platform.system() == "Darwin":
        subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
    # Longer than many terminals keep, so it goes to a file as well.
    saved = SAVED / f"little-homie-{datetime.now():%Y-%m-%d-%H%M%S}.txt"
    with saved.open("w", encoding="utf-8", buffering=1) as file, redirect_stdout(Both(file, sys.stdout)):
        try:
            run(args)
        except Exception:
            traceback.print_exc(file=sys.stdout)
            sys.exit(1)
        finally:
            print(f"\nAll of this is also in {saved}")


if __name__ == "__main__":
    main()
