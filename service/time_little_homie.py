"""Time little homie on the invented sample game, on the local model or OpenAI's, so the output can be shared."""

import argparse
import json
import os
import platform
import subprocess
import sys
from collections import Counter
from pathlib import Path
from statistics import median
from time import monotonic

from pydantic import TypeAdapter

from scouter.catalog import sample_catalog
from scouter.harness.answer import Answer, answer_question
from scouter.harness.local_model import LocalModel, LocalModelSettings
from scouter.harness.model import Model, ModelUnavailable, QuestionModel
from scouter.harness.note import write_note
from scouter.harness.openai_model import OpenAIModel
from scouter.harness.prompt import Asked
from scouter.harness.source import CatalogGameSource
from scouter.store import SnapshotView

HERE = Path(__file__).parent
GAME = "showmatch.1.ascent"
COACH = "blue"


def load_questions(name: str = "questions.json") -> list[dict]:
    return json.loads((HERE / "sample" / name).read_text(encoding="utf-8"))


def ask_sample(case: dict, model: Model, source: CatalogGameSource) -> Answer:
    asked = Asked(question=case["question"], highlighted=case["highlighted"], view=case.get("view"))
    return answer_question(asked, model, source, GAME, COACH)


class RecordedModel:
    def __init__(self, model: Model):
        self.model = model
        self.replies = 0
        # What the model thought and called, in order.
        self.steps: list[str] = []

    def reply(self, messages, tools, *, seconds):
        reply = self.model.reply(messages, tools, seconds=seconds)
        self.replies += 1
        if reply.reasoning:
            self.steps.append(f"Thought {' '.join(reply.reasoning.split())[:300]}")
        self.steps += [f"Tool {call.name} {call.arguments}" for call in reply.calls]
        return reply


def print_answer(answer: Answer, recorded: RecordedModel, elapsed: float) -> list[str]:
    """All a coach sees of the answer, and the calls the model made for it. Returns its facts."""
    print(f"  {elapsed:.2f} s, {recorded.replies} model replies, status {answer.status}")
    for step in recorded.steps:
        print(f"  {step}")
    if answer.title:
        print(f"  Title {answer.title}")
    if answer.looked_at:
        games = [
            f"{item.game.game_id}{' (weaker)' if item.weaker else ''} {item.round_count} rounds"
            for item in answer.looked_at
        ]
        print(f"  Looked at {', '.join(games)}")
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
    return [claim.text for claim in answer.claims]


def time_question(case: dict, model: Model, source: CatalogGameSource) -> tuple[float, bool]:
    print(f"\n{case['id']}", flush=True)
    recorded = RecordedModel(model)
    before = monotonic()
    answer = ask_sample(case, recorded, source)
    elapsed = monotonic() - before
    facts = print_answer(answer, recorded, elapsed)
    expected = case["expected_answer"]
    matched = answer.status == expected["status"] and set(expected["facts"]).issubset(facts)
    print(f"  Matches expected answer: {'yes' if matched else 'no'}")
    if not matched:
        print(f"  Expected {expected['status']}, {expected['facts']}")
        print(f"  Got {answer.status}, {facts}")
    return elapsed, matched


def ask_extra(case: dict, model: QuestionModel) -> tuple[float, str]:
    """Ask one extra question and print its answer. One that fails says so, and the next one is still asked."""
    from extra_games import game

    source, game_id, team_id = game(case["game"])
    recorded = RecordedModel(model)
    before = monotonic()
    try:
        # Each question holds the model on its own, so a server that stopped starts again for the next one.
        with model.in_use():
            before = monotonic()
            if "note" in case:
                print(f"  Note on {json.dumps(case['note'])}")
                view = TypeAdapter(SnapshotView).validate_python(case["note"])
                note = write_note(view, recorded, source, game_id, team_id)
                elapsed = monotonic() - before
                print(f"  {elapsed:.2f} s, {recorded.replies} model replies")
                print("\n".join(f"  {step}" for step in [*recorded.steps, f"Written {note.model_dump_json()}"]))
                return elapsed, "note" if note.text else "no note"
            asked = Asked.model_validate(case["asked"])
            view = asked.view.model_dump(mode="json", exclude={"region", "drawings"}) if asked.view else None
            print(f"  Asked {asked.question}")
            print(f"  Seen {json.dumps(view)}, highlighted {asked.highlighted}, look {asked.look}")
            answer = answer_question(asked, recorded, source, game_id, team_id)
            elapsed = monotonic() - before
            print_answer(answer, recorded, elapsed)
            return elapsed, answer.status
    except Exception as error:
        print("\n".join(f"  {step}" for step in [*recorded.steps, f"Failed: {type(error).__name__}: {error}"]))
        return monotonic() - before, "no model" if isinstance(error, ModelUnavailable) else "failed"


def ask_extras(cases: list[dict], model: QuestionModel):
    results = []
    for number, case in enumerate(cases, 1):
        print(f"\n[{number}/{len(cases)}] {case['id']} ({case['game']})")
        results.append(ask_extra(case, model))
        if len(results) >= 3 and all(status == "no model" for _, status in results[-3:]):
            print("\nStopped: the model failed three times in a row.")
            break
    times, counts = [elapsed for elapsed, _ in results], Counter(status for _, status in results)
    print(f"\nExtra: {', '.join(f'{count} {status}' for status, count in counts.most_common())}.")
    print(f"Median {median(times):.2f} s, longest {max(times):.2f} s.")


def describe_machine(settings: LocalModelSettings):
    chip = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    memory = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True)) / 1024**3
    print(f"Invented sample only. {chip}, {memory:g} GB memory, macOS {platform.mac_ver()[0]}")
    try:
        version = subprocess.run([*settings.command, "--version"], capture_output=True, text=True, timeout=30)
        print(f"llama-server {version.stdout.strip() or version.stderr.strip()}")
    except OSError, subprocess.TimeoutExpired:
        print("llama-server not found")
    if settings.model_file.is_file():
        print(f"Model {settings.model_file.name}, {settings.model_file.stat().st_size:,} bytes", flush=True)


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
    if args.extra:
        # The invented games of the extra questions are built by the tests. The Mac stays awake until this ends.
        sys.path.insert(0, str(HERE / "tests"))
        if platform.system() == "Darwin":
            subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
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
            startup = monotonic() - before
            print(f"Model started in {startup:.2f} s", flush=True)
            first, first_matched = time_question(example, model, source)
            second, second_matched = time_question(example, model, source)
            runs = [time_question(case, model, source) for case in questions] if args.all or args.extra else []
        matches = " and ".join("yes" if matched else "no" for matched in (first_matched, second_matched))
        print(f"\nExample 1: first {first:.2f} s, second {second:.2f} s, matches expected: {matches}.")
        print(f"Startup {startup:.2f} s.")
        if runs:
            times = [elapsed for elapsed, _ in runs]
            matched = sum(match for _, match in runs)
            print(f"{matched}/{len(runs)} matched. Median {median(times):.2f} s, longest {max(times):.2f} s.")
        if args.extra:
            ask_extras(load_questions("extra_questions.json"), model)
    except ModelUnavailable as error:
        # With the server's own last lines, which help whoever sets it up.
        sys.exit("\n".join([str(error), *getattr(error, "__notes__", [])]))
    finally:
        if isinstance(model, LocalModel):
            model.stop()


if __name__ == "__main__":
    main()
