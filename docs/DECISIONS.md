# Decisions

One entry per decision. Status is **Accepted** (agreed by both developers or forced by a hard constraint) or
**Proposed** (needs the other developer's agreement before code depends on it). Add new entries at the bottom.

## D-001 Category and product - Accepted

VALORANT, product Motif Scout (PRD sections 1 and 4). Decided in the research repo's `category_decision.md`, section 6,
after Abudi's ratings passed gate V2. Not to be reopened.

## D-002 Reuse the Phase 4 engine unchanged - Accepted

The research package `stl_research` (VALORANT path, ingestion, profiling) is copied into `backend/src/stl_research/`
byte for byte, except `config.py` (D-003). It keeps its name so every file can be compared with the research copy
(`backend/ENGINE_PROVENANCE.md`). The League of Legends and evaluation modules are not copied. `scripts/check_golden.py`
reproduced the Phase 4 reference exactly on 2026-11-26 (`PYTHONHASHSEED=123`): rounds 28,561, series 817; ordered
490 candidates / 154 testable / 5 Robust / 6 Promising; shuffled-order null 0 Robust.

Follow-up (Proposed): wrap the engine behind a `motif_scout` service layer instead of renaming it, so the methodology
files stay comparable with the research copy.

## D-003 All engine output goes to git-ignored `data/` - Accepted

`config.py` differs from the research copy only in its default paths: the data repo defaults to a sibling of this
repo, and derived data, logs and aggregate metrics default to `data/` at the repo root. Reason: in the research repo
`reports/metrics/` was committed; here nothing the engine writes may land in a tracked folder (DATA_LICENSING rule 3).

## D-004 Repository - Accepted

`Abudidayo/motif-scout` on GitHub, code only, MIT licence (OSI, required by the competition). Created **private** on
2026-11-26; to be made public before submission, after a final restricted-data check. Shared JetBrains project
settings (`.idea/` minus per-user files) and `.junie/` may be committed as IDE evidence once reviewed for secrets and
local paths.

## D-005 Restricted-data guard - Accepted

Pre-commit hook plus CI job running `scripts/check_no_restricted_data.py` (DATA_LICENSING, "Guard rails").

## D-006 Frontend stack - Proposed

PRD section 9: React + TypeScript + Vite + Tailwind, SVG maps, Recharts where useful, Vitest, Playwright. Not
scaffolded until both developers confirm it and the frontend owner is named.

## D-007 Backend API - Proposed

FastAPI in `backend/`, bound to `127.0.0.1` in local mode; contract in `API_CONTRACT.md` (draft). Public mode has no
API: a build step writes allowlisted aggregate JSON for static hosting.

## D-008 Coach-facing evidence labels - Proposed

Explicit one-to-one mapping from the engine's classes, never merged (PRD 8.2):

| Engine class | Coach-facing label |
|---|---|
| Robust | Validated team-specific pattern |
| Promising but uncertain | Promising pattern |
| (any class) with < 10 peer series | Recurring, not testable |
| Exploratory only | Exploratory observation |
| Not supported | Not distinctive |

"Recurring, not testable" takes precedence because the engine can never rate an untestable candidate above
Exploratory.

## D-009 Timing buckets - Proposed

Opening 0-5 s, Early > 5-20 s, Later > 20 s after the round-start reference (PRD 8.4). Facts from the engine: cast
times are `d_t_since_freeze_end`, and motifs only use casts 0-40 s after freeze end in full-buy attack rounds
(`playbook.py` docstring, `WINDOW`), so "Later" means 20-40 s. Open: confirm that GRID's freeze end equals barrier
drop before the UI says "barrier", and that the window is shown next to every motif.

Untestable candidates are recognisable in the engine output by `p is None` plus `status_note` "insufficient peer
evidence"; the engine then sets the class to Exploratory only (team rate >= 20%) or Not supported (D-008).

## D-010 Motif ranking v1 - Proposed

PRD 8.3 asks for a simple, deterministic, documented ranking. Proposal: sort motifs for a team-map lexicographically
by

1. coach-label tier (D-008): Validated, Promising, Recurring not testable, Exploratory, Not distinctive;
2. staleness state (D-018): Recently observed first, No recent evidence last;
3. number of held-out series in which the motif appears (more first);
4. held-out team rate (higher first);
5. `motif_id`, as a stable tie-break.

Lift ratio is deliberately not a key (zero or tiny peer counts inflate it). No learned weights. "Coach relevance" is
not modelled in v1; a coach can pin or dismiss a motif, which is stored with their notes and never changes the
evidence class. Each motif's response carries the values of keys 1-4 so the UI can explain its position. Tests: a
synthetic fixture with one motif per tier, tie cases, and a check that order is independent of input order.

## D-011 Observed pace moves from P0 to P1 - Proposed

PRD 7 lists observed round pace under P0, and PRD 8.5 requires thresholds agreed with Abudi on representative rounds
and "Unclassified" when the data cannot support a label. Proposal: the `PaceSummary` field ships in the first schema
and returns `unclassified` with a reason; the classifier itself is built in Sprint 2 only after the threshold review,
and is treated as P1 if that review shows the inputs are unreliable. This changes PRD scope and needs both
developers' agreement.

## D-012 No chart library in the first version - Proposed

Amends D-006. The PRD lists Recharts "where useful" and asks for minimal decorative charts. The views in P0 are a
map, an ordered sequence, a timeline and rate comparisons, all drawable in the same SVG layer as the map. Proposal:
leave Recharts out until a concrete view needs it. The rest of D-006 is unchanged.

## D-013 Date and patch filters do not recompute statistics in P0 - Proposed

`API_CONTRACT.md` leaves `date_from`, `date_to` and `patch` as "needs a recompute or must be refused". Proposal for
P0: every motif shows the fixed validation cohort it was computed on (discovery and holdout date range, patches).
Date and patch controls narrow which observations are **listed** (last seen, per-patch counts, supporting rounds in
local mode) and the response says `cohort: "fixed_validation"`; team rate, peer rate and class are never restated for
the narrowed range. Recomputed cohorts are P1 and, if built, are precomputed for a fixed set of windows at build
time, not on request.

## D-014 Map assets - Proposed

Research handoff A suggested valorant-api.com minimaps and callouts, attributed as unofficial. Whether those Riot
assets may appear in a public demo is an open licensing task (`DATA_LICENSING.md`). Proposal: use them in local mode
during development, record the source and retrieval date of each file, and prepare a self-drawn schematic outline per
map as the fallback for the public build if permission is not confirmed. The coordinate transform for each map is
verified against named callouts before any cast region is drawn, and the check is a test. Cast positions are always
labelled as cast positions (PRD 12).

## D-015 Public payload allowlist - Proposed

The public build writes only fields named in an allowlist file checked into the repo (to create:
`backend/src/motif_scout/public_schema.py` or equivalent). Rules: deny by default; a field is absent unless listed;
no series IDs, round numbers, player IDs, player positions, per-cast points or timestamps of single events; counts
and rates with denominators only; cast maps as bins with at least the organiser-confirmed minimum per cell (2 until
confirmed). `scripts/validate_public_payload.py` fails the build on any unlisted key, any cell under the minimum and
any real series ID, and passes on synthetic fixtures marked `"synthetic": true`. The allowlist changes only by pull
request with a `DATA_LICENSING.md` reference.

## D-016 Cloud9 use case - Proposed

The research repo's `reports/phase4/cloud9_demo_plan.md` rated the VALORANT Cloud9 scenario a weak pass. Its
recommended scenario, proposed here as the starting point:

1. Framing: Cloud9 staff preparing for an opponent, shown as a **historical case study** on 100 Thieves GC Icebox
   (PB-1), with its date range on screen.
2. Honesty layer: a team whose habit recurs but has no testable peer cohort, shown as "Recurring, not testable".
3. Future use: ingest a newly added series and re-run; motifs that stop recurring are flagged.

Constraints from the same document: do not present any motif as describing a current roster; the one real Cloud9
match retrospective was negative and is either shown honestly or not shown. Open question for both developers: is a
historical case study enough for the category's "data-backed tactical insight for Cloud9" requirement
(`SUBMISSION.md`), or is a Cloud9-specific view needed (for example, the same analysis run on Cloud9's own 2025
rounds, as what an opponent would see)? Only targeted validation, no new research phase (PRD 13).

## D-017 Public hosting - Proposed

Static hosting only. CI has no GRID data, so the public payload cannot be built there: it is built on a developer's
machine, validated (D-015) and uploaded with the host's CLI. The payload is never committed. Host: Vercel
(chosen by Abudi, 2026-11-27). The deployed demo must stay reachable, free and without login until judging ends
(`SUBMISSION.md`), and is taken down or stripped of GRID-derived aggregates when the Hackathon Period ends unless the
organisers say otherwise (`DATA_LICENSING.md`).

## D-018 Staleness states - Proposed

One state per motif, from PRD 8.7, computed from series dates in the data snapshot and never from today's date
alone:

| State | Rule (proposal) |
|---|---|
| Recently observed | appears in the team's most recent covered series on that map |
| Historically observed | appeared earlier, not in the most recent covered series, and too few later series to judge |
| Evidence of declining recurrence | later series exist and the motif's rate in them is clearly lower |
| No recent evidence | later series on the map exist and the motif is absent from all of them |
| Insufficient recent coverage | the snapshot has no series for the team on that map after the validation holdout |

The numeric cut-offs ("too few", "clearly lower") are to be fixed by Jessica with a regression test before the UI
shows the states. The UI always shows the last covered date next to the state; a gap in the data is reported as
missing coverage, not as a tactic that stopped.

## D-019 Sharing data, extracts and the golden reference inside the team - Proposed

Jessica clones the GRID starter repo herself under the same licence. Extracts are rebuilt on her machine
(`stl run extract`, `stl run supplement`) or copied directly between team members (licence s.4(a)); the golden
reference `phase4_playbook.json` is shared the same way. None of these goes through git, a hosted LLM or a
general-purpose cloud drive without checking the licence first. Each developer records their last identical golden
run in `TESTING.md`.

## D-020 Preserve the research repo - Proposed

The research repo is the methodological reference (PRD 15) and currently exists on one machine without version
history. Proposal: `git init` it locally with a commit of code, tests, experiments and written reports, keeping
`data/` and every GRID-derived file ignored (the aggregate metrics committed there in research practice stay local,
as in D-003), and keep one off-machine backup of the same file set. No remote that would redistribute derivatives.

## D-021 Foundation layer: map board, match playback and replay import - Proposed

Proposed by Abudi on 2026-11-27; needs Jessica's agreement. Tracked as the "Foundation" project in Linear.

The base of the web app is a map board, on which the motif explorer, the counter-prep cards and the report are built
later. It delivers:

- a 2D map editor in the browser: pan, zoom, agent and utility tokens, drawings, notes, save and export;
- playback of one match on that map, with a round picker and a time scrubber;
- import of a match into playback, first from a player's own `.vrf` replay file;
- per-match feedback as plain "k of n rounds" sentences.

Rules that come with it:

- **One frontend.** This board is the single frontend (`frontend/`). The motif explorer's map view (PRD 6.2) is this
  board, not a second one.
- **One match format.** Every source becomes a MatchTimeline (`API_CONTRACT.md`, `contract/`). A GRID series converted
  to it is GRID-derived and stays in local mode (DATA_LICENSING). The hosted site ships the synthetic sample only.
- **Played matches, not live help.** "Importing a game" means a finished match. Real-time assistance during a match
  stays out of scope (PRD 7).
- **Per-match feedback is descriptive.** One match cannot support an evidence class, so the engine classes and coach
  labels (D-008) never appear on it, and no observation is worded as team-specific, validated or causal. The Phase 4
  engine and its methodology are unchanged.
- **Cast positions only.** The format has a caster position and no landing position (PRD 12).
- **Replay files stay with their owner.** A `.vrf` is never committed and, if parsing runs in the browser, never
  leaves the machine. `*.vrf` is git-ignored.
- **Reused code** is MIT or Apache-2.0 only, listed in `THIRD_PARTY_NOTICES.md`. AGPL, GPL and unlicensed projects are
  read for ideas, never copied.
- **Stack:** Vite, React, TypeScript, react-konva. This settles the frontend part of D-006 if accepted.

Open risk: the `.vrf` format is not documented by Riot; community parsers reverse-engineered it, and Riot's Terms of
Service forbid reverse engineering. The question to the organisers is in `DATA_LICENSING.md`. Until it is answered,
replay import is built but is not the headline of the submission, and the board, the synthetic sample and the GRID
path do not depend on it.

Effect on the PRD: adds a product area under 6.2 and a P0 item "map board and match playback". It removes nothing.
The PRD is updated when this entry is accepted.

## D-022 MVP shape: one map workspace with three scouting lenses - Proposed

Proposed by Abudi on 2026-11-30 after reading the official Category 1 brief. Needs Jessica's agreement, because it
reorders the PRD's P0 list and starts the local API (D-007).

**What the brief asks for.** A scouting tool that turns match data into visual, instantly readable insights: heatmaps,
simple filters and hard numbers, with the sample size behind every claim. Its two example insights are a utility
placement statement ("most often (60%) uses their Sentinel utility at Point (X, Y)") and an Operator positioning
statement with a time window. Placeable utility has priority, then recon, smokes, stall and flashes.

**Decision.** The MVP is one map workspace with one shared filter bar and three lenses:

| Lens | Answers | Source |
|---|---|---|
| Utility | where a team casts each ability from, how often, when in the round | cast position, facing and time on every cast |
| Operator | who holds the Operator or Odin, how often, where they set up and when | loadout at the end of buy phase, kill weapon, sampled positions, pick-up and drop events |
| Patterns | which ordered sequences are distinctive to this team and persist | the Phase 4 engine, unchanged (D-002) |

Shared by all three: filters (team, map, side, player, agent, ability or weapon, round type, time window), the count
and sample size beside every claim, a path from every claim to the rounds behind it, and notes and export on the
board (D-021). The Patterns lens stays the differentiator; the Utility lens is what meets the judging requirement, so
it is built first.

**Build order.** Utility lens, Operator lens, Patterns lens wired in, self-scouting (the same analysis with Cloud9
selected) and the Cloud9 insight for the demo, then jumping to the VOD moment and coach-written responses. Each step
is demonstrable alone; time pressure cuts from the end.

**Rules that keep it honest.**

- The lenses describe what a team did. Only the Patterns lens carries an evidence class (D-008). A utility or Operator
  count is never called distinctive or validated.
- The server selects rows and the client counts, so a filtered view cannot show an unfiltered number
  (`API_CONTRACT.md`, "Scouting lenses"). No percentage is shown under five eligible rounds.
- The denominator for an ability is the rounds of games in which that ability's agent was played.
- Positions are where the caster stood; the facing may be drawn. A landing point is never drawn as observed. If
  estimated placements are added later (the brief allows inference and does not require exact reconstruction), they
  are drawn differently and labelled "estimated", under a new entry.
- No generated counter-strategies and no outcome claims. The coach writes the response; the tool may list rounds as
  evidence.
- Round type (pistol, eco, half buy, full buy) and ability categories are display definitions for filtering, not
  methodology. They are stated in the API response and may be tuned without a golden run.
- Local mode only for real data (D-003, PRD 10). The public build runs on the synthetic sample until the organisers
  answer what aggregates may be shown.

Effect on the PRD: section 7's P0 list is replaced by the build order above; opponent overview, motif explorer and
counter-prep become views inside the lenses. Round pace, the staleness timeline and counter-prep cards move to P1. The
PRD is updated when this entry is accepted.

Open: the definition of an aggressive versus a passive Operator angle per map (needs Abudi); how many Cloud9 games
the data holds; whether the event clock times line up with broadcast VODs well enough to jump to a moment.
