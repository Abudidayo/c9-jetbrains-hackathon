# Notes pinned to a moment (C9-20)

Notes, drawings and tokens that belong to one moment of a match: they show only around that round and time, are listed
in the Notes tab, and have a marker on the scrubber. Everything is annotation: a board names a match by id and never
copies match data (`docs/API_CONTRACT.md`, last section).

## The pin model

An item's `pin` is `{ round, t_ms, window_ms }` or `null` (always shown). `round` is the round **number**
(`match.rounds[i].number`), never the index: numbers may skip or repeat, indexes do not. Every pin the app writes has
integers (the schema wants them).

`isItemVisibleAt(item, moment)` (`pin.ts`, pure):

- `pin: null` is always visible, whatever is loaded;
- a pinned item is visible when `moment.roundNumber === pin.round` and `|moment.tMs - pin.t_ms| <= pin.window_ms` (both
  ends included);
- `moment` is `null` when the pin cannot be resolved, and then no pinned item is visible.

**Which match.** A pin is a round and a time in _the match the board names_ (`board.match_ref`). `resolvePins(ref, match)`
(`visibility.ts`) says whether that is what is loaded:

| status        | when                                        | pinned items                                  |
| ------------- | ------------------------------------------- | --------------------------------------------- |
| `resolved`    | the loaded match has the id in `match_ref`  | follow round and time                         |
| `no-match`    | no match is loaded                          | listed in the panel, not drawn                |
| `other-match` | another match is loaded                     | listed in the panel, not drawn                |
| `unbound`     | a match is loaded but `match_ref` is `null` | listed in the panel, not drawn (damaged file) |

"Same match" is decided by `match_id`; the source kind is shown to the person (banner) but does not decide, so loading
the same match from another source still works. The panel shows a "Match not loaded" banner naming the expected id and
kind, and the jump buttons are disabled with the reason. Unpinned items behave normally.

**Window.** Choices are 2 s, 5 s (the default, `DEFAULT_PIN_WINDOW_MS`), 10 s and "whole round", which is a window
centred on the pin's time that reaches both ends of the round (`wholeRoundWindowMs`), so the pin keeps the time it was
set at as its jump target.

## One source of truth for "what is shown"

`useVisibleBoardItems()` and `getVisibleBoardItems(state)` (`visibility.ts`) are the only place the rule is applied.
The three item layers draw from the hook and the select (marquee, select all) and eraser tools hit-test against the
getter, so a hidden item can be neither seen nor touched. The hook re-renders only when the set of visible items
changes (the store time is a ~12 Hz copy while playing, which is plenty for visibility). A selected item that leaves
its window leaves the selection (`boardEffects.ts`), so the pin bar and the keyboard never act on something invisible.

Without pins `getVisibleBoardItems` returns `board.items` itself: a board that never uses pins pays nothing.

## Pinning (the UI)

Mounted once, in `BoardArea`, as `NotesBoardChrome`, bottom centre of the board between the callouts toggle and the zoom
controls (it moves right of the token palette while that is open):

- **Pin bar** (while items are selected): "Pin to this moment" toggles pinned / unpinned (one undo step), shows
  "Round 2 - 0:27", "Pin here" moves the pin to the moment on screen, and the window choice. The bar disables pinning,
  with the reason, when it cannot pin: no match loaded, or the board's pins belong to another match. A board with no
  pins left may be pointed at another match.
- **Pin new items** (the moment bar, off by default and only ever switched on by the person): every item created while
  it is on is pinned to the moment on screen. Implemented as a store observer (`boardEffects.ts`): the tool adds the
  item as usual (one undo step), the observer rewrites that item with its pin straight in the store **without** a
  history entry. The step on the history stack is the board before the addition, so undo removes the item and redo
  restores it pinned: creating and pinning are one step, for tokens, strokes (inside their gesture) and notes. Undo,
  redo and an abandoned gesture bring old arrays back and are recognised by identity, so they never pin anything.
  Things that add items unpinned on purpose wrap themselves in `withoutAutoPin`.
- **Pin badge** on every selected pinned item (HTML, so it is never part of an exported image).
- **Scrubber markers** (`pinMarkers.scrubber.tsx`): one per moment with pinned items in the round on screen; click to
  jump (paused) and select them.

`setBoardMatchRef(ref)` (`boardSlice.ts`, additive) points the board at the loaded match the first time something is
pinned. It is board metadata and adds no undo step.

## Notes panel

Groups: **Pinned to moments** (any pinned item, by round then time) and **Always shown** (unpinned notes). A row shows
the note text or a short description ("Arrow", "Omen Dark Cover", "Jett (attack)"), its moment and window, and a jump
button. Clicking a pinned row jumps (`seek(roundIndex, tMs, { play: false })`, with the index looked up from the round
number), selects the item and so makes it visible. Notes are edited in place with the canvas editor's rules (Escape,
Ctrl/Cmd+Enter or leaving the field saves, Enter is a new line, empty deletes, one undo step), and any row can be
deleted. The tab label stays "Notes": the shell owns it.

## Copy this moment to the board

`copyMoment.ts`. At the round and time on screen it adds one **agent token** per player whose position the playback
engine knows (`playerStateAt` status `alive`), on the side that player's team plays in that round, at the game position,
unpinned, as **one undo step**, and selects them. Players that are `unknown`, `dead` or `not_tracked` are skipped and
counted in the message ("Copied 9 player positions from round 2, 0:27 (1 skipped: 1 position unknown)."). On an empty
board of the match's map it just copies; otherwise the button asks for "Onto this board" (not offered when the board is
on another map than the match) or "Into a new board" (saves the open board, then `persistence.newBoard()` ->
`replaceBoard` with an empty board, moved to the match's map if needed, named "Round 2 - 0:27", `match_ref` set).

**The data rule.** A board never copies match data. This action reads the match at **one instant, on the person's
explicit request**, and places ordinary tokens at those positions - the same thing as dragging ten agents there by
hand. What is stored is a plain, unpinned, editable annotation: no track, no event, no second instant, no player name
(a token carries the agent only), no timestamp. The only link back is the board's `match_ref` (the match id). It must
not be extended to copy more than one instant, a time range or any event.

## Files

| File                                                                   | What it is                                               |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `pin.ts`                                                               | Pure pin model: visibility, window, formatting, ordering |
| `visibility.ts`                                                        | Resolving pins against the loaded match, visible items   |
| `pinActions.ts`                                                        | Pin, unpin and change the window (one undo step each)    |
| `boardEffects.ts`                                                      | Pin new items, selection of visible items only           |
| `copyMoment.ts`                                                        | Plan and apply "copy this moment"                        |
| `NotesPanel.tsx`                                                       | The Notes tab                                            |
| `NotesBoardChrome.tsx`, `PinBar.tsx`, `MomentBar.tsx`, `PinBadges.tsx` | What floats over the board                               |
| `CopyMomentButton.tsx`                                                 | The copy button and its menu (panel and moment bar)      |
| `pinMarkers.scrubber.tsx`                                              | Markers under the scrubber                               |
| `notesStore.ts`                                                        | UI state: Pin new items, the last copy report            |

## Outside this folder

- `src/board/{tokens,drawing}/*.layer.tsx`: the layers read `useVisibleBoardItems()` instead of `board.items`.
- `src/board/drawing/selectBehavior.ts`, `eraser.tool.tsx`, `selectionActions.ts`: marquee, eraser and select all
  hit-test `getVisibleBoardItems`.
- `src/playback/TimelineStrip/`: `scrubberSlots.ts` (new, a `*.scrubber.tsx` registry like layers and tools) and six
  lines in `Scrubber.tsx` plus a `.markers` rule render the markers.
- `src/store/boardSlice.ts`: `setBoardMatchRef`.
- `src/shell/BoardArea/BoardArea.tsx`: one mount line. `eslint.config.js`: `*.scrubber.tsx` joins the registry files.

## Export

Hidden pinned items are not drawn, so they are not in the exported PNG (it renders the same canvases); the pin badges
are HTML and the selection layer is already left out. A pinned item that is on screen at the time of export is in it.
