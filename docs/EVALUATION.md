# Human evaluation

Covers the human-evaluation acceptance criteria in PRD 16. Results are recorded here as they happen. **Nothing in
this file may be invented, estimated on someone's behalf or reworded into a stronger claim** (AGENTS hard rules).

## What already exists

Abudi rated the research playbook cards (PRD 3). The ratings and his verbatim reasons are in the research repo
(`reports/phase4/human_review_ratings.json`, `abudi_product_answers.md`). Disclosure that must accompany any use of
those ratings, including the methodology write-up: Abudi saw an AI pre-read before rating, so the review was not
fully blinded. The ratings show perceived tactical usefulness; they do not change a statistical class and do not
establish causation.

## Criteria to meet

1. Abudi can identify a relevant motif and its supporting evidence for a selected opponent.
2. The primary workflow (PRD 5, steps 1-10) is completed in under five minutes in a fair test.
3. At least one additional VALORANT player completes the primary workflow without assistance.

## Protocol (proposed)

- Build under test: a tagged commit, local mode for Abudi; public mode for an external tester unless they are a team
  member (licence: only team members and judges may see local-mode data).
- Task card given to the tester: "You play this opponent on this map next week. Find the one thing most worth
  preparing for, say how sure the tool is, write a note for your team and export the report."
- The observer does not help. Record: start and end time, where the tester hesitated or went wrong, whether they
  described the evidence label correctly in their own words, and their comments verbatim.
- A session where the observer had to help is recorded as assisted and does not count for criterion 3.
- Timing is reported per session with the number of sessions. No average is quoted from fewer than three sessions and
  no "time saved versus VOD review" is claimed without a measured comparison.

## Recruiting

Owner: Abudi. Find the second tester by Sprint 3 (12-20) so a session can run in Sprint 4. Record only what the
tester agrees to have recorded; no names in the repo without their consent.

## Sessions

| Date | Tester (role, not name unless agreed) | Build | Mode | Completed unassisted? | Time | Notes file |
|---|---|---|---|---|---|---|
| | | | | | | |
