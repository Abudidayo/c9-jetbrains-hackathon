#!/usr/bin/env python3
"""Find places in the counting code where a missing value can quietly become zero.

Missing data is never shown as zero (AGENTS.md). In Python the slip is usually a fallback: `x or 0`, `.get(key, 0)`,
`getattr(obj, name, 0)`, `next(items, 0)`, `default=0`, `value if value is not None else 0`, or a class field such as
`deaths: int = 0` (Junie's F180). Each one turns "not recorded" into a confirmed zero. Ruff has no rule for this, so
this script reads the code's syntax tree.

A real zero, such as a counter that starts at nothing counted, is marked with a reason on its line, or alone on the
line just above it:

    seen = counts.get(key, 0)  # zero-ok: a tally of kills found so far starts at none

The reason must say why zero is the truth there, not that the value was missing.

Usage, from service/ (the code needs the service's Python):
    uv run --locked python ../scripts/check_zero_fallbacks.py [paths...]   (default: service/scouter)
"""

import ast
import re
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PATHS = (ROOT / "service" / "scouter",)
ESCAPE = re.compile(r"#\s*zero-ok\b:?(?P<reason>.*)$")
MIN_REASON_WORDS = 4


@dataclass(frozen=True)
class Finding:
    path: Path
    line: int
    rule: str
    code: str

    def __str__(self) -> str:
        where = self.path.relative_to(ROOT) if self.path.is_relative_to(ROOT) else self.path
        return f"{where}:{self.line}: {self.rule}\n    {self.code.strip()}"


def is_zero(node: ast.AST | None) -> bool:
    """A literal 0 or 0.0, also written negative. False and True are not numbers here."""
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        node = node.operand
    return isinstance(node, ast.Constant) and type(node.value) in (int, float) and node.value == 0


def is_none_test(node: ast.AST) -> bool:
    """`x is None`, `x is not None`, `x == None` or `x != None`."""
    return (
        isinstance(node, ast.Compare)
        and len(node.ops) == 1
        and isinstance(node.ops[0], (ast.Is, ast.IsNot, ast.Eq, ast.NotEq))
        and any(isinstance(side, ast.Constant) and side.value is None for side in (node.left, *node.comparators))
    )


def fallbacks(tree: ast.AST) -> Iterator[tuple[ast.AST, str]]:
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            for field in node.body:
                if isinstance(field, ast.AnnAssign) and is_zero(field.value):
                    yield field, "a field that starts at 0 reads as a confirmed zero when nothing was counted"
        elif isinstance(node, ast.BoolOp) and isinstance(node.op, ast.Or) and is_zero(node.values[-1]):
            yield node, "`or 0` turns a missing value into zero"
        elif isinstance(node, ast.IfExp) and is_none_test(node.test) and (is_zero(node.body) or is_zero(node.orelse)):
            yield node, "a None check that answers 0 turns a missing value into zero"
        elif isinstance(node, ast.Call):
            func = node.func
            name = func.attr if isinstance(func, ast.Attribute) else func.id if isinstance(func, ast.Name) else None
            if name in {"get", "pop"} and isinstance(func, ast.Attribute) and len(node.args) == 2:
                if is_zero(node.args[1]):
                    yield node, f"`.{name}(key, 0)` turns a missing key into zero"
            elif name == "getattr" and len(node.args) == 3 and is_zero(node.args[2]):
                yield node, "`getattr(obj, name, 0)` turns a missing attribute into zero"
            elif name == "next" and len(node.args) == 2 and is_zero(node.args[1]):
                yield node, "`next(items, 0)` turns no item into zero"
            for keyword in node.keywords:
                if keyword.arg == "default" and is_zero(keyword.value):
                    yield node, "`default=0` turns a missing value into zero"


def escaped(lines: list[str], node: ast.AST) -> tuple[bool, str | None]:
    """Whether `# zero-ok: <reason>` is on a line the expression spans, or alone on the line just above it, and a
    problem with the reason if any."""
    candidates = list(range(node.lineno, (node.end_lineno or node.lineno) + 1))
    if node.lineno > 1 and lines[node.lineno - 2].lstrip().startswith("#"):
        candidates.insert(0, node.lineno - 1)
    for number in candidates:
        match = ESCAPE.search(lines[number - 1])
        if match:
            reason = match.group("reason").strip()
            if len(re.findall(r"[A-Za-z]+", reason)) < MIN_REASON_WORDS:
                return True, "`# zero-ok` needs a reason of a few words: why zero is the truth here"
            return True, None
    return False, None


def check_file(path: Path) -> list[Finding]:
    source = path.read_text(encoding="utf-8")
    lines = source.splitlines()
    findings = []
    seen = set()
    for node, rule in fallbacks(ast.parse(source, filename=str(path))):
        if (node.lineno, node.col_offset, rule) in seen:
            continue
        seen.add((node.lineno, node.col_offset, rule))
        allowed, problem = escaped(lines, node)
        if not allowed:
            findings.append(Finding(path, node.lineno, rule, lines[node.lineno - 1]))
        elif problem:
            findings.append(Finding(path, node.lineno, problem, lines[node.lineno - 1]))
    return findings


def python_files(paths) -> Iterator[Path]:
    for path in paths:
        path = Path(path)
        yield from sorted(path.rglob("*.py")) if path.is_dir() else [path]


def main(argv: list[str]) -> int:
    findings = [finding for path in python_files(argv or DEFAULT_PATHS) for finding in check_file(path)]
    for finding in sorted(findings, key=lambda f: (str(f.path), f.line)):
        print(finding)
    if findings:
        print(
            f"\n{len(findings)} zero fallback(s). Missing data must stay unknown (None, with a reason in `missing`), "
            "never become 0. If zero really is the truth on that line, for example a tally that starts at nothing "
            "counted, add `# zero-ok: <why zero is true here>`. See docs/TESTING.md, 'No zero fallbacks'."
        )
        return 1
    print("No zero fallbacks in the counting code.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
