# Motif Scout backend

Python 3.14 + uv. Today this folder holds the validated Phase 4 VALORANT motif engine (`src/stl_research/`), copied from
the research repository with its synthetic-data tests. The local FastAPI app will be added here once the API contract
(`../docs/API_CONTRACT.md`) is agreed.

```sh
uv sync
uv run pytest -q          # synthetic-data tests only, no GRID data needed
uv run ruff check .
```

Running the engine on real data needs the licensed GRID data outside this repo; see `../docs/DATA_LICENSING.md` and
`../scripts/check_golden.py`. Provenance of every copied file: `ENGINE_PROVENANCE.md`.
