# Motif Scout backend

Python 3.14 + uv. This folder holds the validated Phase 4 VALORANT motif engine (`src/stl_research/`), copied from the research
repository with its synthetic-data tests, and the local API (`src/motif_api/`).

```sh
uv sync
uv run pytest -q          # synthetic-data tests only, no GRID data needed
uv run ruff check .
```

## Local API

```sh
uv run motif-api          # http://127.0.0.1:8000, loopback only; MOTIF_API_PORT changes the port
```

Serves the scouting lenses from the local extracts under `../data/derived/` (or `STL_DERIVED_DIR`). It returns
restricted data: never deploy it, never expose it to a network, never save its responses into the repository. Endpoints
and shapes: `../docs/API_CONTRACT.md`, "Scouting lenses". Without extracts it answers `503 data_unavailable` and the
app falls back to the synthetic sample.

Running the engine on real data needs the licensed GRID data outside this repo; see `../docs/DATA_LICENSING.md` and
`../scripts/check_golden.py`. Provenance of every copied file: `ENGINE_PROVENANCE.md`.
