# Submission requirements

Source: the research repo's `reports/competition_analysis.md`, which quotes the official pages as retrieved on
**2026-11-25** (cloud9.devpost.com overview, submission specifics and rules). This file is a working checklist, not
the rules. **Re-read the live pages before feature freeze and again before submitting**, and record the date here.

Last verified against the live rules: 2026-11-25 (research phase). Next check due: 12-30.

## Deadline

Official: 2027-01-12 11:00 PT. Internal target: 2027-01-10.

## Mandatory items

| # | Requirement | State |
|---|---|---|
| 1 | Working project built or significantly updated with at least one JetBrains tool (a JetBrains IDE, JetBrains Air or Junie). Other editors may be used alongside | open: see `JETBRAINS_WORKFLOW.md` |
| 2 | Public repository on GitHub, GitLab or Bitbucket with all source code, assets and run instructions | repo exists, private (D-004) |
| 3 | Open source licence file at the repo root, detected in the repo's About section | `LICENSE` (MIT) present; check the About section once public |
| 4 | Text description of features and functionality | open |
| 5 | Explanation of which JetBrains tools were used and what each did | open |
| 6 | Short methodology write-up: the approach and how the tool solves the category's problem | open; must include the limits in PRD 22 and the review disclosure in `EVALUATION.md` |
| 7 | Link to a working demo (website) that is free and unrestricted until judging ends | open (D-017) |
| 8 | Video under 3 minutes, public on YouTube, showing the project actually working; no unlicensed trademarks or music | open |
| 9 | One category chosen: VALORANT | decided (D-001) |
| 10 | All materials in English | ongoing |
| 11 | Category "must": at least one useful, data-backed tactical insight **for Cloud9** with supporting evidence (sample size, rounds analysed), derived visually and not through a chat prompt | open (D-016) |

Encouraged, not required: committing `.idea`, `.junie` or `.air` folders as evidence (D-004 covers what is safe to
commit).

## Judging

Stage one is pass/fail: fits the theme and reasonably applies the required JetBrains tools. Stage two scores five
equally weighted criteria, which are also the tie-break order:

1. Technological Implementation - how thoroughly and skilfully JetBrains tools are used; genuine, working,
   non-trivial implementation.
2. Design - a complete, coherent product experience, not a proof of concept.
3. Potential Impact - a credible, specific case for a real problem and audience, supported by what is demonstrated.
4. Quality of the Idea - novelty and difference from existing concepts.
5. Presentation - the video shows the project working end to end; problem, audience and why it matters are clear.

Judges are not required to run the project and may judge from the description, images and video alone. Judging may
include automated AI analysis. Plan the video and the description as if they were the only things seen.

## Bonus: Best AI-Powered Workflow Story

Optional. A short case study or short video on how JetBrains IDEs, Junie or Air were used to build the project,
delivered as a URL or a write-up file in the public repo (for example `AI_SHOWCASE.md`). Judged on how clearly and
completely it shows that use. It must describe what really happened (`JETBRAINS_WORKFLOW.md`). A project can win one
category prize and at most one bonus prize.

## Pre-submission checks

- [ ] Rules re-read on the live pages; date recorded above.
- [ ] `scripts/check_golden.py` identical on the release commit.
- [ ] Public payload validated (D-015); public build inspected for restricted fields in bundles, network responses,
      browser storage and logs.
- [ ] `git ls-files` check from `DATA_LICENSING.md` prints nothing; history checked before the repo goes public.
- [ ] README has install and run instructions for both modes that a judge can follow.
- [ ] Demo URL works in a clean browser without login.
- [ ] Video length under 3:00, uploaded as public.
- [ ] No claim in the description, video or README that the evidence does not support (PRD 22; no measured
      time-saving claims without a measurement).
