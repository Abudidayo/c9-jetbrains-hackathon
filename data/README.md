# data/ - local only, never committed

Everything in this folder except this README is git-ignored. It holds **restricted derivatives** of the licensed GRID
data and must not be committed, uploaded or shared outside the team (docs/DATA_LICENSING.md).

| Path | Produced by | Contents |
|---|---|---|
| `derived/extract/val/<table>/<series>.parquet` | `uv run --project backend stl run extract --game val --all` | rounds, positions, kills, abilities, econ, ... |
| `derived/extract/val/_manifest/<series>.json` | runner | ok / failed / excluded status per series (resume state) |
| `derived/supplement/val/casts/` | `uv run --project backend stl run supplement --game val --all` | one row per ability cast |
| `logs/` | runner | JSON-lines run logs |
| `reports/metrics/` | engine `save_metrics` | aggregate metrics; local until the public allowlist exists |

The GRID data itself lives outside this repository (`STL_DATA_DIR`, default `../stl-hackathon-2026-grid-starter`).
If you already built the extracts in the research repo, reuse them with `STL_DERIVED_DIR=<research repo>/data/derived`
instead of rebuilding.
