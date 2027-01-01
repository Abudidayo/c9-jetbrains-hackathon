"""Refuse commits that could contain licensed GRID data or restricted derivatives.

Checks every staged file (default, used by the pre-commit hook), every tracked file (``--all``, used in CI) or the
built web app that gets published (``--built web/dist``):

1. Path rules: data file extensions, the data repo folder, anything under ``data/`` except its README, generated
   public payloads.
2. Size: any file over 512 KB needs an explicit entry in ALLOWED_LARGE.
3. Content, only when the GRID data repo is available locally (``STL_DATA_DIR``): no tracked text file may contain a
   real VALORANT or LoL series ID. ``2748743`` is allowed because it is the example in the data repo's public README.
4. ``--built`` only, in place of 1 and 2: pages, scripts, styles, fonts and pictures are the only files a build may
   hold. The site gets its games from the service, so a data file in the build, even JSON, is a mistake.

For separate Git metadata without core.worktree, discovery checks adjacent folders within
the shared workspace. If home is the shared workspace, only probe the exact starter name
in home and its immediate directories. Set STL_DATA_DIR to the absolute starter path for
other layouts.

Exit code 0 = clean, 1 = a problem was found (the files are listed), 2 = git failed or there is no build.
Standard library only, so it runs before anything is installed.
"""

from __future__ import annotations

import csv
import os
import re
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BLOCKED_SUFFIXES = {".zst", ".jsonl", ".parquet", ".sqlite", ".sqlite3", ".db", ".duckdb", ".wal", ".arrow",
                    ".feather", ".pkl", ".npz", ".npy"}
STARTER = "stl-hackathon-2026-grid-starter"
BLOCKED_PREFIXES = (f"{STARTER}/", "frontend/public/data/", "public-build/")
ALLOWED_IN_DATA = {"data/README.md"}
MAX_BYTES = 512 * 1024
# Invented data only. The full sample match is written by service/sample/generate_full_match.py, which reads no match
# data; its feed records every player's moves over 22 rounds, so it is about 1 MB.
ALLOWED_LARGE: set[str] = {"service/sample/full-match/val/showmatch.json"}
PUBLIC_EXAMPLE_IDS = {"2748743"}
TEXT_SUFFIXES = {".py", ".md", ".json", ".csv", ".tsv", ".txt", ".ts", ".tsx", ".js", ".jsx", ".html", ".css", ".yml",
                 ".yaml", ".toml", ".svg"}

BUILT_SUFFIXES = {".html", ".js", ".css", ".woff", ".woff2", ".png", ".svg", ".jpg", ".webp", ".ico"}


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


def starter_candidates(common: Path, repo: Path) -> Iterator[tuple[Path, bool]]:
    """Yield possible starters and whether they came from a wider search across home."""
    # --separate-git-dir can be nested arbitrarily far below the workspace. Only check
    # the exact starter name at each level, never recursively walk a user's files.
    yield common.parent / STARTER, False
    try:
        workspace = Path(os.path.commonpath([common.parent.parent, repo]))
    except ValueError:  # Different drives have no shared workspace.
        return
    home = Path.home().resolve()
    for parent in list(common.parents)[1:]:
        if parent in home.parents or not parent.name or (parent == home and workspace != home):
            break
        yield parent / STARTER, parent == home
        # At most one directory listing per level. Probe exact paths under each real
        # directory, without entering symlinks or listing the contents of sibling projects.
        with os.scandir(parent) as children:
            for child in children:
                if child.is_dir(follow_symlinks=False):
                    yield Path(child.path) / STARTER, parent == home
        if parent == workspace:
            break


def separate_checkout(common: Path, repo: Path) -> Path | None:
    """Git stores no path back to the main checkout for an unconfigured --separate-git-dir."""
    # A nearby index alone isn't enough: its neighbour must point back to this exact Git directory.
    found_starter = False
    for starter, from_home_search in starter_candidates(common, repo):
        if starter.parent.is_symlink() or not starter.is_dir():
            continue
        # A separate project under home may have its own unrelated starter. Only a verified
        # marker ties that candidate to this repo. Keep reporting broken workspace pointers.
        if not from_home_search:
            found_starter = True
        for marker in starter.parent.glob("*/.git"):
            if marker.parent.is_symlink() or marker.is_symlink() or not marker.is_file():
                continue
            with marker.open("rb") as handle:
                pointer = handle.read(4096).rstrip(b"\r\n")
            if pointer.startswith(b"gitdir: "):
                git_dir = os.fsdecode(pointer.removeprefix(b"gitdir: "))
                if (marker.parent / git_dir).resolve() == common:
                    return marker.parent
    # A regular .git directory and a separate one named .git look alike in a linked
    # checkout. Prefer a verified pointer above before trying the conventional layout.
    if common.name == ".git":
        return common.parent
    if found_starter:
        raise FileNotFoundError("Cannot locate the main checkout for separate Git metadata. Set STL_DATA_DIR.")
    return None


def main_checkout(repo: Path) -> Path | None:
    """Find the main worktree, resolving core.worktree relative to the shared Git directory."""
    if not (repo / ".git").is_file():
        return repo
    paths = subprocess.run(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir"],
        cwd=repo, capture_output=True, check=True,
    ).stdout
    common, current = (Path(os.fsdecode(path)).resolve() for path in paths.splitlines())
    if current == common:
        return repo
    configured = subprocess.run(
        ["git", "config", "--local", "--path", "--get", "core.worktree"], cwd=repo, capture_output=True,
    )
    if configured.returncode == 0:
        return (common / os.fsdecode(configured.stdout.rstrip(b"\n"))).resolve()
    if configured.returncode != 1:  # Git exits 1 when this setting is absent.
        configured.check_returncode()
    return separate_checkout(common, repo)


def default_data_dir(repo: Path) -> Path:
    """The data repo beside this checkout, else beside the main checkout, so a worktree checks against the same data
    the service reads."""
    own = repo.parent / STARTER
    if own.is_dir():
        return own
    main = main_checkout(repo)
    return main.parent / STARTER if main is not None else own


def real_series_ids() -> set[str]:
    data_dir = Path(os.environ.get("STL_DATA_DIR") or default_data_dir(REPO))
    ids: set[str] = set()
    for game in ("val", "lol"):
        index = data_dir / game / "series.csv"
        if index.is_file():
            with index.open(newline="") as fh:
                ids |= {row["series_id"] for row in csv.DictReader(fh)}
    return ids - PUBLIC_EXAMPLE_IDS


def content_problems(files: list[str], ids: set[str], root: Path = REPO) -> list[str]:
    if not ids:
        return []
    token = re.compile(r"\b\d{5,9}\b")
    bad = []
    for f in files:
        p = root / f
        if p.suffix not in TEXT_SUFFIXES or not p.is_file():
            continue
        hits = sorted(set(token.findall(p.read_text(errors="ignore"))) & ids)
        if hits:
            bad.append(f"{f}: contains {len(hits)} real GRID series ID(s), e.g. {hits[0]}")
    return bad


def built_problems(folder: Path, ids: set[str]) -> tuple[list[str], list[str]]:
    """Every file of a built site, and what may not be published."""
    files = sorted(str(p.relative_to(folder)) for p in folder.rglob("*") if p.is_file())
    bad = [f"{f}: not a page, script, style, font or picture" for f in files if Path(f).suffix not in BUILT_SUFFIXES]
    return files, bad + content_problems(files, ids, folder)


def check_built(folder: Path) -> int:
    ids = real_series_ids()
    files, problems = built_problems(folder, ids)
    if "index.html" not in files:
        print(f"check_no_restricted_data: no built site in {folder}. Build it first.", file=sys.stderr)
        return 2
    if problems:
        print("Restricted-data check FAILED (built site). Do not publish it; see docs/DATA_LICENSING.md:")
        print("  " + "\n  ".join(problems))
        return 1
    print(f"Restricted-data check passed: {len(files)} built files, {scan_note(ids)}.")
    return 0


def scan_note(ids: set[str]) -> str:
    if ids:
        return "with series-ID scan"
    return "path rules only (no series index found - set STL_DATA_DIR if installed)"


def main() -> int:
    if sys.argv[1:2] == ["--built"]:
        if len(sys.argv) != 3:
            print("Usage: check_no_restricted_data.py --built FOLDER", file=sys.stderr)
            return 2
        return check_built(Path(sys.argv[2]))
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
    print(f"Restricted-data check passed: {len(files)} {scope} files, {scan_note(ids)}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
