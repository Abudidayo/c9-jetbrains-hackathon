# Engine provenance

`src/stl_research/` is a copy of the research repository's package of the same name, taken on 2026-11-26 after
Phase 4 (research repo has no commits yet, so files are identified by SHA-256). Only the VALORANT path and the
ingestion it needs were copied; `league/` and `evaluation/` stay in the research repo.

Rule: any change to a file marked *identical* is an analytical change and needs a DECISIONS entry, a regression
test and a passing `scripts/check_golden.py` run (docs/TESTING.md).

| File | Status | SHA-256 (this repo) |
|---|---|---|
| `__init__.py` | identical | `37995cd7fb6bbbb0…` |
| `cli.py` | identical | `798b97c0722004d1…` |
| `config.py` | changed (D-003: default paths) | `9ad4220d9abecb02…` |
| `discovery/__init__.py` | identical | `f3bc2f2145a934fa…` |
| `discovery/schema.py` | identical | `9d4be074888ecfa7…` |
| `discovery/tasks.py` | identical | `34e4873f632d4a3d…` |
| `ingestion/__init__.py` | identical | `baa37065814cb945…` |
| `ingestion/catalog.py` | identical | `b1f787f1e5c37e22…` |
| `ingestion/reader.py` | identical | `1d568295d4406cce…` |
| `profiling/__init__.py` | identical | `ae9875b08d1376ef…` |
| `profiling/db.py` | identical | `4a007e6c0172781c…` |
| `profiling/extract.py` | identical | `64b4e01dc8459f30…` |
| `profiling/quality.py` | identical | `ba61d6ee5b124da2…` |
| `profiling/runner.py` | identical | `48c6d09e940006c8…` |
| `py.typed` | identical | `e3b0c44298fc1c14…` |
| `valorant/__init__.py` | identical | `8ed8fa508f55dad1…` |
| `valorant/coverage.py` | identical | `da84fdefabc9e08b…` |
| `valorant/experiments.py` | identical | `eff326bf18326c21…` |
| `valorant/playbook.py` | identical | `9ad0dffa4d0e402c…` |
| `valorant/playbook_v2.py` | identical | `d7ade94ea4353454…` |
| `valorant/site_v2.py` | identical | `5e28b69954fa0590…` |
| `valorant/supplement.py` | identical | `1744b92459fefdbe…` |

Tests: `tests/conftest.py`, `tests/test_pipeline.py` and `tests/test_site_v2_leakage.py` are identical copies;
`tests/test_engine_regression.py` holds the VALORANT tests from the research repo's `test_phase3.py` and
`test_phase4.py`, bodies unchanged.
