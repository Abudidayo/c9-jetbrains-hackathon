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
        for layout in ("standard", "separate", "configured"):
            with self.subTest(layout=layout), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                main = root / "project" / "source"
                main.parent.mkdir()
                linked = root / "elsewhere" / "review"
                metadata = (root if layout == "configured" else main.parent) / "repo-meta"
                args = [] if layout == "standard" else ["--separate-git-dir", str(metadata)]
                env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") and k != "STL_DATA_DIR"}

                def git(*args):
                    subprocess.run(["git", *args], cwd=root, env=env, capture_output=True, check=True)

                git("init", *args, str(main))
                git("-C", str(main), "-c", "user.name=Abudi", "-c",
                    "user.email=150752038+Abudidayo@users.noreply.github.com", "commit", "--allow-empty", "-m", "Test")
                git("-C", str(main), "worktree", "add", "--detach", str(linked), "HEAD")
                if layout == "configured":
                    git("-C", str(main), "config", "core.worktree", str(main))
                index = main.parent / "stl-hackathon-2026-grid-starter" / "val" / "series.csv"
                index.parent.mkdir(parents=True)
                identifier = "867" + "5309"
                index.write_text(f"series_id\n{identifier}\n")
                script = linked / "scripts" / "check_no_restricted_data.py"
                script.parent.mkdir()
                shutil.copyfile(Path(__file__).with_name(script.name), script)
                (linked / "example.md").write_text(f"Invented {identifier}\n")
                git("-C", str(linked), "add", "--", "example.md")
                for flags in ([], ["--all"]):
                    run = subprocess.run([sys.executable, str(script), *flags], cwd=linked, env=env,
                                         capture_output=True, text=True)
                    self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
                    self.assertIn("example.md: contains 1 real GRID series ID", run.stdout)
