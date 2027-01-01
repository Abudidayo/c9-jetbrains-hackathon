"""Junie pull request reviews: prepare a brief, run Junie, post the verdict, gate a merge, write the build log.

Every subcommand prints one JSON object on stdout. See docs/junie-review.md for the whole flow.

  react   --pr N [--comment-id ID] [--status seen|done|failed]  react to the /junie review comment
  prepare --pr N [--comment-id ID] [--issue-file F] [--max-rounds 2] [--force]   decide whether to review now
  run     --state F [--model M] [--effort E] [--max-steps S] [--account A]   run Junie in a throwaway checkout
  comment --state F [--result F] [--dry-run]                    post the verdict (or why it was skipped) on the PR
  gate    --pr N                                                merge gate: Junie verdict on head, CI, data guard
  log     --pr N [--decision TEXT]                              add build-log rows for this PR's Junie reviews

Needs git, gh (with GH_TOKEN for the repository) and the Junie CLI. Standard library only, Python 3.9+.
.github/workflows/junie-review.yml runs it on GitHub Actions. Junie gets a throwaway checkout of the pull request under
~/.cache/junie-review as data: its .junie folder is not loaded, and the guidelines come from this checkout.
"""

from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

ROOT = Path(__file__).resolve().parents[1]
REPO_SLUG = os.environ.get("JUNIE_REVIEW_REPO", "Abudidayo/c9-jetbrains-hackathon")
WORK = Path(os.environ.get("JUNIE_REVIEW_HOME", "~/.cache/junie-review")).expanduser()
TOKENS = Path(os.environ.get("JUNIE_REVIEW_TOKENS", "~/.config/junie-review")).expanduser()
DEFAULT_ACCOUNT = os.environ.get("JUNIE_REVIEW_DEFAULT_ACCOUNT", "abudi")
# Review records count only when this GitHub login posted them (the workflow posts as it), so a hand-written comment
# cannot fake a verdict.
POSTER = os.environ.get("JUNIE_REVIEW_POSTER", "github-actions[bot]")
SESSIONS = Path.home() / ".junie" / "sessions"
BRIEF = ROOT / ".junie" / "review-brief.md"
GUARD = ROOT / "scripts" / "check_no_restricted_data.py"
GUIDELINES = ROOT / ".junie" / "guidelines.md"
BUILD_LOG = ROOT / "docs" / "build-log-2027.md"
DATA_REPO_NAME = "stl-hackathon-2026-grid-starter"

MARKER_RE = re.compile(r"<!-- junie-review (\{.*?\}) -->", re.DOTALL)
PRIORITY_MARKER_RE = re.compile(r"\[P[12]\]")
EXCLUDED_GLOBS = ("**/package-lock.json", "**/*.lock", "service/openapi.json")
QUOTA_UNITS_PER_CREDIT = 100_000
# Loads the guard from a trusted path and points it at another checkout: argv[1] is the guard, argv[2] the checkout.
TRUSTED_GUARD = (
    "import importlib.util, sys; from pathlib import Path; "
    "spec = importlib.util.spec_from_file_location('guard', sys.argv[1]); "
    "guard = importlib.util.module_from_spec(spec); spec.loader.exec_module(guard); "
    "guard.REPO = Path(sys.argv[2]); sys.argv = ['guard', '--all']; sys.exit(guard.main())"
)


# ---------------------------------------------------------------- pure helpers (unit tested)


def is_docs(path: str) -> bool:
    """Prose files. A pull request made only of these gets no Junie run."""
    return path.endswith((".md", ".txt"))


def split_paths(out: str) -> list[str]:
    """Paths from `git diff --name-only -z`. Splitting on NUL keeps paths with spaces whole."""
    return [p for p in out.split("\0") if p]


def guard_command(guard: Path, checkout: Path) -> list[str]:
    """Runs a trusted guard with -I so Python cannot import modules planted in the checkout."""
    return [sys.executable, "-I", "-c", TRUSTED_GUARD, str(guard), str(checkout)]


def redact_ids(text: str) -> str:
    """Hide anything shaped like a GRID series ID, so guard output can be shown to a hosted model."""
    return re.sub(r"\b\d{5,9}\b", "<id>", text)


def credits_text(credits: Optional[float]) -> str:
    return "credits not reported" if credits is None else f"{credits:.3f} credits"


def is_request(body: str) -> bool:
    return re.fullmatch(r"\s*/junie review(\s+force)?\s*", body) is not None


def is_excluded(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return name == "package-lock.json" or name.endswith(".lock") or path == "service/openapi.json"


def render(template: str, values: dict[str, Any]) -> str:
    """Fill {{name}} placeholders in one pass, so braces inside the values (an issue's text) are kept as written."""
    missing = sorted(set(re.findall(r"\{\{(\w+)\}\}", template)) - set(values))
    if missing:
        raise ValueError(f"unfilled placeholders: {missing}")
    return re.sub(r"\{\{(\w+)\}\}", lambda m: str(values[m.group(1)]), template)


VERDICTS = ("Safe to merge", "Merge after fixes", "Do not merge")
# Inline code and quoted text on one line. A verdict written there is a quote (a finding about the parser, say),
# never the reply's own verdict.
QUOTED_RE = re.compile(r"`[^`\n]+`|\"[^\"\n]*\"|“[^”\n]*”")


def unquoted(text: str) -> str:
    return QUOTED_RE.sub("", text)


def verdict_named(mention: str) -> str | None:
    """The verdict a "Verdict:" mention names: None if none, "Unclear" if it starts like one but isn't exact."""
    sentence = re.split(r"\.(?:\s|$)|\n", mention.replace("*", "").strip(), maxsplit=1)[0].strip(" \t.")
    if not sentence.startswith(VERDICTS):
        return None
    return sentence if sentence in VERDICTS else "Unclear"


def parse_review(text: str) -> dict[str, Any]:
    """Pull the verdict and finding counts out of Junie's reply. Anything ambiguous gives verdict 'Unclear'.

    Every "Verdict:" that names a verdict must name the same one, so a verdict mentioned in a nit can't override or
    fake the real one. A "Verdict:" inside inline code or double quotes is a quote and is ignored. Nits are only what
    follows "Nits:": the rest of that line, or else the bullets right under it, up to the first one that mentions a
    verdict. Every [P1] or [P2] tag counts as a finding, even in code, so a finding can't hide from the count.
    The replies in scripts/fixtures/junie/ are golden tests for this.
    """
    named = {v for v in map(verdict_named, re.split(r"Verdict:", unquoted(text))[1:]) if v}
    verdict = named.pop() if len(named) == 1 and named <= set(VERDICTS) else "Unclear"

    nits = 0
    block = re.search(r"Nits:[ \t*]*([^\n]*)((?:\n(?:[ \t]*[-*][ \t][^\n]*|[ \t]*))*)", text)
    if block:
        inline, below = block.group(1).strip(" \t*"), block.group(2)
        if inline:
            nits = 0 if re.match(r"None\b", inline) else 1
        else:
            for line in re.findall(r"^[ \t]*[-*][ \t]+(\S[^\n]*)", below, re.MULTILINE):
                if any(map(verdict_named, unquoted(line).split("Verdict:")[1:])):
                    break
                nits += 0 if re.match(r"None\b", line) else 1

    findings = len(PRIORITY_MARKER_RE.findall(text))
    if verdict == "Safe to merge" and findings:
        verdict = "Unclear"
    return {"verdict": verdict, "findings": findings, "nits": nits}


def github_links(text: str, checkout: str, slug: str, head: str) -> str:
    """Turn links into the throwaway checkout into GitHub links at the reviewed commit; drop any other local path."""
    prefix = re.escape(checkout.rstrip("/") + "/")
    text = re.sub(
        r"\(" + prefix + r"([^):]+):(\d+)\)",
        lambda m: f"(https://github.com/{slug}/blob/{head}/{m.group(1)}#L{m.group(2)})",
        text,
    )
    text = re.sub(
        r"\(" + prefix + r"([^)]+)\)", lambda m: f"(https://github.com/{slug}/blob/{head}/{m.group(1)})", text
    )
    text = re.sub(prefix, "", text)
    # Plain "path:line" at the start of a finding or nit becomes a link too.
    return re.sub(
        r"^(\s*(?:\d+\.|-)\s+(?:\[P\d\]\s+)?)`?([\w./-]+\.\w+):(\d+)`?(?=\s)",
        lambda m: (
            f"{m.group(1)}[{m.group(2)}:{m.group(3)}](https://github.com/{slug}/blob/{head}/{m.group(2)}#L{m.group(3)})"
        ),
        text,
        flags=re.MULTILINE,
    )


def parse_markers(comments: list[dict[str, Any]], poster: str = POSTER) -> list[dict[str, Any]]:
    """Review records posted by `poster`, oldest first, with the visible comment body for later rounds."""
    found = []
    for comment in sorted(comments, key=lambda c: c["created_at"]):
        if (comment.get("user") or {}).get("login") != poster:
            continue
        body = comment.get("body") or ""
        markers = list(MARKER_RE.finditer(body))
        if markers:
            # The posting step appends its record after Junie's reply.
            match = markers[-1]
            record = json.loads(match.group(1))
            record["body"] = (body[: match.start()] + body[match.end() :]).rstrip()
            found.append(record)
    return found


def build_log_rows(pr: int, markers: list[dict[str, Any]], existing: str, decision: str) -> list[str]:
    """One build-log row per real Junie review of this PR that is not logged yet."""
    rows = []
    for index, m in enumerate(markers):
        asked = f"Review PR #{pr}, round {m['round']}, at `{m['head'][:7]}`"
        if asked in existing:
            continue
        # Reviews recorded before incremental rounds carry no range.
        reviewed = f" ({m['range']})" if m.get("range") else ""
        later = index + 1 < len(markers)
        changed = f"Followed by review round {markers[index + 1]['round']}" if later else decision
        rows.append(
            f"| {m['date']} | {m['who']} | Junie CLI, {m['model']} ({m['effort']}), "
            f"via {m.get('via', 'a T3 automation')} | {asked}{reviewed} "
            f"| {m['findings']} findings, {m['nits']} nits, {m['verdict']}; {credits_text(m['credits'])} | {changed} |"
        )
    return rows


def insert_rows(log: str, rows: list[str]) -> str:
    lines = log.rstrip("\n").split("\n")
    last_table_line = max(i for i, line in enumerate(lines) if line.startswith("|"))
    return "\n".join(lines[: last_table_line + 1] + rows + lines[last_table_line + 1 :]) + "\n"


# ---------------------------------------------------------------- git, gh and Junie


def sh(*cmd: str, cwd: Path = ROOT, env: Optional[dict[str, str]] = None, check: bool = True) -> str:
    done = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, check=False)
    if check and done.returncode != 0:
        raise SystemExit(f"{' '.join(cmd[:3])} failed: {done.stderr.strip()[-800:]}")
    return done.stdout


def gh_json(*args: str) -> Any:
    return json.loads(sh("gh", *args) or "null")


def pr_info(pr: int) -> dict[str, Any]:
    fields = "number,title,body,state,headRefOid,baseRefName,url,isCrossRepository"
    return gh_json("pr", "view", str(pr), "-R", REPO_SLUG, "--json", fields)


def pr_markers(pr: int) -> list[dict[str, Any]]:
    pages = gh_json("api", "--paginate", "--slurp", f"repos/{REPO_SLUG}/issues/{pr}/comments?per_page=100")
    return parse_markers([c for page in pages for c in page])


def pull_request_base(base: str, head: str) -> str:
    return sh("git", "merge-base", f"origin/{base}", head).strip()


def changed_files(old: str, new: str) -> list[str]:
    """Every path the change touches. A rename counts as both paths, so renaming code to .md is not "docs only"."""
    return split_paths(sh("git", "diff", "--name-only", "-z", "--no-renames", old, new))


BUILD_LOG_PATH = "docs/build-log-2027.md"


def replay(merge_base: str, reviewed: str) -> tuple[Optional[str], list[str]]:
    """The reviewed changes applied to `merge_base` (the version of main the branch includes now), as a tree.

    This is what the branch would hold if, since the review, it had only merged main. Comparing it with the head shows
    what the author changed since the review, without what came from main. Returns (tree, conflicting paths); the tree
    is None when Git can't apply the reviewed changes at all (for example the reviewed commit is unknown).
    """
    merged = subprocess.run(
        ["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", merge_base, reviewed],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    tree, _, conflict_paths = merged.stdout.partition("\0")
    conflicts = split_paths(conflict_paths)
    if merged.returncode not in (0, 1) or not tree:
        return None, conflicts
    return tree, conflicts


def review_status(merge_base: str, reviewed: str, head: str) -> tuple[bool, str]:
    if reviewed == head:
        return True, "reviewed head is current"

    tree, conflicts = replay(merge_base, reviewed)
    # Every pull request adds build-log rows, so a conflict in the build log alone is expected. The build log is left
    # out of the comparison below.
    conflicts = [path for path in conflicts if path != BUILD_LOG_PATH]
    if conflicts:
        return False, f"head moved since review because the reviewed changes conflict in {', '.join(conflicts)}"
    if tree is None:
        return False, "head moved since review and Git could not apply the reviewed changes"

    since = [path for path in changed_files(tree, head) if path != BUILD_LOG_PATH]
    if since:
        return False, f"head moved since review with changes in {', '.join(since)}"
    return True, "reviewed head is current"


def is_ancestor(commit: str, head: str) -> bool:
    """False also when Git doesn't know the commit, for example after a force-push removed it."""
    done = subprocess.run(
        ["git", "merge-base", "--is-ancestor", commit, head], cwd=ROOT, capture_output=True, check=False
    )
    return done.returncode == 0


def count_commits(head: str, *excluded: str) -> int:
    """The author's own commits: not merges, and not anything that came from main."""
    return int(sh("git", "rev-list", "--count", "--no-merges", head, *(f"^{c}" for c in excluded)).strip())


def review_scope(markers: list[dict[str, Any]], merge_base: str, base: str, head: str) -> dict[str, Any]:
    """What this round reviews.

    Round 1 reviews the whole pull request against main. A later round reviews only what the author changed since the
    head the last review saw: the diff from the replayed tree (see replay) to the head, so whatever came in by merging
    main is left out. It falls back to the whole pull request, and says why, when the last reviewed head is gone from
    the branch (force-push or rebase) or when main and the reviewed changes conflict, because then the new changes
    can't be told apart from main's. The merge gate uses the same replayed tree to decide whether a review is current.
    """
    full = {"scope": "full", "diff_from": merge_base, "since": None, "since_round": None, "why_full": None}
    full["commits"] = count_commits(head, merge_base, base)
    if not markers:
        return full
    last = markers[-1]
    since, since_round = last["head"], last["round"]
    if not is_ancestor(since, head):
        why = (
            f"round {since_round}'s commit `{since[:7]}` is no longer in the branch's history (the branch was "
            "force-pushed or rebased), so the changes since then can't be worked out"
        )
        return {**full, "why_full": why}
    tree, conflicts = replay(merge_base, since)
    code_conflicts = [path for path in conflicts if path != BUILD_LOG_PATH]
    if tree is None or code_conflicts:
        where = f" in {', '.join(f'`{p}`' for p in code_conflicts)}" if code_conflicts else ""
        why = (
            f"main, merged into the branch since round {since_round}, conflicts with the reviewed changes{where}, so "
            "the new changes can't be told apart from main's"
        )
        return {**full, "why_full": why}
    return {
        "scope": "changes",
        "diff_from": tree,
        "since": since,
        "since_round": since_round,
        "why_full": None,
        "commits": count_commits(head, since, base),
        "merged_main": int(sh("git", "rev-list", "--count", "--merges", head, f"^{since}").strip()) > 0,
        # A build log that conflicted holds conflict markers in the replayed tree; it is left out of the diff.
        "build_log_conflict": BUILD_LOG_PATH in conflicts,
    }


def plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"


def range_text(state: dict[str, Any]) -> str:
    """The range a round reviewed, for the verdict comment and the build log."""
    head = state["head"][:7]
    counts = f"{plural(state['commits'], 'commit')}, {plural(state['files'], 'file')}"
    if state["scope"] == "changes":
        return f"Reviewed {state['since'][:7]}..{head}, the changes since round {state['since_round']}, {counts}"
    return f"Reviewed {state['merge_base'][:7]}..{head}, the whole pull request, {counts}"


def fetch(pr: int, base: str) -> None:
    sh("git", "fetch", "--quiet", "origin", f"+refs/pull/{pr}/head:refs/junie-review/pr-{pr}", base)


def add_checkout(path: Path, head: str) -> None:
    remove_checkout(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    sh("git", "worktree", "add", "--quiet", "--detach", str(path), head)


def remove_checkout(path: Path) -> None:
    if path.exists():
        sh("git", "worktree", "remove", "--force", str(path), check=False)
        shutil.rmtree(path, ignore_errors=True)
    sh("git", "worktree", "prune", check=False)


def junie_binary() -> str:
    if os.environ.get("JUNIE_BIN"):
        return os.environ["JUNIE_BIN"]
    pattern = str(Path.home() / ".t3-custom/tools/junie/*/*/Applications/junie.app/Contents/MacOS/junie")
    found = sorted(glob.glob(pattern), key=os.path.getmtime)
    if found:
        return found[-1]
    on_path = shutil.which("junie")
    if not on_path:
        raise SystemExit("Junie CLI not found; set JUNIE_BIN")
    return on_path


def run_guard(checkout: Path, head: str, env: Optional[dict[str, str]] = None) -> subprocess.CompletedProcess:
    """This checkout's own guard over the head commit, never the pull request's copy of the guard."""
    add_checkout(checkout, head)
    try:
        return subprocess.run(
            guard_command(GUARD, checkout), cwd=ROOT, env=env, capture_output=True, text=True, check=False
        )
    finally:
        remove_checkout(checkout)


def guard_passes(checkout: Path, head: str) -> bool:
    return run_guard(checkout, head).returncode == 0


def junie_errors(result_file: Path) -> str:
    """The errors Junie wrote to its report. Its own output keeps only the last one, which hides a rejected key."""
    try:
        errors = json.loads(result_file.read_text()).get("errors") or []
    except (OSError, ValueError, AttributeError):
        return ""
    return "; ".join(str(error) for error in errors)[:600]


def balance_left(session_id: str) -> Optional[float]:
    """The account's credits left as Junie last reported them (it lags about one task behind)."""
    events = SESSIONS / session_id / "events.jsonl"
    if not events.exists():
        return None
    left = None
    for line in events.read_text().splitlines():
        if '"balanceLeft"' in line:
            quota = (json.loads(line).get("completion") or {}).get("quota") or {}
            if "balanceLeft" in quota:
                left = quota["balanceLeft"] / QUOTA_UNITS_PER_CREDIT
    return left


def out(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, indent=2))


# ---------------------------------------------------------------- subcommands


def scope_brief(state: dict[str, Any], excludes: str) -> str:
    """The brief's "what to review" part for this round's scope."""
    if state["scope"] == "changes":
        since, base, tree = state["since"], state["base"], state["diff_from"]
        build_log = f" ':(exclude){BUILD_LOG_PATH}'" if state["build_log_conflict"] else ""
        return (
            f"Review only what changed since round {state['since_round']}, which reviewed commit {since}. "
            "Get those changes:\n"
            f"- `git diff {tree} HEAD -- . {excludes}{build_log}`\n"
            f"  {tree[:7]} is round {state['since_round']}'s reviewed code on top of the version of main this branch "
            "now includes, so changes that came in by merging main are left out.\n"
            f"- `git log --no-merges --format='%h %s' {since}..HEAD ^{base}` lists the "
            f"{plural(state['commits'], 'new commit')}.\n"
            f"- `git diff {state['merge_base']} HEAD` is the whole pull request. Read it, or other unchanged code, "
            "only to understand how the new changes fit in. Don't review it again."
        )
    text = f"Review the whole pull request. Get the change:\n- `git diff {state['merge_base']} HEAD -- . {excludes}`"
    if state["why_full"]:
        why = f"This is a full review, not only the changes since the last round, because {state['why_full']}."
        text = f"{why}\n\n{text}"
    return text


def rereview_brief(state: dict[str, Any], last: Optional[dict[str, Any]]) -> str:
    """Round 2 and later: the last round's reply, and how to treat it."""
    if not last:
        return ""
    if state["scope"] == "changes":
        how = (
            "Don't audit unchanged code again. For each finding above, decide whether the new changes fix it; a "
            "finding in code the new changes don't touch is still open. New findings must be about the changed lines, "
            "or about how they interact with the rest of the code."
        )
    else:
        how = "Check which earlier findings still apply to the pull request, then look for new findings."
    return (
        f"Round {last['round']} (commit {last['head'][:7]}) reported:\n\n{last['body']}\n\n{how}\n\n"
        f"Start your reply with `Earlier findings:` and one line for each finding of round {last['round']}, for "
        f'example "Round {last["round"]} finding 2 - fixed" or "Round {last["round"]} finding 3 - still open". Under '
        "Findings, list every finding that is still open again in full, with its tag, then the new ones, so this "
        "reply stands on its own.\n\n"
    )


def prepare(args: argparse.Namespace) -> None:
    info = pr_info(args.pr)
    head = info["headRefOid"]
    fetch(args.pr, info["baseRefName"])
    base = sh("git", "rev-parse", f"origin/{info['baseRefName']}").strip()
    merge_base = pull_request_base(info["baseRefName"], head)
    files = changed_files(merge_base, head)
    markers = pr_markers(args.pr)
    state: dict[str, Any] = {
        "pr": args.pr,
        "title": info["title"],
        "url": info["url"],
        "head": head,
        "round": len(markers) + 1,
        "max_rounds": args.max_rounds,
    }
    folder = WORK / f"pr-{args.pr}" / f"round-{state['round']}"
    folder.mkdir(parents=True, exist_ok=True)
    state["folder"] = str(folder)

    force = args.force
    if args.comment_id:
        # Read the request from GitHub instead of trusting what the webhook said about it.
        asked = gh_json("api", f"repos/{REPO_SLUG}/issues/comments/{args.comment_id}")
        body = asked.get("body") or ""
        state["comment_id"] = args.comment_id
        if not is_request(body) or not asked.get("issue_url", "").endswith(f"/issues/{args.pr}"):
            state["status"] = "not-a-request"
            (folder / "state.json").write_text(json.dumps(state, indent=2))
            return out(state)
        force = force or "force" in body

    scope = review_scope(markers, merge_base, base, head)
    in_scope = files if scope["scope"] == "full" else changed_files(scope["diff_from"], head)
    if scope.get("build_log_conflict"):
        in_scope = [f for f in in_scope if f != BUILD_LOG_PATH]
    state.update(scope, base=base, merge_base=merge_base, files=len(in_scope))

    skip = None
    if info["state"] != "OPEN":
        skip = "closed"
    elif info.get("isCrossRepository"):
        skip = "fork"
    elif markers and markers[-1]["head"] == head:
        skip = "already-reviewed"
    elif all(is_docs(f) for f in files):
        skip = "docs-only"
    elif scope["scope"] == "changes" and all(f == BUILD_LOG_PATH for f in in_scope):
        # The merge gate counts the last review as current too, so another round would only spend credits.
        skip = "nothing-new"
    elif len(markers) >= args.max_rounds and not force:
        skip = "round-cap"
    elif not guard_passes(folder / "guard-checkout", head):
        # Junie runs on hosted models, so nothing the data guard rejects is sent to it.
        skip = "data-guard"
    if skip:
        state["status"] = skip
        state["last_verdict"] = markers[-1]["verdict"] if markers else None
        (folder / "state.json").write_text(json.dumps(state, indent=2))
        return out(state)

    if args.issue_file:
        issue = Path(args.issue_file).read_text().strip()
    else:
        issue = "No Linear issue was given. Review against the pull request description:\n\n" + (info["body"] or "")
    excludes = " ".join(f"':(exclude,glob){g}'" for g in EXCLUDED_GLOBS)
    excluded = sorted(f for f in in_scope if is_excluded(f))
    brief = render(
        BRIEF.read_text(),
        {
            "pr": args.pr,
            "title": info["title"],
            "round": state["round"],
            "max_rounds": args.max_rounds,
            "head": head,
            "scope": scope_brief(state, excludes),
            "excluded_names": ", ".join(f"`{f}`" for f in excluded) or "none in this change",
            "rereview": rereview_brief(state, markers[-1] if markers else None),
            "issue": issue,
        },
    )
    (folder / "brief.md").write_text(brief)
    state.update({"status": "ready", "brief": str(folder / "brief.md")})
    (folder / "state.json").write_text(json.dumps(state, indent=2))
    out(state)


def run(args: argparse.Namespace) -> None:
    state = json.loads(Path(args.state).read_text())
    if state["status"] != "ready":
        raise SystemExit(f"nothing to run: status is {state['status']}")
    folder = Path(state["folder"])
    checkout = folder / "checkout"
    result_file = folder / "junie.json"
    # No --trust-project: Junie then sets the checkout's .junie folder aside (config, MCP servers, skills, guidelines),
    # so a pull request can't start programs or rewrite its own review rules. The guidelines come from this checkout.
    cmd = [
        junie_binary(),
        "--skip-update-check",
        f"--ide-guidelines={GUIDELINES}",
        f"--model={args.model}",
        f"--effort={args.effort}",
        f"--max-steps={args.max_steps}",
        "--output-format=json",
        f"--json-output-file={result_file}",
        "-p",
        str(checkout),
    ]
    # On GitHub Actions the key for the chosen account is in JUNIE_API_KEY, which Junie reads itself.
    if args.account != DEFAULT_ACCOUNT and not os.environ.get("JUNIE_API_KEY"):
        token_file = TOKENS / f"{args.account}.token"
        if not token_file.exists():
            raise SystemExit(f"no Junie token for account '{args.account}' at {token_file}")
        cmd.append(f"--auth={token_file.read_text().strip()}")
    cmd.append(f"--task={Path(state['brief']).read_text()}")
    env = {k: v for k, v in os.environ.items() if k != "STL_DATA_DIR"}

    add_checkout(checkout, state["head"])
    started = dt.datetime.now(dt.timezone.utc)
    try:
        done = subprocess.run(
            cmd, cwd=checkout, env=env, capture_output=True, text=True, timeout=args.timeout, check=False
        )
    finally:
        remove_checkout(checkout)
    if done.returncode != 0 or not result_file.exists():
        tail = (done.stderr or done.stdout).strip()[-600:]
        reported = junie_errors(result_file)
        why = f"\nJunie reported: {reported}" if reported else ""
        raise SystemExit(f"Junie failed (exit {done.returncode}): {tail}{why}")

    junie = json.loads(result_file.read_text())
    text = github_links(junie.get("result") or "", str(checkout), REPO_SLUG, state["head"])
    usage = junie.get("llmUsage") or []
    result = {
        **parse_review(text),
        "text": text,
        "session": junie.get("sessionId"),
        # Missing cost is recorded as missing, never as zero.
        "credits": round(sum(u["cost"] for u in usage), 4) if usage and all("cost" in u for u in usage) else None,
        "balance_left": balance_left(junie.get("sessionId") or ""),
        "models_used": sorted({u["model"] for u in usage}),
        "model": args.model,
        "effort": args.effort,
        "account": args.account,
        "minutes": round((dt.datetime.now(dt.timezone.utc) - started).total_seconds() / 60, 1),
    }
    (folder / "result.json").write_text(json.dumps(result, indent=2))
    out(result)


REACTIONS = {"seen": "eyes", "done": "+1", "failed": "confused"}


def latest_request(pr: int) -> int:
    """The newest '/junie review' comment on the pull request."""
    pages = gh_json("api", "--paginate", "--slurp", f"repos/{REPO_SLUG}/issues/{pr}/comments?per_page=100")
    asks = [c for page in pages for c in page if is_request(c.get("body") or "")]
    if not asks:
        raise SystemExit(f"no /junie review comment on #{pr}")
    return max(asks, key=lambda c: c["created_at"])["id"]


def react(args: argparse.Namespace) -> None:
    comment_id = args.comment_id or latest_request(args.pr)
    content = REACTIONS[args.status]
    sh(
        "gh",
        "api",
        "-X",
        "POST",
        f"repos/{REPO_SLUG}/issues/comments/{comment_id}/reactions",
        "-f",
        f"content={content}",
    )
    out({"comment_id": comment_id, "reaction": content})


SKIP_NOTES = {
    "already-reviewed": "Junie already reviewed this head commit. Push a change, then comment `/junie review`.",
    "docs-only": "This pull request changes only docs, so Junie does not review it. "
    "The merge gate still runs CI and the data guard.",
    "round-cap": "This pull request has used all {max_rounds} Junie rounds. "
    "Move what is left to a Linear follow-up, or comment `/junie review force` for one more round.",
    "closed": "This pull request is closed.",
    "data-guard": "The data guard failed on this head, so it was not sent to Junie. Fix that first; the CI run "
    "shows which files.",
    "fork": "This pull request comes from a fork. Junie reviews only branches in this repository.",
    "nothing-new": "Since round {since_round} reviewed `{since:.7}`, the branch has only merged main or changed the "
    "build log, so Junie has nothing new to review. Round {since_round}'s verdict still applies, and the merge gate "
    "counts it.",
}


def record_json(record: dict[str, Any]) -> str:
    """The record as JSON that can't end the HTML comment it sits in, even if a path in it contains "-->"."""
    return json.dumps(record, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e")


def scope_note(state: dict[str, Any]) -> str:
    """The verdict comment's line saying what was reviewed, and why a later round reviewed everything again."""
    note = f"**{range_text(state)}.**"
    if state["scope"] == "changes" and state.get("merged_main"):
        note += " Changes merged in from main are left out."
    if state.get("why_full"):
        note += f" This is a full review, not only the changes since the last round, because {state['why_full']}."
    return note


def comment(args: argparse.Namespace) -> None:
    state = json.loads(Path(args.state).read_text())
    if state["status"] == "not-a-request":
        return out({"posted": False, "why": "the comment is not a /junie review request"})
    if state["status"] != "ready":
        body = "**Junie review skipped.** " + SKIP_NOTES[state["status"]].format(**state)
        record = None
    else:
        result = json.loads(Path(args.result or Path(state["folder"]) / "result.json").read_text())
        if result["verdict"] == "Unclear":
            raise SystemExit("Junie's reply does not give a valid verdict")
        who = args.who or result["account"].capitalize()
        record = {
            "head": state["head"],
            "round": state["round"],
            "scope": state["scope"],
            "diff_from": state["diff_from"],
            "since": state["since"],
            "commits": state["commits"],
            "files": state["files"],
            "range": range_text(state),
            "full_because": state["why_full"],
            "verdict": result["verdict"],
            "findings": result["findings"],
            "nits": result["nits"],
            "model": result["model"],
            "effort": result["effort"],
            "credits": result["credits"],
            "who": who,
            "session": result["session"],
            "date": dt.date.today().isoformat(),
            "via": "GitHub Actions" if os.environ.get("GITHUB_ACTIONS") == "true" else "a local run",
        }
        left = result.get("balance_left")
        left_note = f", about {left:.1f} left" if left is not None else ""
        body = (
            f"## Junie review - {result['verdict']}\n\n"
            f"Round {state['round']} of {state['max_rounds']} on `{state['head'][:7]}` - Junie CLI, {result['model']} "
            f"({result['effort']}) - {credits_text(result['credits'])}, {who}'s account{left_note}\n\n"
            f"{scope_note(state)}\n\n"
            f"{result['text'].strip()}\n\n"
            "<sub>After fixing, push and comment `/junie review`. CI and the data guard are checked by the merge gate, "
            "not by Junie.</sub>\n\n"
            f"<!-- junie-review {record_json(record)} -->\n"
        )
    body_file = Path(state["folder"]) / "comment.md"
    body_file.write_text(body)
    if not args.dry_run:
        sh("gh", "pr", "comment", str(state["pr"]), "-R", REPO_SLUG, "--body-file", str(body_file))
    out({"posted": not args.dry_run, "comment": str(body_file), "record": record})


def gate(args: argparse.Namespace) -> None:
    info = pr_info(args.pr)
    head = info["headRefOid"]
    markers = pr_markers(args.pr)
    report: dict[str, Any] = {"pr": args.pr, "head": head}

    fetch(args.pr, info["baseRefName"])
    merge_base = pull_request_base(info["baseRefName"], head)
    files = changed_files(merge_base, head)
    if all(is_docs(f) for f in files):
        report["junie"] = {"ok": True, "why": "docs-only pull request"}
    elif not markers:
        report["junie"] = {"ok": False, "why": "no Junie review yet; comment /junie review"}
    else:
        last = markers[-1]
        current, why = review_status(merge_base, last["head"], head)
        verdict = last["verdict"]
        # Earlier reviews could record a safe verdict despite findings in the review text.
        if verdict == "Safe to merge" and (last.get("findings") or PRIORITY_MARKER_RE.search(last.get("body", ""))):
            verdict = "Unclear"
            if current:
                why = "Junie's verdict conflicts with the findings in the review"
        ok = current and verdict == "Safe to merge"
        report["junie"] = {"ok": ok, "verdict": verdict, "reviewed": last["head"][:7], "why": why}

    # gh exits non-zero while checks are pending or failing, so read the JSON whatever the exit code.
    checks = json.loads(
        sh("gh", "pr", "checks", str(args.pr), "-R", REPO_SLUG, "--json", "name,bucket", check=False) or "[]"
    )
    bad = [c["name"] for c in checks if c["bucket"] not in ("pass", "skipping")]
    passed = sum(c["bucket"] == "pass" for c in checks)
    report["ci"] = {"ok": passed > 0 and not bad, "not_green": bad, "passed": passed, "checks": len(checks)}

    env = dict(os.environ)
    data = Path(env.get("STL_DATA_DIR", ROOT.parent / DATA_REPO_NAME))
    if data.exists():
        env["STL_DATA_DIR"] = str(data)
    # The PR could change its copy of the guard, and the gate runs with local credentials and the data repo, so run
    # this checkout's guard. Run the gate from an up-to-date main checkout. Series IDs are hidden from the output,
    # because an agent may read it.
    guard = run_guard(WORK / f"pr-{args.pr}" / "gate-checkout", head, env)
    output = redact_ids((guard.stdout + guard.stderr).strip()[-600:])
    report["data_guard"] = {"ok": guard.returncode == 0, "output": output}
    report["ready"] = all(report[k]["ok"] for k in ("junie", "ci", "data_guard"))
    out(report)
    sys.exit(0 if report["ready"] else 1)


def log(args: argparse.Namespace) -> None:
    existing = BUILD_LOG.read_text()
    rows = build_log_rows(args.pr, pr_markers(args.pr), existing, args.decision)
    if rows:
        BUILD_LOG.write_text(insert_rows(existing, rows))
    out({"added": rows})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("react")
    p.add_argument("--pr", type=int, required=True)
    p.add_argument("--comment-id", type=int, help="default: the newest /junie review comment")
    p.add_argument("--status", choices=sorted(REACTIONS), default="seen")
    p.set_defaults(func=react)

    p = sub.add_parser("prepare")
    p.add_argument("--pr", type=int, required=True)
    p.add_argument("--issue-file")
    p.add_argument("--max-rounds", type=int, default=2)
    p.add_argument("--force", action="store_true", help="review once more past the round cap")
    p.add_argument("--comment-id", type=int, help="the /junie review comment; force is read from its text")
    p.set_defaults(func=prepare)

    p = sub.add_parser("run")
    p.add_argument("--state", required=True)
    p.add_argument("--model", default="gpt-6.1-terra")
    p.add_argument("--effort", default="high")
    p.add_argument("--max-steps", type=int, default=60)
    p.add_argument("--account", default=DEFAULT_ACCOUNT)
    p.add_argument("--timeout", type=int, default=1800, help="seconds")
    p.set_defaults(func=run)

    p = sub.add_parser("comment")
    p.add_argument("--state", required=True)
    p.add_argument("--result")
    p.add_argument("--who", help="name shown for whose credits paid (default: the account name)")
    p.add_argument("--dry-run", action="store_true")
    p.set_defaults(func=comment)

    p = sub.add_parser("gate")
    p.add_argument("--pr", type=int, required=True)
    p.set_defaults(func=gate)

    p = sub.add_parser("log")
    p.add_argument("--pr", type=int, required=True)
    p.add_argument("--decision", default="Review recorded", help="record an explicit decision when one has been made")
    p.set_defaults(func=log)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
