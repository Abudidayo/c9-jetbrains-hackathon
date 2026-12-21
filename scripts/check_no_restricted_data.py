"""Refuse commits that could contain licensed GRID data or restricted derivatives.

Checks every staged file (default, used by the pre-commit hook) or every tracked file (``--all``, used in CI):

1. Path rules: data file extensions, the data repo folder, anything under ``data/`` except its README, generated
   public payloads.
2. Size: any file over 512 KB needs an explicit entry in ALLOWED_LARGE.
3. Content, only when the GRID data repo is available locally (``STL_DATA_DIR``): no tracked text file may contain a
   real VALORANT or LoL series ID. ``2748743`` is allowed because it is the example in the data repo's public README.

Exit code 0 = clean, 1 = a problem was found (the files are listed), 2 = git failed.
Standard library only, so it runs before anything is installed.
"""

from __future__ import annotations

import csv
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BLOCKED_SUFFIXES = {".zst", ".jsonl", ".parquet", ".sqlite", ".sqlite3", ".db", ".duckdb", ".wal", ".arrow",
                    ".feather", ".pkl", ".npz", ".npy"}
BLOCKED_PREFIXES = ("stl-hackathon-2026-grid-starter/", "frontend/public/data/", "public-build/")
ALLOWED_IN_DATA = {"data/README.md"}
MAX_BYTES = 512 * 1024
# Invented data only. The full sample match is written by service/sample/generate_full_match.py, which reads no match
# data; its feed records every player's moves over 22 rounds, so it is about 1 MB.
ALLOWED_LARGE: set[str] = {"service/sample/full-match/val/showmatch.json"}
PUBLIC_EXAMPLE_IDS = {"2748743"}
TEXT_SUFFIXES = {".py", ".md", ".json", ".csv", ".tsv", ".txt", ".ts", ".tsx", ".js", ".jsx", ".html", ".css", ".yml",
                 ".yaml", ".toml", ".svg"}


def git_files(all_tracked: bool) -> list[str]:
    cmd = ["git", "ls-files"] if all_tracked else ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR"]
    out = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line]


def path_problems(files: list[str]) -> list[str]:
    bad = []
    for f in files:
        p = Path(f)
        if any(s in BLOCKED_SUFFIXES for s in p.suffixes):
            bad.append(f"{f}: data file type")
        elif f.startswith(BLOCKED_PREFIXES):
            bad.append(f"{f}: data or generated-payload folder")
        elif f.startswith("data/") and f not in ALLOWED_IN_DATA:
            bad.append(f"{f}: data/ is local only")
        elif (REPO / f).is_file() and (REPO / f).stat().st_size > MAX_BYTES and f not in ALLOWED_LARGE:
            bad.append(f"{f}: larger than {MAX_BYTES // 1024} KB")
    return bad


def main_checkout(repo: Path) -> Path:
    """Ask Git for its first worktree, even when the shared metadata isn't named .git."""
    if not (repo / ".git").is_file():
        return repo
    listing = subprocess.run(
        ["git", "worktree", "list", "--porcelain", "-z"], cwd=repo, capture_output=True, check=True,
    ).stdout
    first = Path(os.fsdecode(listing.split(b"\0", 1)[0].removeprefix(b"worktree ")))
    # For --separate-git-dir Git can list the metadata itself. A configured worktree
    # takes precedence, otherwise look beside that directory (or set STL_DATA_DIR).
    configured = subprocess.run(
        ["git", "config", "--local", "--path", "--get", "core.worktree"], cwd=repo, capture_output=True,
    )
    if configured.returncode == 0:
        path = Path(os.fsdecode(configured.stdout.rstrip(b"\n")))
        return path if path.is_absolute() else (first / path).resolve()
    return first


def default_data_dir(repo: Path) -> Path:
    """The data repo beside this checkout, else beside the main checkout, so a worktree checks against the same data
    the service reads."""
    own = repo.parent / "stl-hackathon-2026-grid-starter"
    if own.is_dir():
        return own
    return main_checkout(repo).parent / "stl-hackathon-2026-grid-starter"


def real_series_ids() -> set[str]:
    data_dir = Path(os.environ.get("STL_DATA_DIR") or default_data_dir(REPO))
    ids: set[str] = set()
    for game in ("val", "lol"):
        index = data_dir / game / "series.csv"
        if index.is_file():
            with index.open(newline="") as fh:
                ids |= {row["series_id"] for row in csv.DictReader(fh)}
    return ids - PUBLIC_EXAMPLE_IDS


def content_problems(files: list[str], ids: set[str]) -> list[str]:
    if not ids:
        return []
    token = re.compile(r"\b\d{5,9}\b")
    bad = []
    for f in files:
        p = REPO / f
        if p.suffix not in TEXT_SUFFIXES or not p.is_file():
            continue
        hits = sorted(set(token.findall(p.read_text(errors="ignore"))) & ids)
        if hits:
            bad.append(f"{f}: contains {len(hits)} real GRID series ID(s), e.g. {hits[0]}")
    return bad


def main() -> int:
    all_tracked = "--all" in sys.argv[1:]
    try:
        files = git_files(all_tracked)
        ids = real_series_ids()
    except (subprocess.CalledProcessError, FileNotFoundError) as e:
        print(f"check_no_restricted_data: git failed: {e}", file=sys.stderr)
        return 2
    problems = path_problems(files) + content_problems(files, ids)
    scope = "tracked" if all_tracked else "staged"
    if problems:
        print(f"Restricted-data check FAILED ({scope} files). Do not commit or push; see docs/DATA_LICENSING.md:")
        print("  " + "\n  ".join(problems))
        return 1
    note = "with series-ID scan" if ids else "path rules only (GRID data repo not found)"
    print(f"Restricted-data check passed: {len(files)} {scope} files, {note}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
