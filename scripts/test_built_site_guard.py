"""Run the guard on a built site, with an invented series index."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = Path(__file__).with_name("check_no_restricted_data.py")


class BuiltSiteGuardTest(unittest.TestCase):
    def check(self, files):
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / "starter" / "val" / "series.csv"
            index.parent.mkdir(parents=True)
            index.write_text("series_id\n9000001\n")
            built = Path(tmp) / "dist"
            built.mkdir()
            for name, text in files.items():
                (built / name).parent.mkdir(exist_ok=True)
                (built / name).write_text(text)
            return subprocess.run(
                [sys.executable, str(GUARD), "--built", str(built)],
                env=os.environ | {"STL_DATA_DIR": str(index.parents[1])}, capture_output=True, text=True, check=False,
            )

    def test_pages_scripts_and_pictures_pass(self):
        done = self.check({"index.html": "", "assets/app.js": "const size = 9000002", "assets/map.png": ""})
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("3 built files, with series-ID scan", done.stdout)

    def test_a_data_file_fails(self):
        for name in ("games.json", "rounds.parquet", "assets/casts.csv", "feed.jsonl.zst"):
            with self.subTest(name=name):
                done = self.check({"index.html": "", name: ""})
                self.assertEqual(done.returncode, 1)
                self.assertIn(name, done.stdout)

    def test_a_real_series_id_in_a_script_fails(self):
        done = self.check({"index.html": "", "assets/app.js": 'open("9000001")'})
        self.assertEqual(done.returncode, 1)
        self.assertIn("assets/app.js: contains 1 real GRID series ID", done.stdout)

    def test_a_missing_build_is_not_a_pass(self):
        self.assertEqual(self.check({}).returncode, 2)


if __name__ == "__main__":
    unittest.main()
