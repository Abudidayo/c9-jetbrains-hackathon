# Drawing, notes and selection (C9-16)

Everything a person draws on the board, plus selecting and moving items of every kind. Undo and redo are not here: they
live in `src/store/boardEditSlice.ts` (one history for tokens, drawings and notes), and this folder only calls it.
Nothing writes `board.items` directly; every change goes through `addBoardItems`, `updateBoardItem`,
`removeBoardItems` or `editBoardItems`, and a stroke or a drag is wrapped in `beginBoardGesture` /
`endBoardGesture` so it is one undo step.

## What is where

| File                                                  | What it is                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `arrow`, `line`, `pen`, `rect`, `circle` `.tool.tsx`  | The five shape tools; each is `createShapeTool(...)` from `shapeTool.ts`                              |
| `note.tool.tsx`, `eraser.tool.tsx`                    | Text note and eraser                                                                                  |
| `../stage/select.tool.tsx`                            | Select / pan; its behaviour is `selectBehavior.ts`                                                    |
| `drawings.layer.tsx` (order 500)                      | One `DrawingShape` per drawing, a custom Konva shape painted by `paintDrawing.ts`                     |
| `notes.layer.tsx` (order 600)                         | One `NoteLabel` per note (an upright label in a `ScreenAnchor`), painted by `paintNote.ts`            |
| `selection.layer.tsx` (order 900, `listening: false`) | Outlines of selected drawings and notes, and the marquee. Tokens draw their own ring: no outline here |
| `BoardDrawingChrome.tsx`                              | The one mount point in `BoardArea`: style bar, note editor, selection keyboard                        |
| `StyleBar.tsx`, `../history/HistoryButtons.tsx`       | Colour, width, undo and redo                                                                          |
| `drawingStore.ts`                                     | UI state only: next colour and width, the note being typed, the marquee. Not part of a board          |
| `itemGeometry.ts`, `projection.ts`                    | `translateItem`, picking and rectangle tests (screen space), game <-> screen outside a layer          |

## Stroke width and zoom

`Drawing.width` is in **stage pixels**: the map frame is 1024 of them wide, so a stroke is a fixed fraction of the map
and a saved board looks the same on every screen. "Screen pixels at zoom 1" in the schema means a zoom where one stage
pixel is one screen pixel.

On screen a stroke is `max(1.5, width * zoom)` pixels (`strokeSizing.ts`): it **scales with the map**, like ink on a
whiteboard that is zoomed, but never gets thinner than 1.5 px when zoomed out. Everything else follows from the on-screen
stroke so the picture keeps its proportions:

- the arrow head is `max(11, 4 * stroke)` px long (so it is never a speck zoomed out, and keeps its shape zoomed in);
- every stroke has an outline of 1.5 px on each side, light round dark ink and dark round light ink (black gets a
  white outline), so it reads on any map;
- note labels, selection outlines and the marquee are drawn in **screen** pixels and do not scale (a label is always
  13 px text), and hit areas are at least 16 px wide.

The sizes are read from the store at draw time (`view.scale`), so zooming redraws without re-rendering React.

## Pointer behaviour

- **Shape tools** create the item on pointer-down and update it on every move inside one gesture. A press that never
  moves more than 3 px is a click: the gesture is cancelled and nothing is created or recorded. Escape, a cancelled
  press (second finger) or switching tools removes the stroke in progress. Shift snaps lines and arrows to 45 degrees and
  makes a rectangle a square. The tool stays active after drawing.
- **Freehand** keeps points at least 2 px apart while drawing, then stores a Ramer-Douglas-Peucker simplification with a
  1 px tolerance (converted to game units at the zoom it was drawn at), at most 400 points. Rendering is smoothed with
  `perfect-freehand` (uniform width, no pressure).
- **Eraser** removes the topmost item under the pointer at every point along the drag (it samples between moves so a
  fast drag skips nothing). Any kind of item. One press is one undo step.
- **Select**: click selects (`e.target.itemId`), Shift / Cmd / Ctrl + click toggles, click on empty map clears, drag on
  empty map pans, Shift + drag on empty map is a marquee that **adds** what it touches to the selection, dragging a
  selected item moves the whole selection (one undo step), double-clicking a note edits it. `allowsPan` is a getter that
  is false while Shift is held, because the stage decides whether to pan before the tool sees the press.
- **Keyboard** (`useSelectionKeyboard`, whatever tool is active, ignored in fields and when a button has focus): Delete /
  Backspace remove, arrows nudge 1 px (Shift: 10 px) in **screen** pixels so "up" is up in every view rotation, holding a
  key is one undo step, Ctrl/Cmd + D duplicates 16 px down and right and selects the copies, Ctrl/Cmd + A selects all,
  Escape clears. Handled arrow keys do not pan the map.
- **Notes**: the note tool (and a double click) opens `NoteEditor`, a textarea laid exactly over the label. Enter is a
  new line; Escape, Ctrl/Cmd + Enter or a press anywhere else commits. A new note is added only when committed with
  text; an existing note emptied is deleted. Each is one undo step. A new note's `pin` is `null`; the "Pin new items" mode of `src/notes/` pins it afterwards.

## For the other tickets

- **Tokens (C9-15)**: mark the outermost node with `boardItem(id)` and select, move, nudge, duplicate, delete and erase
  work for tokens with no extra code (`translateItem` moves `x`, `y`). Picking by geometry (eraser, marquee) assumes a token
  is a disc of `TOKEN_RADIUS_PX` (14) around its point; change that constant if the art is much bigger. Draw your own
  selection ring from `selectedItemIds`.
- **Export (C9-17)**: leave `drawing-selection` out with `exportViewAsDataUrl({ hideLayers: ["drawing-selection"] })`.
- **Pinned notes (C9-20)**: the item layers draw `useVisibleBoardItems()` (`src/notes/visibility.ts`) and the marquee,
  the eraser and select all hit-test `getVisibleBoardItems(state)`, so an item pinned to another moment is neither
  drawn nor touchable. `board-doc` notes have no size: the label size comes from `measureNote(text)`
  (`noteMetrics.ts`), the same function the editor, the hit area and the outline use.
- Layer ids: `drawings`, `notes`, `drawing-selection`. The hidden `data-testid="board-summary"` element carries item
  counts, the selection size and the history depth as data attributes for end-to-end tests.
