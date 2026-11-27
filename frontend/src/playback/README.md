# Playback (C9-18)

Round playback for a loaded `MatchTimeline`: a pure engine, a clock, the map layer (moving players and events) and the
timeline strip. Everything is driven by `playbackSlice` (`src/store/playbackSlice.ts`).

## For other tickets

```ts
import { useAppStore } from "@/store";
import { playbackClock } from "@/playback/clock";
import { getRoundIndex, playerStateAt, visibleMapEvents } from "@/playback/engine";

// THE way to "jump to a moment" (pinned notes, feedback, an event list...). Both arguments are clamped; the round is
// an INDEX into match.rounds (round numbers may repeat or skip), the time is ms from the barrier drop.
useAppStore.getState().seek(roundIndex, tMs); //            keeps playing / paused as it is
useAppStore.getState().seek(roundIndex, tMs, { play: false }); // pause there ({ play: true } plays from there)

useAppStore((s) => s.roundIndex); // round on screen
useAppStore((s) => s.tMs); //        UI copy of the time (about 12 Hz while playing, exact when paused)
playbackClock.getTime(); //          the exact time, any frame; playbackClock.subscribe(fn) runs on every frame / seek
```

Other actions: `step(deltaMs)`, `play()`, `pause()`, `togglePlay()`, `setSpeed(0.5 | 1 | 2 | 4)`, `goToRound(i)`,
`setAutoAdvance`, `setPlaybackToggle("showCasts" | "showKills" | "showSpike" | "showPlayerLabels" | "showTrails", on)`,
`setTeamVisible(teamId, visible)`, `resetPlayback()`. Loading another match resets playback to round 1, t = 0, paused.

Markers under the scrubber (pinned notes use it) register as `src/<folder>/<name>.scrubber.tsx`, a default export of
`{ id, Component }` (`TimelineStrip/scrubberSlots.ts`); the component gets `{ match, round }` and places itself with
`left: <percent of the round>`.

## Engine (`engine/`, no React)

- `getMatchIndex(match)` / `getRoundIndex(match, i)`: per-round indexes, built once and memoised per match object:
  sorted tracks, the first death of each player, sorted events, the round end (`duration_ms`, else the last sample or
  event time).
- `playerStateAt(round, playerId, tMs)` gives `{ status, position, lastKnown, diedAtMs }`:
  - `alive`: linear interpolation between the two surrounding samples (binary search), exact at a sample;
  - `unknown`: before the first sample, inside a gap longer than 2 x the nominal interval (`sample_rate_hz`, else the
    track's median interval), or after the last sample with no kill. Never interpolated; `lastKnown` is the last real
    position;
  - `dead`: from the first kill naming the player as victim, at `victim_position` (else the last sample);
  - `not_tracked`: no track for the player in this round.
- `visibleMapEvents(round, tMs)`: casts and kills of the last 3 s, plus plants and defuses until the round ends. A cast
  without a position is not in it (it stays in `round.events`, so the timeline marks it "position unavailable").
- `nextEventTime` / `previousEventTime`, `describeEvent`, `trailPoints`.

## Map layer (`layer/playback.layer.tsx`, order 300)

Players are agent icons in a ring coloured by SIDE in this round (orange attackers, teal defenders; the same team
changes colour at half time). Without Riot art (`VITE_MAP_IMAGES=off`) they are coloured discs with initials and no
request is made. An unknown player is a hollow dashed ring with "?" at the last known position; a dead one is a fading
X. Casts are drawn at the caster's position ("<Agent> <Ability> - cast from here" on hover), kills as a line from the
killer to the victim. Nodes are moved straight from the clock (`useClockFrame`), so React does not render per frame.

## Keys

Space (press and release, no pointer drag in between), Left / Right (1 s, Shift 5 s; not while the board has focus,
where they pan), `,` `.` previous / next event, `[` `]` previous / next round. Letters stay with the tools.
