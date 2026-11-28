# Feedback panel (C9-21)

The Feedback tab: renders the `FeedbackReport` of the loaded match (`analyzeMatch`, C9-13) and lets the user jump to
the rounds and moments behind each observation. It adds no analysis and changes none.

```text
FeedbackPanel.tsx           connects the store (match, status) to FeedbackView; the export the right panel mounts
FeedbackView.tsx            scope notice, filters, cards grouped by team then side, "What was left out", empty states
ObservationCard.tsx         one card: kind, sentence, k of n meter, Add to notes, rounds and moment chips
RoundPips.tsx, MomentChip.tsx   jump to a round / moment through playback `seek(roundIndex, tMs, { play: false })`
FilterBar.tsx, SkippedList.tsx
useFeedbackReport.ts        report per match object (WeakMap), shared by the panel and the map layer
describeArea.ts             `describeArea` for the analysis: nearest callout name within AREA_NAME_MAX_DISTANCE
panelStore.ts               selected observation, last used moment chip and the filters; reset when the match changes
highlightModel.ts           pure: which positions to ring for an observation and a round; the cast-area circle
FeedbackHighlight.tsx, feedbackHighlight.layer.tsx   map layer "feedback-highlight", order 350 (above playback)
addToNotes.ts               the pinned note an observation becomes, and the board checks
kinds.ts, grouping.ts       labels, grouping, filters, the n eligible rounds behind the pips
```

## Behaviour worth knowing

- **Honesty line.** The header "These describe this match only (N rounds). They are counts, not tested against other
  teams." and the source ("Synthetic sample" for fixtures) never scroll away. The panel shows no evidence labels and
  no causal wording; a round result is only ever "Round 2 - Team Beta won". `wording.test.tsx` scans every string the
  panel renders (text, labels, titles) for the banned words.
- **Pips.** One per round the team played on that side (the n of "k of n"), in round order. A filled pip is a round
  where the pattern was seen and jumps to its first moment; an empty one jumps to the round start. The round on screen
  is ringed. If the n rounds cannot be rebuilt from the match the pips fall back to a plain, non-clickable meter.
- **Highlight.** Rings are drawn for the selected observation's moments in the round on screen only (a round it does
  not include shows none). A cast sits at the caster's position ("cast from here"), a kill at the victim's, a plant at
  its own position; a null position draws nothing. Cast-area observations also get a faint circle of the grouping
  radius (`detail.radius`) around the group, in every round. Sizes are in screen pixels via `ScreenAnchor`.
- **Add to notes** creates a note at the first moment (map centre when it has no position), colour
  `DEFAULT_COLOR`, `pin = { round: <round number>, t_ms, window_ms: 5000 }`, through `addBoardItems` (one undo step),
  and sets the board's `match_ref` when it is null (`setBoardMatchRef`, an additive action in `boardSlice.ts`). It is
  off when the board is on another map or tied to another match, with the reason shown.
- **Area names.** `AREA_NAME_MAX_DISTANCE = 1200` game units (about two thirds of the typical gap between neighbouring
  callouts, which are points). Farther points are unnamed and counted by the analysis as "area not labelled".
- **Keys.** Cards, chips, pips and filters are buttons. Up / Down / Home / End move between cards, Enter and Space
  select, Escape clears the selection.
