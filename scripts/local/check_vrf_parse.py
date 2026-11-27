#!/usr/bin/env python3
"""Local-only helper: does a built vrfkit parse your own .vrf replay files?

    python3 scripts/local/check_vrf_parse.py --vrf-dir ~/valorant-replays --vrfkit /path/to/vrfkit [--keep-going]

For every ``*.vrf`` directly inside ``--vrf-dir`` it runs ``vrfkit validate`` (the structural verdict) and
``vrfkit export`` into a throw-away directory, then prints PASS or FAIL for the file and a one-line summary read from
the export's ``manifest.json``: game build, duration, map, number of player bodies, row counts and the loss counters.

Privacy, by construction:
- Refuses to run if ``--vrf-dir`` is inside this repository (replays and anything parsed from them stay out of git).
- The export goes to a temporary directory outside the repository and is deleted afterwards, even on failure.
- Prints only aggregate numbers and the file name. Never player ids, names or per-player data.
- Reads no Parquet; the standard library is enough (the manifest is plain JSON).

Exit code: 0 all files passed, 1 at least one failed, 2 bad usage or refused to run.
This is a spike helper (C9-9), not part of the product pipeline.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TIMEOUT_S = 600


def is_inside(path: Path, parent: Path) -> bool:
    try:
        path.relative_to(parent)
    except ValueError:
        return False
    return True


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=False, capture_output=True, text=True, timeout=TIMEOUT_S)


def last_lines(text: str, n: int = 2) -> str:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    return " | ".join(lines[-n:]) if lines else "(no output)"


def summarise(manifest: dict) -> str:
    q = manifest.get("quality", {})
    counts = manifest.get("counts", {})
    net = q.get("net", {})
    levels = manifest.get("level_names_and_times") or [{}]
    players = manifest.get("players", [])
    return (
        f"build={manifest.get('replay_build', '?').rsplit('release-', 1)[-1]} "
        f"duration_s={manifest.get('duration_ms', 0) / 1000:.0f} "
        f"map={str(levels[0].get('name', '?')).rsplit('/', 1)[-1]} "
        f"player_bodies={len(players)} "
        f"movement_rows={q.get('movement_rows', '?')} field_rows={counts.get('fields', '?')} "
        f"event_rows={q.get('event_rows', '?')} "
        f"lost_blocks={q.get('content_blocks_lost', '?')} malformed_packets={net.get('malformed_packets', '?')} "
        f"transform_failures={net.get('transform_failures', '?')}"
    )


def check_one(vrfkit: Path, replay: Path) -> tuple[bool, str]:
    started = time.monotonic()
    try:
        validated = run([str(vrfkit), "validate", str(replay)])
    except subprocess.TimeoutExpired:
        return False, f"validate timed out after {TIMEOUT_S}s"
    if validated.returncode != 0:
        # Exit 1 = counted failure or unreadable file, 2 = no content blocks. The reason is in the last lines.
        return False, f"validate exit {validated.returncode}: {last_lines(validated.stdout + validated.stderr)}"

    out_dir = Path(tempfile.mkdtemp(prefix="vrf-check-"))
    try:
        export_dir = out_dir / "export"
        exported = run([str(vrfkit), "export", str(replay), "--out", str(export_dir)])
        if exported.returncode != 0:
            return False, f"export exit {exported.returncode}: {last_lines(exported.stdout + exported.stderr)}"
        manifest = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))
        return True, f"{summarise(manifest)} wall_s={time.monotonic() - started:.1f}"
    except (OSError, ValueError) as exc:
        return False, f"could not read the export manifest: {exc}"
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


def main() -> int:
    ap = argparse.ArgumentParser(description="Run a built vrfkit over a directory of your own .vrf files.")
    ap.add_argument("--vrf-dir", type=Path, required=True, help="directory of .vrf files, outside this repository")
    ap.add_argument("--vrfkit", type=Path, required=True, help="path to a built vrfkit executable")
    args = ap.parse_args()

    vrf_dir = args.vrf_dir.expanduser().resolve()
    vrfkit = args.vrfkit.expanduser().resolve()
    if is_inside(vrf_dir, REPO):
        print(f"REFUSED: {vrf_dir} is inside the repository ({REPO}). Keep replays outside it.", file=sys.stderr)
        return 2
    if not vrf_dir.is_dir():
        print(f"not a directory: {vrf_dir}", file=sys.stderr)
        return 2
    if not (vrfkit.is_file() and vrfkit.stat().st_mode & 0o111):
        print(f"not an executable file: {vrfkit}", file=sys.stderr)
        return 2

    replays = sorted(p for p in vrf_dir.iterdir() if p.is_file() and p.suffix.lower() == ".vrf")
    if not replays:
        print(f"no .vrf files directly inside {vrf_dir}", file=sys.stderr)
        return 2

    version = last_lines(run([str(vrfkit), "--version"]).stdout, 1)
    print(f"{version}; {len(replays)} file(s) in {vrf_dir}")
    failed = 0
    for replay in replays:
        ok, detail = check_one(vrfkit, replay)
        failed += not ok
        print(f"{'PASS' if ok else 'FAIL'}  {replay.name}  {detail}")
    print(f"summary: {len(replays) - failed} passed, {failed} failed, {len(replays)} total")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
