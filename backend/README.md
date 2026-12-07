# Team Scouter backend

Python 3.14 + uv. Today this folder holds code from the research phase (`src/stl_research/`): the part that reads the
GRID data, and the earlier pattern engine, with its synthetic-data tests. The local data service is added here as part
of the Foundation issue (`../docs/ARCHITECTURE.md`).

```sh
uv sync
uv run pytest -q          # synthetic-data tests only, no GRID data needed
uv run ruff check .
```

Running the engine on real data needs the licensed GRID data outside this repo; see `../docs/DATA_LICENSING.md` and
`../scripts/check_golden.py`. Provenance of every copied file: `ENGINE_PROVENANCE.md`.
