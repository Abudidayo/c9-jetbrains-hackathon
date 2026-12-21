"""Run the guard in linked checkouts with an invented series index."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class WorktreeGuardTest(unittest.TestCase):
    def test_rejects_a_matching_id_beside_the_main_checkout(self):
        layouts = ("home_src", "home_workspace", "home_other", "standard", "relative", "separate", "separate_sibling",
                   "separate_dotgit", "separate_tree", "deep_metadata", "configured")
        for layout in layouts:
            with self.subTest(layout=layout), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                main = root / "src" / "project"
                if layout == "home_other":
                    main = root / "other sources" / "my-project"
                main.parent.mkdir()
                linked = root / "elsewhere" / "review"
                metadata = main.parent / "repo-meta"
                if layout in ("home_workspace", "home_other"):
                    linked = root / "worktrees" / "review"
                    metadata = root / "state" / "project.git"
                    metadata.parent.mkdir()
                if layout in ("separate_sibling", "separate_dotgit", "configured"):
                    metadata = root / "metadata" / (".git" if layout == "separate_dotgit" else "repo-meta")
                    metadata.parent.mkdir()
                if layout in ("separate_tree", "deep_metadata"):
                    metadata = root / "state" / "git" / "project.git"
                    if layout == "deep_metadata":
                        metadata = root / "state" / "private" / "git" / "repos" / ".git"
                    metadata.parent.mkdir(parents=True)
                if layout == "home_src":
                    metadata = root / "src" / "state" / "repo.git"
                    metadata.parent.mkdir()
                    linked = root / "src" / "worktrees" / "review"
                args = [] if layout in ("standard", "relative") else ["--separate-git-dir", str(metadata)]
                env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "STL_DATA_DIR"}

                if layout == "home_src":
                    env["HOME"] = str(root)
                if layout in ("home_workspace", "home_other"):
                    env["HOME"] = str(root)
                    # A starter belonging to another repo must not block path-only checks.
                    other = root / "unrelated"
                    (other / "stl-hackathon-2026-grid-starter" / "val").mkdir(parents=True)
                    (other / "stl-hackathon-2026-grid-starter" / "val" / "series.csv").write_text("series_id\n")
                    (other / "repo").mkdir()
                    (other / "repo" / ".git").write_text("gitdir: ../../state/other.git\n")

                def git(*args):
                    subprocess.run(["git", *args], cwd=root, env=env, capture_output=True, check=True)

                git("init", *args, str(main))
                git("-C", str(main), "-c", "user.name=Abudi", "-c",
                    "user.email=150752038+Abudidayo@users.noreply.github.com", "commit", "--allow-empty", "-m", "Test")
                git("-C", str(main), "worktree", "add", "--detach", str(linked), "HEAD")
                if layout == "configured":
                    git("-C", str(main), "config", "core.worktree", str(main))
                if layout == "relative":
                    git("-C", str(main), "config", "core.worktree", "..")
                index = main.parent / "stl-hackathon-2026-grid-starter" / "val" / "series.csv"
                index.parent.mkdir(parents=True)
                identifier = "867" + "5309"
                index.write_text(f"series_id\n{identifier}\n")

                def guard(checkout, *flags, **overrides):
                    script = checkout / "scripts" / "check_no_restricted_data.py"
                    return subprocess.run([sys.executable, str(script), *flags], cwd=checkout, env={**env, **overrides},
                                          capture_output=True, text=True)

                for checkout in (main, linked):
                    script = checkout / "scripts" / "check_no_restricted_data.py"
                    script.parent.mkdir()
                    shutil.copyfile(Path(__file__).with_name(script.name), script)
                    (checkout / "example.md").write_text(f"Invented {identifier}\n")
                    git("-C", str(checkout), "add", "--", "example.md")
                    for flags in ([], ["--all"]):
                        run = guard(checkout, *flags)
                        self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
                        self.assertIn("example.md: contains 1 real GRID series ID", run.stdout)
                # Without a starter the guard must still check paths, both in CI and before a commit.
                index.parent.parent.rename(root / "uninstalled")
                for checkout in (main, linked):
                    for flags in ([], ["--all"]):
                        clean = guard(checkout, *flags)
                        self.assertEqual(clean.returncode, 0, clean.stdout + clean.stderr)
                        self.assertIn("path rules only", clean.stdout)
                    (checkout / "blocked.jsonl").write_text("")
                    git("-C", str(checkout), "add", "--", "blocked.jsonl")
                    for flags in ([], ["--all"]):
                        blocked = guard(checkout, *flags)
                        self.assertEqual(blocked.returncode, 1, blocked.stdout + blocked.stderr)
                        self.assertIn("blocked.jsonl: data file type", blocked.stdout)
                (root / "uninstalled").rename(index.parent.parent)
                if layout in ("separate_sibling", "home_src"):
                    git("-C", str(linked), "rm", "--cached", "--", "blocked.jsonl")
                    # A nearby starter does not prove its neighbour is our main checkout.
                    (main / ".git").write_text("gitdir: ../other-metadata\n")
                    run = guard(linked)
                    self.assertEqual(run.returncode, 2, run.stdout + run.stderr)
                    self.assertIn("STL_DATA_DIR", run.stderr)
                    run = guard(linked, STL_DATA_DIR=str(index.parent.parent))
                    self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
                    self.assertIn("example.md: contains 1 real GRID series ID", run.stdout)
