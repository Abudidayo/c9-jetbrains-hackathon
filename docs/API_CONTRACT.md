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

## Foundation formats: MatchTimeline and BoardDoc (v0.1.0)

**Status: proposed (D-021).** These two formats sit under the map board, playback, replay import and per-match
feedback. They are separate from the motif types above and do not change them.

The JSON Schemas in `contract/` are the single source. The frontend generates its TypeScript types from them; nobody
writes the types by hand. `backend/tests/test_contract.py` validates the fixtures against the schemas.

| Format | Schema | Sample | What it holds |
|---|---|---|---|
| MatchTimeline | `contract/match-timeline.schema.json` | `fixtures/synthetic/match-timeline.sample.json` | one played match: teams, players, rounds, positions over time, events |
| BoardDoc | `contract/board-doc.schema.json` | `fixtures/synthetic/board-doc.sample.json` | one saved board: tokens, drawings, notes |

### Rules for MatchTimeline

- **One shape for every source.** A replay file, a GRID series and the synthetic fixture all become the same document.
  `source.kind` says where it came from; no source-specific field exists anywhere else.
- **Game coordinates.** `x` and `y` are the game's own units. Only the frontend map module converts them to pixels.
- **Time.** `t_ms` is milliseconds from the round's barrier drop. Events before the barrier drops are not included.
- **Tracks.** One per player per round, as parallel arrays `t_ms`, `x`, `y` of equal length. A track ends when the
  player dies. A gap longer than twice the nominal sample interval means "position unknown", never "stood still".
- **Events.** `ability_cast`, `kill`, `plant`, `defuse`, sorted by `t_ms`. The round's end is on the round itself
  (`winner_team_id`, `end_reason`, `duration_ms`).
- **Cast positions.** An `ability_cast` carries `position_kind: "caster"`: where the caster stood. No field for a
  landing position exists, so one cannot be shown by accident (PRD 12).
- **Missing data.** A field the source cannot give is `null`, and its path is listed in `unavailable` with a reason.
  Never `0`, never a guess.
- **Synthetic flag.** `synthetic: true` only in hand-made fixtures. Importers always write `false`.

### Rules for BoardDoc

- Positions are game coordinates, so items stay in place when the view pans, zooms or flips.
- A board holds annotations only. `match_ref` names a match by id; the board never copies positions or events from it.
  An item's `pin` (round, `t_ms`, `window_ms`) ties it to a moment of that match; `pin: null` means always shown.
- Drawing `points` are flat `x, y` pairs. `arrow`, `line`, `rect` and `circle` use exactly two points.

### Data handling

A MatchTimeline made from GRID data is GRID-derived: local mode only, never committed, never in a public build
(DATA_LICENSING). A MatchTimeline made from a person's own replay file stays on that person's machine. The only
MatchTimeline in the repo is the synthetic sample, written by `scripts/make_synthetic_match.py`.

### Changing these formats

Change the schema, the fixtures and this section in one pull request, and bump `schema_version`. Additive, optional
fields are a minor bump; anything a reader could trip over is a major bump.

## Scouting lenses: local API v0.1.0

Built for the hackathon brief's utility lens (heatmaps, filters and hard counts over the licensed data). **Local mode
only**: the server binds to `127.0.0.1`, and nothing it returns may be committed, deployed or copied into a public build
(`DATA_LICENSING.md`). Run it with `uv run motif-api` from `backend/`; the Vite dev server proxies `/api` to it.

```text
GET /api/v1/health                          # {status: "ok" | "no_data", mode: "local"}
GET /api/v1/scout/teams                     # ScoutTeams: teams with the maps they have games on
GET /api/v1/scout/utility?team_id=&map=     # UtilityDataset: every cast by one team on one map
```

Schemas: `contract/scout-teams.schema.json`, `contract/utility-dataset.schema.json` (TypeScript types are generated
from them). Synthetic samples: `fixtures/synthetic/scout-teams.sample.json`, `utility-dataset.sample.json`, written by
`scripts/make_synthetic_utility.py`.

Rules:

- **The server selects, the client counts.** A `UtilityDataset` holds rows (games, rounds, casts). Every figure a lens
  shows ("23 of 38 rounds") is counted in the browser from those rows after filtering, with the denominator taken from
  `rounds[]` under the same filters. The API returns no rates, so a filtered view can never show an unfiltered number.
- **Positions are the caster's.** `position_kind` is always `"caster"` and `unavailable` lists `landing_position`. A lens
  may draw the facing (`view_x`, `view_y`); it never draws or names a landing point as observed.
- **Position source.** `"supplement"` is interpolated from movement frames around the cast and carries a facing.
  `"feed"` is the position on the cast event, which can trail the real one, and has no facing.
- **Rounds.** Only valid series and the final attempt of a replayed round. `t_ms` counts from the barrier drop and is
  null for casts in buy phase.
- **Round type** is a display definition for filtering, stated in `round_type_rule`: rounds 1 and 13 are pistol rounds;
  otherwise the team's total loadout value at the end of buy phase decides (eco below 10,000, half buy below 20,000,
  full buy from 20,000). It is not part of the validated methodology and may be tuned.
- **Ability categories** (`placeable`, `recon`, `smoke`, `stall`, `flash`, `movement`, `support`, `ultimate`, `other`)
  are display labels kept in `backend/src/motif_api/abilities.py`. The caster's agent always comes from the data.
- These lenses describe what a team did. They carry no evidence class and make no claim about distinctiveness; that
  remains the motif engine's job.

