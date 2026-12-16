1. [feed.py:218](service/scouter/feed.py:218) - Reversing an event removes its entire frame, including unrelated player observations. A teammate's recorded movement can disappear.
2. [feed.py:104](service/scouter/feed.py:104) - A delta-only empty ability list leaves the old inventory intact. The regression test covers only post-state.

Checks: 11 tests and Ruff passed.

Merge after fixes

PR https://github.com/Abudidayo/c9-jetbrains-hackathon/pull/24, head `f19b25e7e779dc2c3d2de9a6fbb72757197b8d72`, checks and reviews not checked.
