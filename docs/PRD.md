<!-- Source of truth for product scope. Verbatim copy of "Motif Scout - Official Product Development Handoff v1.0" (Jessica, received 2026-11-26). Change it only by agreement; record the change in docs/DECISIONS.md. -->

# Motif Scout — Official Product Development Handoff v1.0

**Project:** Cloud9 × JetBrains Sky's The Limit Hackathon 2026/27  
**Category:** VALORANT Tactical Scouting  
**Status:** Category locked — begin product development  
**Team:** Jessica & Abudi  
**Official deadline:** 12 January 2027, 11:00 AM PT  
**Internal submission target:** 10 January 2027

---

## 1. Project Context

We have completed four phases of research, data auditing, statistical validation, competitive analysis and human tactical review.

The final category decision is VALORANT.

We are no longer deciding between VALORANT and League of Legends. Do not reopen the category decision or initiate another general research phase.

The selected product is:

**Motif Scout — Evidence-gated Tactical Intelligence for Professional VALORANT Teams**

Working tagline:

**Discover the pattern. Verify the evidence. Prepare the counter.**

Our objective is to win first place in the VALORANT category by building a differentiated, reliable, polished and practically valuable coaching product.

Our product philosophy is:

**Build for every professional team. Demonstrate concrete value to Cloud9.**

Cloud9 is an important demonstration use case, not the exclusive target customer.

---

## 2. Existing Research and Source of Truth

Before implementing anything, inspect the existing research repository and the latest versions of:

- `reports/phase4/category_decision.md`
- `reports/phase4/product_development_handoff.md` — Handoff A
- `reports/phase4/abudi_product_answers.md`
- `reports/phase4/human_review_ratings.json`
- `reports/phase4/valorant_playbook_validation.md`
- `reports/phase4/final_competitor_check.md`
- `reports/phase4/cloud9_demo_plan.md`
- `AUDIT_LOG.md`
- Existing analytical code, tests and aggregate metrics.

The latest Handoff A, including section A1b, supersedes older product requirements.

This development handoff consolidates those requirements and introduces proposed implementation decisions.

If a discrepancy exists between an old research document and the final category decision, follow the final decision.

If a discrepancy concerns the empirical research results, inspect the actual code and validated metrics rather than guessing.

Do not fabricate missing files, results or human feedback.

---

## 3. Validated Research Findings

The product must preserve the distinctions established during Phase 4.

### Statistical Findings

- Five Robust ordered utility patterns were identified.
- These represent two independent recurring tactical routines:
  - 100 Thieves GC on Icebox.
  - Karmine Corp GC on Haven.
- Six additional patterns were classified as Promising.
- Many candidate patterns cannot be tested adequately because comparable peer cohorts are unavailable.
- KRÜ's previously identified patterns remain Exploratory.
- Ordered utility sequences demonstrated greater team-specific information than individual abilities or unordered combinations under the tested methodology.
- The shuffled-order control produced zero Robust patterns.

These findings are limited to the available dataset and experimental conditions.

Do not describe all recurring patterns as validated team-specific tactics.

### Human Tactical Validation

Abudi's ratings:

| Card | Rating | Statistical class |
|---|---:|---|
| PB-1 | 4/4 | Robust |
| PB-2 | 3/4 | Exploratory |
| PB-3 | 3/4 | Promising |
| PB-4 | 2/4 | Exploratory |
| PB-6 | 4/4 | Robust |

Three of the four original decision cards passed the human tactical-value threshold.

Gate V2 passed.

PB-6 provides additional support but was not counted in the original category decision.

Human ratings demonstrate perceived tactical usefulness. They do not change statistical classification or establish causal relationships.

Abudi saw an AI pre-read before giving his ratings, so the human review was not fully blinded.

Preserve this disclosure in research documentation.

---

## 4. Product Definition

### Target Users

- Professional VALORANT coaches.
- Assistant coaches.
- Esports analysts.
- Game Changers coaching staff.

### Coaching Problem

Professional teams spend substantial time reviewing match VODs to discover repeated opponent behaviours.

Existing scouting tools can show historical utility usage, recurring setups and supporting rounds.

However, a recurring setup is not necessarily:

- Unique to the opponent.
- Different from a standard agent-composition default.
- Still relevant in recent matches.
- Statistically well supported.
- Worth prioritising during preparation.

Motif Scout addresses this distinction.

### Core Innovation

Automatically discover ordered multi-agent utility sequences, assess whether they are distinctive to the selected team, evaluate persistence in later matches, and present the supporting evidence in a coach-facing preparation workflow.

### Main Differentiators

1. Composition-matched peer comparison.
2. Held-out temporal persistence testing.
3. Ordered utility sequence analysis.
4. Explicit evidence classifications.
5. Recency and staleness indicators.
6. Automatically surfaced priority insights.
7. Map-first tactical exploration.
8. Counter-preparation workspace.

The product should prioritise decisions and useful discoveries rather than the volume of available statistics.

### Core UX Principle

Abudi explicitly requested:

> insights popping out and making notes and wahtnot

A coach should not need to explore dozens of graphs manually to discover useful information.

The system should surface the most relevant findings automatically, while the coach remains responsible for tactical interpretation and preparation decisions.

---

## 5. Product Workflow

The primary user journey is:

1. Select an opponent.
2. Select a map and relevant historical period.
3. Automatically receive prioritised tactical findings.
4. Open a motif.
5. Inspect the map, timing and utility sequence.
6. Understand its recurrence, peer baseline and evidence quality.
7. Inspect round context and supporting or counterexample rounds where permitted.
8. Add observations and preparation notes.
9. Create a counter-preparation card.
10. Export a scouting report.

The first complete implementation must support this workflow end to end.

Do not prioritise secondary dashboards before this workflow works.

---

## 6. MVP Product Areas

The following are logical product areas. They do not necessarily require four separate routes or pages.

### 6.1 Opponent Overview

The initial view should contain:

- Opponent selector.
- Map selector.
- Date range.
- Patch filter.
- Agent composition filter.
- Utility combination filter.
- Data coverage summary.
- Automatically surfaced priority insights.
- Evidence classifications.
- Recency indicators.

The most useful motifs should appear first.

Provide a meaningful empty state when evidence is insufficient.

Do not fill an empty result with unsupported AI-generated insights.

### 6.2 Motif Explorer

The primary analytical view.

Requirements:

- Map-first layout.
- Clearly labelled utility cast regions.
- Ordered utility sequence.
- Relevant agents and abilities.
- Cast timing.
- Observed round pace.
- Team recurrence rate.
- Matched peer recurrence rate.
- Peer cohort level and size.
- Discovery and holdout sample sizes.
- Number of supporting series.
- Order consistency.
- Evidence classification.
- Data-quality indicators.
- Recency and persistence.
- Supporting rounds and counterexample rounds in permitted local mode.
- Descriptive round context and outcomes.

Do not require the coach to understand statistical terminology to interpret the card.

Provide expandable methodology details for technically interested users.

### 6.3 Counter-prep Workspace

For each selected motif, provide:

- Observed opponent behaviour.
- Relevant map and utility combination.
- Cast timing.
- Observed pace.
- Historical plant-site or outcome breakdown, where available.
- Supporting evidence.
- Rounds to investigate in permitted local mode.
- Coach-authored observations.
- Coach-authored counter-preparation notes.
- Preparation checklist.

The product helps a coach prepare a response.

It does not automatically assert that a particular counter-strategy will succeed.

Abudi confirmed that this lighter counter-preparation workflow covers the intended value of his original simulation suggestion.

### 6.4 Scouting Report

Allow the coach to:

- Select useful motifs.
- Include supporting aggregate evidence.
- Include evidence classifications.
- Include coach notes.
- Include preparation tasks.
- Export a Markdown scouting report.

Export behaviour must respect data licensing.

Public-mode reports must not contain restricted match excerpts.

PDF export is optional and must not delay core delivery.

---

## 7. MVP Scope and Priorities

### P0 — Required for the competitive MVP

- Opponent and map selection.
- Patch, composition and utility filters.
- Automated motif discovery.
- Automatic priority insight ranking.
- Evidence classification.
- Matched peer comparison.
- Held-out persistence.
- Map-first motif visualisation.
- Utility timeline.
- Cast timing classification.
- Observed round pace.
- Round context.
- Basic staleness indicator.
- Coach notes.
- Counter-prep cards.
- Markdown scouting report export.
- Data coverage and uncertainty indicators.
- Concrete Cloud9 use case.
- Licence-compliant public demonstration.
- Local analytical mode.
- Analytical and application tests.

### P1 — Implement after P0 works

- Advanced staleness timeline.
- Patch and roster change markers.
- VOD navigation helpers.
- More advanced motif filtering.
- Expanded outcome breakdowns.
- Additional usability improvements.
- Performance optimisation.

### P2 — Optional, subject to remaining time

- Operator profiling panel, provided official mandatory requirements are already satisfied.
- Two-team comparison.
- Compatible scrim data import, subject to licensing and available schema.
- PDF export.

### Explicitly Out of Scope

- Exact utility landing-point reconstruction.
- Projectile trajectory reconstruction.
- Complete tactical playbook reconstruction.
- Live-match assistance.
- Real-time opponent prediction.
- Enemy visibility reconstruction.
- Automated causal counter-strategy recommendations.
- Counter-attack simulation.
- Full 3D replay.
- Generic AI chatbot.
- Unnecessary infrastructure or additional databases.

Do not add an LLM merely to make the application appear AI-powered.

The validated analytical engine is the primary intelligence component.

---

## 8. Analytical Requirements

### 8.1 Preserve the Validated Engine

Reuse the existing Phase 4 analytical implementation, particularly `playbook_v2` and its supporting functions.

Preserve:

- Sequence pattern definitions.
- Peer cohort selection.
- Composition matching.
- Cluster-adjusted statistical tests.
- Multiple-testing corrections.
- Held-out validation.
- Directionality and order consistency.
- Shuffled-order controls.
- Existing uncertainty treatment.
- Existing evidence classifications.

Do not silently modify the statistical methodology to generate more Robust results.

Any analytical change must:

1. Be documented.
2. Have a justified purpose.
3. Include regression tests.
4. Be compared against the Phase 4 reference outputs.

### 8.2 Evidence Classifications

Preserve the original statistical classes internally:

- Robust.
- Promising.
- Exploratory.
- Insufficient or untestable evidence, as applicable to the original implementation.

The coach-facing interface may use clearer language, such as:

- Validated team-specific pattern.
- Promising pattern.
- Recurring, not testable.
- Exploratory observation.
- Not distinctive.

However, the mapping must be explicit.

Do not merge statistically different classes into a misleading single confidence category.

Do not show a precise confidence percentage unless it has a valid statistical definition.

### 8.3 Automatic Motif Ranking

Prioritise findings using transparent criteria.

Consider:

- Evidence classification.
- Recurrence.
- Team-versus-peer distinction.
- Independent supporting series.
- Recency.
- Sample size.
- Data quality.
- Coach relevance.

Avoid ranking solely by lift ratios because small or zero peer counts can create misleadingly large values.

Start with a simple deterministic ranking rather than an opaque ML ranking model.

The ranking methodology is a new implementation decision and must be documented and tested.

### 8.4 Utility Timing

Distinguish cast timing from tactical intent.

Proposed initial time buckets relative to barrier drop or a verified equivalent round-start reference:

- Opening: 0–5 seconds.
- Early: after 5 seconds to 20 seconds.
- Later: after 20 seconds.

These are provisional UI categories, not established VALORANT tactical definitions.

Preserve exact available relative timing where licensing permits.

Validate timestamp semantics before implementing.

Do not label an early cast as a spawn lineup unless spatial evidence supports that description.

### 8.5 Observed Round Pace

Abudi explained that the distinction between fast executes and defaults depends on what happens after the utility is used.

Do not equate:

- First kill with first contact.
- Early utility with a rush.
- Early spike plant with a fast execute.
- Missing plant with a slow round.

Implement a separate observed-pace classification using available evidence.

Initial categories:

- Fast.
- Slow or prolonged.
- Unclassified.

Potential inputs:

- First engagement proxy, if reliable.
- First-kill timing.
- Plant timing.
- Player progression.
- Subsequent utility events.
- Relevant site-entry proxies, if supported.

Use only available and validated inputs.

If the data does not support a reliable distinction, return Unclassified.

Agree on the final thresholds with Abudi using representative historical rounds.

For historical analysis, clearly distinguish features describing the completed round from information available at the time of the original utility cast.

### 8.6 Round Context

Where available, include:

- Side.
- Economy.
- Score.
- Previous round result.
- Agent composition.
- Relevant historical events.
- Plant site.
- Round result.

Present these descriptively.

Do not imply that a utility sequence caused a plant, kill or round win.

### 8.7 Recency and Staleness

Every motif should expose:

- Last observed date or series.
- Relevant patch range.
- Later recurrence.
- Available recent sample size.
- Known roster changes, where verified.

Distinguish:

- Recently observed.
- Historically observed.
- No recent evidence.
- Insufficient recent coverage.
- Evidence of declining recurrence.

Do not interpret missing newer data as proof that a tactic has stopped being used.

Do not describe historical Game Changers routines as current tactics without supporting recent evidence.

---

## 9. Proposed Technical Architecture

Reuse the existing data and analytical infrastructure.

### Data Flow

```text
Restricted GRID Starter Dataset
              |
              v
Existing streaming ingestion
              |
              v
Local derived Parquet files
              |
              v
DuckDB analytical storage
              |
              v
Validated playbook_v2 engine
              |
              v
Product evidence and presentation layer
         /                   \
        v                     v
Local FastAPI mode       Public-safe aggregate build
        |                     |
        v                     v
Local frontend           Static public frontend
```

### Proposed Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React + TypeScript + Vite |
| Styling | Tailwind CSS |
| Map rendering | SVG |
| Charts | Recharts, where useful |
| Backend | Python + FastAPI |
| Analytical storage | DuckDB + Parquet |
| Data ingestion | Existing streaming implementation |
| Analytical engine | Existing `playbook_v2` |
| Backend tests | pytest |
| Frontend tests | Vitest |
| End-to-end tests | Playwright |
| Public hosting | Static hosting, potentially Vercel |
| Development environment | Eligible JetBrains IDE |
| Version control | GitHub |

React, TypeScript, Vite, Tailwind, Recharts, Vitest and Playwright are proposed implementation choices. Confirm compatibility with the existing environment and team preferences before finalising them.

Do not change the existing working analytical stack unnecessarily.

### Infrastructure Principles

- No additional database server unless a demonstrated requirement emerges.
- No vector database.
- No Kubernetes.
- No mandatory cloud backend.
- No third-party AI processing of restricted GRID data.
- No authentication system unless needed for a concrete MVP requirement.
- Prefer browser-local persistence for coach notes and draft reports.

---

## 10. Local Mode vs Public Mode

Data licensing is a critical architectural requirement.

### Local Mode

Designed for authorised users running the application locally with the permitted GRID dataset.

May support:

- Full permitted analytical data.
- Supporting round lists.
- Counterexample round lists.
- Individual cast observations.
- Detailed contextual exploration.
- Local report generation.

Access remains subject to the GRID licence.

Bind local-only services appropriately and do not expose them to a public network by default.

### Public Mode

Designed for the public hackathon demonstration.

Must use only explicitly permitted aggregate information.

Requirements:

- Separate public-safe build process.
- Explicit allowlist of permitted fields.
- No raw GRID data.
- No restricted derivative tables.
- No individual player-position records.
- No restricted round-level excerpts without organiser permission.
- No public access to the local analytical API.
- No restricted data hidden inside frontend bundles, network responses or static assets.
- No restricted data included in browser storage or logs.

Do not implement public-mode security by hiding interface elements with CSS or frontend flags.

Restricted information must be absent from the public data payload itself.

For binned cast visualisations, follow the organiser-approved aggregation conditions.

If permission for round-level excerpts is not obtained, public mode must remain aggregate-only.

Keep the public build safe by default.

### Licensing Tasks

Before public deployment:

- Re-read current GRID licence.
- Verify organiser clarifications.
- Ask about permitted per-round excerpts.
- Verify public aggregate export conditions.
- Verify any minimum aggregation thresholds.
- Verify map asset permissions.
- Verify permitted use period and post-hackathon handling.
- Document decisions and supporting sources.

The earlier research identified an organiser clarification allowing aggregate statistics in a hosted demo. Treat its exact conditions as controlling; do not generalise permission beyond its documented scope.

Never commit restricted raw or derived data to either a public or private repository.

---

## 11. Proposed API Contract

Define and freeze the shared API contract before frontend and backend implementation diverge.

Suggested endpoints:

```text
GET /api/v1/teams
GET /api/v1/maps
GET /api/v1/coverage
GET /api/v1/overview
GET /api/v1/motifs
GET /api/v1/motifs/{motif_id}
GET /api/v1/motifs/{motif_id}/timeline
GET /api/v1/motifs/{motif_id}/rounds
```

The rounds endpoint is restricted to permitted local mode.

Suggested filters:

```text
team_id
map_id
date_from
date_to
patch
side
composition
ability
evidence_class
timing_bucket
pace
```

Confirm which filters can be correctly supported by the existing engine.

Changing a filter must not present a previously calculated statistical result as if it were recalculated for the newly selected cohort.

Where necessary, distinguish:

- Fixed validation cohort.
- Display filter.
- Recomputed analytical cohort.

### Proposed Shared Data Types

Define types for:

- Team.
- Map.
- DatasetCoverage.
- MotifSummary.
- MotifDetail.
- UtilitySequence.
- CastRegion.
- EvidenceClassification.
- PeerComparison.
- TemporalValidation.
- TimingSummary.
- PaceSummary.
- OutcomeSummary.
- DataQuality.
- Staleness.
- CoachNote.
- CounterPrepCard.
- ScoutingReport.

Create separate public and local data schemas.

Include:

- Schema version.
- Stable motif identifiers.
- Data snapshot information.
- Metric definitions.
- Nullable fields.
- Explicit unavailable states.
- Provenance.
- Sample-size denominators.

Do not represent missing data as zero.

Use FastAPI OpenAPI definitions and generate or maintain corresponding TypeScript types.

The frontend and backend agents must consume the same contract.

Use synthetic fixtures for shared UI and API development where raw or restricted data cannot be exchanged.

---

## 12. UI and Design Direction

The interface should feel like a professional esports intelligence product rather than a generic hackathon dashboard.

Suggested design principles:

- Dark, restrained analytical interface.
- High-contrast typography.
- Clear information hierarchy.
- Map-first tactical exploration.
- Evidence labels that remain understandable without colour.
- Compact comparison cards.
- Minimal decorative charts.
- Strong visual distinction between validated and exploratory evidence.
- Immediate access to coach notes.
- Clear empty and insufficient-data states.

The working product name is Motif Scout.

Branding remains provisional.

Do not spend substantial time on logos, animated backgrounds or cosmetic features before the analytical workflow works.

Use legally permitted map assets and verify coordinate transforms.

Never draw cast positions as confirmed landing positions.

Never render fabricated tactical trajectories.

---

## 13. Cloud9 Use Case

A concrete, data-backed Cloud9 application is a mandatory acceptance criterion.

The main analytical demonstration can use:

- PB-1: 100 Thieves GC on Icebox.
- PB-6: Karmine Corp GC on Haven.

Both received strong human tactical ratings and are supported by Robust statistical findings.

However, these examples alone do not establish concrete value to Cloud9.

The final product must additionally demonstrate a credible Cloud9 preparation scenario.

Possible approaches:

- A historical Cloud9 opponent-preparation case.
- Analysis of an appropriately relevant opponent.
- A clearly labelled retrospective scouting workflow.
- Another data-backed Cloud9 application supported by the available evidence.

Do not claim that Cloud9 currently faces a particular opponent without verification.

Do not represent historical information as current intelligence.

Do not assume a generic statement such as "Cloud9 could use this tool" is sufficient for the competition requirement.

Treat Cloud9 demonstration quality as an unresolved product risk and resolve it early in development.

Do not restart broad research to solve it. Perform only the targeted validation necessary for the demonstration.

---

## 14. Team Collaboration

### Confirmed Responsibilities

Jessica:

- Data engineering.
- Analytical engine integration.
- Statistical validation.
- Data quality.
- Backend architecture and API.
- Evidence schema.
- Reproducibility.
- Analytical testing.

Abudi:

- VALORANT domain expertise.
- Tactical interpretation.
- Coaching workflow requirements.
- Map visualisation requirements.
- Counter-prep workflow.
- Domain validation.
- Usability evaluation.
- Demo narrative.

### Engineering Ownership

Abudi's engineering specialisation has not yet been confirmed.

Do not assume he owns the entire frontend.

Before parallel feature development:

- Confirm both developers' engineering responsibilities.
- Assign a single owner to each major component.
- Agree on the API contract.
- Agree on repository conventions.
- Agree on integration checkpoints.

### Multiple Coding Agents

Both coding agents must follow the same architecture and product specification.

They must not independently:

- Redesign the analytical engine.
- Change evidence classification.
- Introduce incompatible API schemas.
- Select different frontend frameworks.
- Duplicate data ingestion.
- Create competing implementations of the same component.
- Change licensing boundaries.

Use shared documentation and pull requests to communicate decisions.

Proposed coordination files:

```text
AGENTS.md
docs/PRD.md
docs/ARCHITECTURE.md
docs/API_CONTRACT.md
docs/DATA_LICENSING.md
docs/DECISIONS.md
docs/DEVELOPMENT_PLAN.md
docs/TESTING.md
```

Record ownership and architectural decisions.

Use small, reviewable changes and integrate frequently.

---

## 15. Suggested Repository Structure

Inspect the current environment before creating a new repository or reorganising files.

If the product repository has not yet been created, agree on a code-only repository shared by both developers.

Suggested structure:

```text
motif-scout/
├── AGENTS.md
├── README.md
├── LICENSE
├── .gitignore
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── API_CONTRACT.md
│   ├── DATA_LICENSING.md
│   ├── DECISIONS.md
│   └── DEVELOPMENT_PLAN.md
├── backend/
│   ├── app/
│   ├── analytics/
│   ├── ingestion/
│   ├── schemas/
│   └── tests/
├── frontend/
│   ├── src/
│   └── tests/
├── scripts/
│   ├── build_local_data.py
│   ├── build_public_demo.py
│   └── validate_public_payload.py
├── fixtures/
│   └── synthetic/
└── data/
    └── README.md
```

Adapt this structure to preserve useful existing research modules.

Do not copy the entire research repository into the production repository without checking its contents and licence implications.

Restricted data, derived files, generated databases and local configuration must remain excluded.

Preserve the original research repository as the methodological reference.

---

## 16. Testing and Acceptance Criteria

### Analytical Correctness

- Existing Phase 4 tests continue to pass.
- Golden aggregate metrics are reproduced.
- Five Robust patterns are reproduced under the original validated configuration.
- Shuffled-order control continues to yield zero Robust patterns.
- Results are deterministic across equivalent runs.
- No Exploratory pattern is displayed as validated.
- No data leakage is introduced by product filters.

### Data Reliability

- Coverage is visible.
- Denominators are shown.
- Sampling-frequency limitations are preserved.
- Missing data is not represented as zero.
- Insufficient peer evidence is explicit.
- Historical observations are not misrepresented as current.

### Application Testing

- API contract tests.
- Frontend component tests.
- Synthetic fixture tests.
- Filter correctness tests.
- Empty-state tests.
- Coach-note persistence tests.
- Report export tests.
- End-to-end workflow tests.

### Licensing Tests

- Public payload allowlist validation.
- Public build inspection.
- Restricted file exclusion.
- No restricted local endpoints exposed publicly.
- No accidental dataset commits.

### Human Evaluation

- Abudi can identify a relevant motif and its supporting evidence for a selected opponent.
- Target workflow completion time: under five minutes, subject to a fair usability test.
- At least one additional VALORANT player can complete the primary workflow without assistance.
- Record feedback and distinguish measured results from estimates.

Do not claim a measured percentage reduction in coaching workload without actually measuring it.

---

## 17. Sprint 0 — Foundation

**Target:** 26–29 November 2026.

### Tasks

1. Inspect the existing research and development environment.
2. Confirm whether the shared product repository already exists.
3. Confirm both developers' engineering responsibilities.
4. Set up the eligible JetBrains development environment.
5. Review current competition submission requirements.
6. Record the GRID licensing constraints.
7. Establish a GRID-safe repository structure.
8. Preserve and integrate the validated analytical engine.
9. Identify existing reusable tests and golden metrics.
10. Create the shared architecture and API contract.
11. Create public-safe and local-only data schemas.
12. Prepare synthetic fixtures for parallel development.
13. Establish frontend and backend application scaffolding.
14. Identify the exact unresolved dependencies for the first vertical slice.

### Sprint 0 Exit Criteria

- Both developers share the same specification.
- Repository structure is established.
- Component ownership is clear.
- Restricted data exclusions are verified.
- Existing analytical tests can run in the permitted environment.
- API schema is available to both agents.
- No duplicate implementation work is underway.

---

## 18. Sprint 1 — First End-to-end Vertical Slice

**Target:** 30 November–6 December 2026.

Use PB-1 as the first implementation case.

### Backend Tasks

- Integrate the existing analytical engine.
- Expose team and map metadata.
- Expose motif summaries.
- Expose PB-1 evidence details.
- Preserve evidence classifications.
- Include relevant denominators and provenance.
- Implement the public-safe aggregate schema.
- Implement local-mode access where permitted.
- Provide API tests.

### Frontend Tasks

- Create the main application shell.
- Implement opponent and map selection.
- Display automatically surfaced motif cards.
- Implement a map-first motif detail view.
- Display the ordered utility sequence.
- Display team and peer recurrence.
- Display evidence classification.
- Display persistence.
- Provide loading, missing-data and error states.
- Allow coach notes.
- Allow adding the motif to a basic scouting report.

### Integration Tasks

Complete the following user journey using actual validated analysis in the permitted local environment:

```text
Select 100 Thieves GC
        ↓
Select Icebox
        ↓
Automatically surface PB-1
        ↓
Open map-first evidence card
        ↓
Inspect sequence and statistical evidence
        ↓
Add preparation notes
        ↓
Export scouting report
```

Public-mode implementation must use permitted aggregates or explicitly labelled synthetic fixtures.

Do not hardcode PB-1 statistics into the final application as a substitute for the analytical pipeline.

### Sprint 1 Exit Criteria

- One complete working analytical workflow.
- Frontend and backend integrated.
- Actual analytical outputs correctly represented.
- Basic report export works.
- No unapproved public data exposure.
- Evidence limitations remain visible.
- Regression tests pass.
- Both developers can run the application using documented commands.

Do not move to expanded feature development until this vertical slice works.

---

## 19. Later Development Roadmap

### Sprint 2 — Motif Explorer

7–13 December:

- Additional teams and maps.
- Filtering.
- Utility timing.
- Observed pace.
- Round context.
- Staleness indicators.
- Supporting evidence views.
- Integration checkpoint on 13 December.

### Sprint 3 — Coaching Workspace

14–20 December:

- Counter-prep cards.
- Coach notes.
- Scouting report workflow.
- Public-safe binned maps.
- Cloud9 demonstration.
- Integration checkpoint on 20 December.

### Sprint 4 — Product Completion

21–29 December:

- Complete remaining P0 requirements.
- Usability evaluation.
- Analytical regression testing.
- Performance improvements.
- Accessibility.
- Visual polish.
- Deployment preparation.

### Feature Freeze

30 December:

- No additional major features.
- Prioritise stability and submission quality.

### Final QA

30 December–5 January:

- Fix bugs.
- Reproduce reference metrics.
- Verify public builds.
- Verify licensing.
- Complete demo-ready release.

### Submission Preparation

6–10 January:

- Finalise demonstration.
- Record a video shorter than three minutes.
- Complete methodology documentation.
- Complete JetBrains workflow documentation.
- Verify the public repository.
- Verify competition requirements.
- Submit by the internal target of 10 January.

Official deadline: 12 January 2027, 11:00 AM PT.

The previous handoff estimated 50–55 person-days including buffer. This is an engineering estimate, not confirmed team capacity. Adjust scope to actual availability without sacrificing mandatory requirements.

---

## 20. JetBrains and Competition Requirements

Verify the latest official competition rules before submission.

Use the required JetBrains IDE genuinely during development.

If using Junie or Air, document actual contributions.

Maintain evidence of:

- Development sessions.
- Agent-generated changes.
- Human review.
- Test generation.
- Debugging.
- Refactoring.
- Failed approaches.
- Corrected outputs.

Only commit safe IDE or agent configuration files. Review them for secrets, restricted data and sensitive local paths.

The bonus workflow submission should describe a real AI-assisted development workflow.

Do not fabricate tool usage or development logs.

---

## 21. Demo Narrative

Proposed structure, subject to the final product:

- Explain the manual opponent-scouting problem.
- Show why recurrence alone can be misleading.
- Select an opponent and map.
- Automatically discover a meaningful motif.
- Show cast timing and map context.
- Compare the team against appropriate peers.
- Demonstrate held-out persistence.
- Contrast a Robust finding with an untestable one.
- Add a coach-authored counter-preparation plan.
- Export the scouting report.
- Demonstrate concrete Cloud9 relevance.
- Briefly explain the analytical differentiation and JetBrains workflow.

Keep the final video safely below the official three-minute limit.

Show actual functionality rather than a sequence of static mockups.

---

## 22. Non-negotiable Principles

- A recurring sequence is not necessarily a coordinated tactic.
- A utility cast position is not a landing position.
- A historical association is not causation.
- A statistically significant result is not automatically useful.
- Human tactical approval does not repair weak statistical evidence.
- No recent observation is not necessarily evidence of staleness.
- General product applicability does not replace a concrete Cloud9 use case.
- An impressive-looking AI feature does not justify unsupported claims.

The product must be useful, transparent and reliable.

---

## 23. Immediate Execution Instructions

Begin Sprint 0 and prepare Sprint 1.

Do not implement the complete roadmap in one pass.

First:

1. Inspect the available repositories and environment.
2. Identify reusable analytical modules.
3. Determine the current implementation state.
4. Identify missing dependencies.
5. Confirm repository and component ownership.
6. Establish the architecture and API contract.
7. Implement the foundation tasks assigned to your role.
8. Create or update relevant documentation.
9. Run available tests.
10. Prepare the first vertical slice.

If another coding agent is working on a component, do not modify that component without coordination.

If engineering ownership is not yet confirmed, complete non-conflicting documentation, interface definitions and environment checks first.

Do not create a new remote repository, deploy restricted data, change shared infrastructure or overwrite another developer's work without explicit authorisation.

If local GRID data is unavailable, use synthetic fixtures for application development and document the blocker. Do not invent research outputs.

### First Progress Report

After completing the initial foundation work, report:

- Existing repository state.
- Files inspected.
- Components reused.
- Architecture decisions.
- Files created or modified.
- Tests executed.
- Test results.
- Current blockers.
- Unresolved decisions.
- Assigned next implementation tasks.
- What the other developer's agent needs to know.

Write technical documentation and code in English.

Provide progress summaries in Traditional Chinese where requested.

**Research is complete. Category is locked. Start building Motif Scout.**
