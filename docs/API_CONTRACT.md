# API contract - DRAFT

**Status: proposed, not frozen.** Owner per PRD 14: Jessica (backend, evidence schema). Freeze it before frontend and
backend work diverge; after that, changes go through a pull request that updates this file, the FastAPI models and the
generated TypeScript types together.

## Endpoints (local mode, `127.0.0.1` only)

```text
GET /api/v1/teams
GET /api/v1/maps
GET /api/v1/coverage
GET /api/v1/overview?team_id=&map_id=
GET /api/v1/motifs?team_id=&map_id=&...filters
GET /api/v1/motifs/{motif_id}
GET /api/v1/motifs/{motif_id}/timeline
GET /api/v1/motifs/{motif_id}/rounds        # local mode only; absent from public builds
```

Public mode serves the same shapes (minus `rounds`) as static JSON files produced by the public build.

## Filters and what the engine can support

| Filter | Supported by the Phase 4 engine? | Kind |
|---|---|---|
| `team_id`, `map_id` | yes, motifs are per team-map | selects precomputed results |
| `evidence_class` | yes | display filter |
| `composition`, `ability` | patterns carry agents and abilities | display filter |
| `side` | attack only today (engine scope) | fixed: `attack` |
| `timing_bucket` | derivable from cast times (D-009) | display filter |
| `date_from`, `date_to`, `patch` | **changes the cohort**: needs a recompute or must be refused | recomputed cohort |
| `pace` | not in the engine; needs the pace classifier (PRD 8.5) | display filter, later |

Each response states `cohort: "fixed_validation" | "recomputed"` so a filtered view never shows the validation
statistics as if they were computed for the filtered data.

## Shared rules for every type

- `schema_version`, `data_snapshot` (data repo date and engine version) and `provenance` on every top-level response.
- Stable `motif_id`: hash of (team_id, map_id, family, pattern tokens), independent of run order.
- Counts carry their denominators (`k`, `n`, unit: rounds or series).
- Missing values are `null` plus a reason in `unavailable`; never `0`.
- Engine class (`Robust`, `Promising but uncertain`, `Exploratory only`, `Not supported`) and coach label (D-008) are
  separate fields.

## Types to define

Team, Map, DatasetCoverage, MotifSummary, MotifDetail, UtilitySequence, CastRegion, EvidenceClassification,
PeerComparison, TemporalValidation, TimingSummary, PaceSummary, OutcomeSummary, DataQuality, Staleness, CoachNote,
CounterPrepCard, ScoutingReport (PRD 11). Two schemas: `local` (all fields) and `public` (allowlist only; no rounds,
player positions or per-cast points unless the organisers approve, see DATA_LICENSING).
