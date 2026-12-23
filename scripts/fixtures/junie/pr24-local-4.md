1. **P2** - [feed.py:223](service/scouter/feed.py:223): Reversing a cast also removes an independent spend of the same ability in the cast frame. The replay shows two charges until the reversal instead of one.

Both reported fixes have passing regression tests. All 20 tests and Ruff pass; the README and build-log rebase looks intact.

Merge after fixes
