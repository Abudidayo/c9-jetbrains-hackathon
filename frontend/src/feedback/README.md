# Feedback v1: per-match observations (C9-13)

One pure function:

```ts
import { analyzeMatch } from "@/feedback";

const report = analyzeMatch(match, { describeArea }); // describeArea is optional
```

`analyzeMatch(match: MatchTimeline, options?: AnalyzeOptions): FeedbackReport` reads ONE match and returns plain,
checkable observations. No React, no store, no imports from `shell/` or `store/`, no dependency on the maps module.
It does not change its input and the same match always gives the same report (deep-equal, whatever the order of
players, teams or tracks). `src/feedback/panel/` (C9-21) renders the report and jumps playback to its moments.

## What an observation is, and is not

Every observation is a **descriptive count of rounds of this one match**: "k of n rounds". It says what happened in
those rounds and where to look. It is not evidence about how a team usually plays, and it never says that a pattern
caused a round result. The round outcome is carried only as a plain fact next to a round reference
(`RoundRef.winner_team_id`), never as a filter or a reason. This is not the Phase 4 motif engine and shares nothing
with it.

Rules every observation follows:

- `k` and `n` are numbers, and the sentence states them as "k of n attack rounds" or "k of n defense rounds".
  `n` is the number of rounds the team played on that side. A round where the thing could not be seen (no kill, no
  plant, no death) is in `n` and never in `k`.
- Minimum sample, named constants in `constants.ts`: `MIN_ELIGIBLE_ROUNDS = 3` (n) and `MIN_OBSERVED_ROUNDS = 2` (k).
  Below either, nothing is emitted.
- An ability position is where the caster stood. Area sentences say "cast from", never "placed at" or "landed".
- Missing data is skipped and counted in `skipped`, never guessed.
- If nothing meets the bar, `observations` is `[]` and `empty_reason` says why. Nothing is added as filler.
- Generated text never uses the words or ideas on the banned list (validated, team-specific, robust, promising,
  tendency, always, predictable, significant, and a few more about causes and landings). `testBuilder.ts` holds the list
  and every test report is scanned against it, sentences and reasons included.

## Output shape

```ts
interface FeedbackReport {
  match_id: string;
  generated_from: { rounds: number; source_kind: "synthetic" | "vrf" | "grid" | "manual" };
  parameters: { opening_window_ms; min_eligible_rounds; min_observed_rounds; cast_area_radius }; // the bars used
  observations: Observation[]; // ordered by k/n descending, then kind, then id
  skipped: { code; kind; reason; count; unit }[]; // data left out, sorted by kind then code
  empty_reason: string | null; // set exactly when observations is empty
}

interface Observation {
  id: string; // stable and deterministic: kind, team, side and the pattern (never an array index of the input)
  kind: "opening_utility_order" | "opening_cast_area" | "first_contact_location" | "first_death_player";
  team_id: string;
  side: "attack" | "defense";
  sentence: string; // one plain English sentence
  k: number; // rounds in which it was seen; equals rounds.length
  n: number; // rounds in which it could have happened
  unit: "rounds";
  rounds: RoundRef[]; // the k rounds, by round number
  detail: ...; // typed per kind, see types.ts
}

interface RoundRef {
  round: number; // Round.number
  round_index: number; // index into MatchTimeline.rounds (unambiguous even if numbers repeat)
  winner_team_id: string | null; // plain fact, not a reason
  moments: { t_ms: number; player_id: string | null; event_index: number; label: string }[];
}
```

`event_index` is the index into `match.rounds[round_index].events` as the match was given. `t_ms` is the event's time
from the barrier drop, so the UI can seek playback to it and highlight the event. `player_id` is who the moment is
about: the caster of a cast, the planter of a plant, the victim of a death, the killer of a first kill.

`skipped` counts are per kind and must not be added across kinds: the same unnamed cast can be left out of both
sequences and areas. Codes: `round_attacker_unknown`, `side_below_minimum_rounds` (team sides with 1 or 2 rounds),
`cast_identity_unknown`, `cast_position_unavailable`, `area_labeller_unavailable`, `kill_position_unavailable`,
`area_not_labelled`, `plant_site_unknown`, `victim_unknown`.

## The four kinds and how they match

Opening window: casts with `0 <= t_ms <= 40 000` (`OPENING_WINDOW_MS`) after the barrier drop. A cast at exactly
40 000 ms counts. Events with equal `t_ms` are ordered by type, player id, victim id and ability name, then by input
position, so a source that writes simultaneous events in another order gives the same observations (their true order
is not known, so this is a fixed convention).

### 1. `opening_utility_order` (attack only)

For each team on attack, the team's casts in the window in time order, each identified as agent + ability. A sequence
of 2 or 3 casts matches a round when it is an **ordered subsequence** of that list: same agent and ability, same
order, other casts allowed in between. Subsequence instead of "back to back" because one unrelated cast between two
casts of a routine should not hide the routine. A sequence is emitted when it matches in k >= 2 of the team's n >= 3
attack rounds.

Clean-up, so a routine is not listed several times:

1. A shorter sequence is dropped when a longer emitted sequence contains it and matches in exactly the same rounds.
   A shorter sequence that matches in more rounds than the longer one stays.
2. Sequences of the same length that match in exactly the same rounds and share two casts in order are one run (a
   four-cast routine contains four 3-cast sequences). The leftmost one in the earliest round is emitted and the others
   are counted in `detail.collapsed_similar_sequences`. Longer runs are therefore shown by their first three casts.

Moments: one per cast of the sequence, using the leftmost matching casts of each round. Casts with no agent, no
ability name or no known caster cannot be compared; they are left out and counted (`cast_identity_unknown`).
Ultimates are not special-cased.

### 2. `opening_cast_area` (both sides)

Casts of the same agent + ability in the window, by the same team on the same side, are grouped when their **caster
positions** are within `CAST_AREA_RADIUS = 600` game units of each other (every pair of a group, not a chain). The
radius is about 6 m if a unit is about 1 cm: tighter than the gap between neighbouring callouts, looser than a step
or two at the same line-up (justified in `constants.ts`). A group has at most one cast per round, so k counts rounds.
Groups are built greedily, largest first, ties to the earliest cast; the same ability cast from two places in
different rounds can give two observations. `detail.centroid` and `detail.max_distance` are in game coordinates.

Casts without a position are left out and counted (`cast_position_unavailable`); they never count as a match, so k
can only be under-counted. If `describeArea(mapId, point)` is given, the group is named ("cast from A Main") when
every cast of the group got the same name; otherwise the sentence says "the same area" and `detail.area_label` is
null. `describeArea` is not called when the match has no map id.

### 3. `first_contact_location` (attack only)

- **First kill area.** The earliest kill of each attack round, whoever got it, placed at the victim's position
  (`victim_position`, `position_kind: "victim"`) and named by `describeArea`. Rounds are grouped by area name. Without
  `describeArea` (or without a map id) this part is skipped and `area_labeller_unavailable` records how many rounds it
  affected. A first kill with no victim position (`kill_position_unavailable`) or no area name (`area_not_labelled`)
  is left out and counted.
- **Plant site.** "Planted on site A in k of n attack rounds", from the first plant event of each attack round. Needs
  no labeller. A plant without a site is left out and counted (`plant_site_unknown`).

### 4. `first_death_player` (both sides)

The same player is the first of their team to die in k of the n rounds the team played on a side. The sentence is a
neutral fact to review ("X was the first Team Y player to die in 2 of 3 attack rounds"), never blame. Kills whose
victim is not a known player are left out and counted (`victim_unknown`).

## Known gaps

- **Ability left unspent at round end is not implemented.** MatchTimeline carries no ability charges and no economy,
  so whether a team held an ability back cannot be known. Do not add it without a format change.
- **Kill `position` is undocumented.** The schema does not say whose position `KillEvent.position` is. This module
  uses only `victim_position` and never `position`.
- Opening areas use caster positions only; where an ability landed is not in the format by design.
- Sequences are capped at 3 casts; see the collapse rule above.
- Sides with fewer than 3 rounds get no observations at all (`side_below_minimum_rounds`), so a very short match
  usually returns an empty list with a reason.

## Tests

`analyzeMatch.sample.test.ts` checks the synthetic sample against expectations read out of the fixture.
`analyzeMatch.test.ts` uses the hand-made builder in `testBuilder.ts` (fictional teams "Red Squad" and "Blue Squad")
for half-time side swaps, overtime, small samples, the window, null positions, ties, determinism, frozen input and
the banned-word scan. `testBuilder.ts` is test support and is not exported from `index.ts`.
