1. [feed.py:246](service/scouter/feed.py:246) - If a kill has no player patch, its reversal leaves a later death observation in the replay, even though the kill disappears.
2. [feed.py:82](service/scouter/feed.py:82) - A charge delta suppresses a known cast-target count; with no earlier count, the player timeline incorrectly reports it as unknown.

All 33 tests and `ruff` pass. GitHub did not provide access to the PR or linked Linear issue.

Merge after fixes
