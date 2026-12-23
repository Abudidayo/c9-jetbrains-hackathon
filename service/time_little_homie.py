"""Time little homie on the invented sample game, on the local model or OpenAI's, so the output can be shared."""

import argparse
import json
import platform
import subprocess
import sys
from pathlib import Path
from statistics import median
from time import monotonic

from scouter.catalog import sample_catalog
from scouter.harness.answer import Answer, answer_question
from scouter.harness.local_model import LocalModel, LocalModelSettings
from scouter.harness.model import Model, ModelUnavailable, ToolCall
from scouter.harness.openai_model import OpenAIModel
from scouter.harness.prompt import Asked
from scouter.harness.source import CatalogGameSource

GAME = "showmatch.1.ascent"
COACH = "blue"


def load_questions() -> list[dict]:
    return json.loads(Path(__file__).with_name("sample").joinpath("questions.json").read_text())


def ask_sample(case: dict, model: Model, source: CatalogGameSource) -> Answer:
    asked = Asked(question=case["question"], highlighted=case["highlighted"], view=case.get("view"))
    return answer_question(asked, model, source, GAME, COACH)


class RecordedModel:
    def __init__(self, model: Model):
        self.model = model
        self.replies = 0
        self.calls: list[ToolCall] = []

    def reply(self, messages, tools, *, seconds):
        reply = self.model.reply(messages, tools, seconds=seconds)
        self.replies += 1
        self.calls.extend(reply.calls)
        return reply


def time_question(case: dict, model: Model, source: CatalogGameSource) -> tuple[float, bool]:
    print(f"\n{case['id']}", flush=True)
    recorded = RecordedModel(model)
    before = monotonic()
    answer = ask_sample(case, recorded, source)
    elapsed = monotonic() - before
    print(f"  {elapsed:.2f} s, {recorded.replies} model replies, status {answer.status}")
    for call in recorded.calls:
        print(f"  Tool {call.name} {call.arguments}")
    facts = [claim.text for claim in answer.claims]
    for fact in facts:
        print(f"  Fact {fact}")
    for option in answer.options:
        print(f"  Option {option.agent} / {option.ability} / {option.text}")
    expected = case["expected_answer"]
    matched = answer.status == expected["status"] and set(expected["facts"]).issubset(facts)
    print(f"  Matches expected answer: {'yes' if matched else 'no'}")
    if not matched:
        print(f"  Expected {expected['status']}, {expected['facts']}")
        print(f"  Got {answer.status}, {facts}")
    return elapsed, matched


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
    parser.add_argument("--openai", metavar="MODEL", help="Use this OpenAI model instead, with OPENAI_API_KEY.")
    args = parser.parse_args()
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
            runs = [time_question(case, model, source) for case in questions] if args.all else []
        matches = " and ".join("yes" if matched else "no" for matched in (first_matched, second_matched))
        print(f"\nExample 1: first {first:.2f} s, second {second:.2f} s, matches expected: {matches}.")
        print(f"Startup {startup:.2f} s.")
        if runs:
            times = [elapsed for elapsed, _ in runs]
            matched = sum(match for _, match in runs)
            print(f"{matched}/{len(runs)} matched. Median {median(times):.2f} s, longest {max(times):.2f} s.")
    except ModelUnavailable as error:
        # With the server's own last lines, which help whoever sets it up.
        sys.exit("\n".join([str(error), *getattr(error, "__notes__", [])]))
    finally:
        if isinstance(model, LocalModel):
            model.stop()


if __name__ == "__main__":
    main()
