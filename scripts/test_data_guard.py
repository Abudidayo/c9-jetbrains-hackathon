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
        for layout in ("standard", "relative", "separate", "separate_sibling", "configured"):
            with self.subTest(layout=layout), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                main = root / "project" / "source"
                main.parent.mkdir()
                linked = root / "elsewhere" / "review"
                metadata = main.parent / "repo-meta"
                if layout in ("separate_sibling", "configured"):
                    metadata = root / "metadata" / "repo-meta"
                    metadata.parent.mkdir()
                args = [] if layout in ("standard", "relative") else ["--separate-git-dir", str(metadata)]
                env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "STL_DATA_DIR"}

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
                if layout == "separate_sibling":
                    # A nearby starter does not prove its neighbour is our main checkout.
                    (main / ".git").write_text("gitdir: ../other-metadata\n")
                    run = guard(linked)
                    self.assertEqual(run.returncode, 2, run.stdout + run.stderr)
                    self.assertIn("STL_DATA_DIR", run.stderr)
                    run = guard(linked, STL_DATA_DIR=str(index.parent.parent))
                    self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
