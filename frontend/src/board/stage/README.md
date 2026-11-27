# Board stage (C9-11)

The map board: a react-konva `Stage` that fills `width` x `height` (the props `BoardArea` passes) and draws one Konva
`Layer` per registered layer, all carrying the same pan, zoom and rotation. This page is for the tickets that build on
it (tokens C9-15, drawing C9-16, save/export C9-17, playback C9-18, notes C9-20). Everything below is a seam: you add a
file, you do not edit the stage.

## Coordinate frames

| Frame           | What it is                                                                               | Where you meet it                          |
| --------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------ |
| **game**        | The game's own units. What BoardDoc and MatchTimeline store. Never rotates.              | store, documents, `BoardPointerEvent.game` |
| **stage-local** | Pixels of the unrotated map frame, 0..1024 on both axes. The frame every layer draws in. | Konva nodes inside a layer                 |
| **screen**      | CSS pixels from the top left of the stage.                                               | `BoardPointerEvent.screen`, HTML overlays  |

A layer's Konva `Layer` is already moved, scaled and rotated for the current view, so a node at
`gameToStage(point)` sits on that game point whatever the pan, zoom and side. Never convert coordinates yourself and
never read the view transform to place things: use `useBoardGeometry()` / `useBoardView()`.

The view itself (`scale`, `offset`, `rotation`, `fitScale`, `viewport`) lives in `src/store/viewSlice.ts` and is
applied to the Konva layers imperatively, so panning and zooming redraw canvases but do not re-render React.

## a. Layer registry

Add `src/<your folder>/<name>.layer.tsx` that default-exports a `BoardLayerDefinition`
(`layerTypes.ts`). The stage finds it with `import.meta.glob` and renders its `Component` inside its own Konva `Layer`,
in `order`. The map and the callouts (`layers/map.layer.tsx`, `layers/callouts.layer.tsx`) register the same way.

```tsx
// src/board/tokens/tokens.layer.tsx
import { Circle } from "react-konva";
import { useAppStore } from "@/store";
import { useBoardGeometry } from "@/board/stage/boardView";
import { boardItem } from "@/board/stage/boardPointer";
import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";

function TokensLayer() {
  const { gameToStage } = useBoardGeometry(); // does not re-render on zoom
  const items = useAppStore((s) => s.board?.items ?? []);
  return items.flatMap((item) => {
    if (item.kind !== "token") return [];
    const { x, y } = gameToStage(item);
    return (
      <ScreenAnchor key={item.id} x={x} y={y} {...boardItem(item.id)}>
        <Circle radius={12} fill="#4ea7fc" /> {/* 12 screen px at every zoom, upright */}
      </ScreenAnchor>
    );
  });
}

const tokensLayer: BoardLayerDefinition = { id: "tokens", order: LAYER_ORDER.tokens, Component: TokensLayer };
export default tokensLayer;
```

Order slots (`LAYER_ORDER`, bottom to top; use yours, do not invent a number):

| Slot     | Order | Owner                       |
| -------- | ----- | --------------------------- |
| map      | 100   | C9-11 (this stage)          |
| callouts | 200   | C9-11                       |
| playback | 300   | C9-18                       |
| tokens   | 400   | C9-15                       |
| drawings | 500   | C9-16                       |
| notes    | 600   | C9-20                       |
| overlays | 900   | selection, previews, guides |

`listening: false` on the definition turns off hit testing for a layer with nothing to pick (the map and callouts do).
A layer that throws is dropped and reported (`LayerBoundary`); the others keep drawing. Two layers with one id: the
first wins and a warning is logged.

## b. View context: `useBoardGeometry()` and `useBoardView()`

Both work only inside a layer component.

```ts
// Does not change on pan or zoom: components using only this do not re-render while the user zooms.
useBoardGeometry(): BoardGeometry = {
  map: MapInfo;
  side: "attacker" | "defender";
  imageSize: { width: 1024; height: 1024 };
  rotation: 0 | 90 | 180 | 270;      // clockwise; the layers are rotated by this
  uprightRotation: number;           // -rotation: <Group rotation={uprightRotation}> keeps labels upright
  mapImage: { image: HTMLImageElement | null; status: "loading" | "loaded" | "failed" };
  gameToStage(point: { x; y }): { x; y };   // game -> stage-local
  stageToGame(point: { x; y }): { x; y };   // stage-local -> game (exact inverse)
  getScale(): number;                // current zoom, read without subscribing (event handlers)
}

// The geometry plus the zoom. Re-renders when the zoom changes (at most once per frame).
useBoardView(): BoardView = BoardGeometry & {
  scale: number;                     // screen px per stage-local px
  pxToStage(lengthPx: number): number;  // stage-local length of N screen px at this zoom
  pxToGame(lengthPx: number): number;   // game-unit length of N screen px at this zoom
}
```

**Staying N screen pixels big.** Prefer `<ScreenAnchor x y>` (above): its children are in screen pixels and upright, and
it follows the view without a React render. It takes `size?: (scale) => number` if something should grow a little when
zoomed in, and `upright={false}` to rotate with the map. Use `pxToStage` only for things that cannot live in a
`ScreenAnchor` (for example a stroke whose geometry is in stage-local points; for strokes `strokeScaleEnabled={false}`
keeps the width constant on screen).

**Rotation and facing.** The layer is rotated, not the coordinates. A token that points the way it faces
(`rotation_deg`, in game space) needs `rotation_deg + rotation` for its arrow and `uprightRotation` for its icon.

## c. Pointer tool contract

The stage owns pointer input on the map and forwards it to the **active tool only**. A tool is a `*.tool.tsx` default
export of `ToolDefinition` (`shell/ToolRail/toolRegistry.ts`), which now also takes:

```ts
interface BoardPointerTool {
  onPointerDown?(e: BoardPointerEvent): void; // primary button pressed on the map
  onPointerMove?(e: BoardPointerEvent): void; // every move: dragging (buttons != 0) and hovering (buttons 0)
  onPointerUp?(e: BoardPointerEvent): void;
  onPointerCancel?(e: BoardPointerEvent): void; // press interrupted: 2nd finger, tool switched, browser took the pointer. No up follows.
  cursor?: string; // CSS cursor while active. Default: "grab" if allowsPan, else "default"
  allowsPan?: boolean; // plain drag on EMPTY map (no item under the pointer) also pans the view
}
interface ToolDefinition extends BoardPointerTool {
  id;
  label;
  icon;
  order?;
  shortcut?: string; /* one letter */
}

interface BoardPointerEvent {
  game: { x; y }; // already converted
  stage: { x; y }; // stage-local
  screen: { x; y }; // CSS px from the stage's top left
  button;
  buttons;
  pointerId;
  pointerType;
  shiftKey;
  altKey;
  ctrlKey;
  metaKey;
  target: { itemId: string; node: Konva.Node } | null;
  scale: number; // screen px per stage-local px right now
  pxToGame(lengthPx: number): number; // hit slop, simplification and snapping in screen pixels
  native: PointerEvent; // pressure, tilt, getCoalescedEvents()
}
```

Rules:

- The stage keeps navigation for itself: space + drag, middle-button drag, two-finger touch (pinch and pan), and the
  wheel (a mouse wheel zooms at the cursor; a trackpad two-finger scroll pans; pinch or ctrl + wheel zooms). A tool
  never sees these. If a second finger lands during a tool's press the tool gets `onPointerCancel`.
- Only the primary button is forwarded. Escape, Enter, Delete and so on are yours: add a `keydown` listener while your
  tool is active.
- The target of a press is fixed from down to up (what you grabbed), so a drag does not lose its item. On a hover
  move it is what is under the pointer. Hit testing reads canvas pixels, so hover targets are refreshed at most every
  40 ms.
- Switching tools in the middle of a press calls `onPointerCancel` on the tool that had it.
- No tool selected (`activeToolId` null) means the default Select / pan tool (`select.tool.tsx`, shortcut `V`).
- `shortcut` is one letter, case-insensitive, shown in the tooltip and set as `aria-keyshortcuts`. It is ignored while
  typing in an input, textarea, select or contenteditable, and with Ctrl, Cmd or Alt held. The keys `+ - 0 ` and the
  backtick belong to the stage.

```tsx
// src/board/drawing/arrow.tool.tsx
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";

let start: { x: number; y: number } | null = null;

const arrowTool: ToolDefinition = {
  id: "arrow",
  label: "Arrow",
  icon: (
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      {/* ... */}
    </svg>
  ),
  shortcut: "a",
  cursor: "crosshair", // allowsPan is off: space-drag still pans
  onPointerDown: (e) => {
    start = e.game;
  },
  onPointerMove: (e) => {
    if (start && e.buttons) {
      /* update the preview from start to e.game */
    }
  },
  onPointerUp: (e) => {
    if (start) {
      /* commit [start.x, start.y, e.game.x, e.game.y] */ start = null;
    }
  },
  onPointerCancel: () => {
    start = null;
  },
};
export default arrowTool;
```

**Marking items.** A layer tells the stage what a node is with `boardItem(id)` (it sets the Konva attribute
`boardItemId`). Put it on the outermost node of the item; the stage walks up from the hit shape to the first node that
has one and reports `{ itemId, node }` as `target`.

```tsx
<Group {...boardItem(token.id)} x={x} y={y}>
  ...
</Group>
```

## d. Stage access for export

```ts
import { exportViewAsDataUrl, getStageForExport } from "@/board/stage/exportStage";

getStageForExport(): Konva.Stage | null;   // the mounted stage; read-only use
exportViewAsDataUrl(options?: {
  pixelRatio?: number;             // default 2
  mimeType?: "image/png" | "image/jpeg";
  quality?: number;
  hideLayers?: readonly string[];  // layer ids left out, e.g. ["overlays"]
  background?: string;             // opaque fill behind the map; default transparent
}): string | null;                 // null when the board is not mounted
```

It exports the board as it looks now (current pan, zoom and side). Map images load with `crossOrigin="anonymous"` and
the host sends permissive CORS, so the canvas is not tainted; if something breaks that, `toDataURL` throws a
`SecurityError` and so does this call. With `VITE_MAP_IMAGES=off` the export contains the schematic.

## Other pieces

- **Map and callouts** are layers. The map is the image (drawn with `imageSmoothingQuality = "high"`, crisp at any
  device pixel ratio; the ratio is re-read when the window moves between screens) or, when the image is off or failed,
  the schematic: a labelled grid with the callouts as points. Callout names thin out instead of piling up (important
  ones first) and stay one size on screen.
- **Debug readout**: the cursor in game coordinates and the nearest callout. On in dev builds; the backtick key
  toggles it anywhere. `pointerTracker` (`pointerTracker.ts`) is the non-React source if you need the pointer position.
- **Board document**: the store always holds a BoardDoc (`boardSlice`: `setBoardMap`, `setBoardOrientation`,
  `clearBoardItems`, `createEmptyBoard`). Changing the map of a board with items asks first (`MapPicker`).
- **Testing** a layer or tool: render `<BoardStage width height layers={[yourLayer]} tools={[yourTool]} />`; jsdom has
  a fake canvas (`src/test/canvas.ts`). Dispatch `PointerEvent`s on `getStageForExport()!.container()`.

## Keyboard and gestures

| Input                                             | Does                             |
| ------------------------------------------------- | -------------------------------- |
| wheel (mouse)                                     | zoom at the cursor               |
| two-finger scroll (trackpad)                      | pan                              |
| pinch (trackpad, touch) / ctrl + wheel            | zoom                             |
| drag with Select / pan; space + drag; middle drag | pan                              |
| `+` `=` / `-` / `0`                               | zoom in / zoom out / fit the map |
| arrow keys (board focused), with Shift            | pan 48 px, 192 px                |
| backtick                                          | toggle the debug readout         |

Mouse wheel and trackpad scroll are told apart by what the event reveals (horizontal movement, fractional or
line-based deltas, a short stickiness); a trackpad scrolling only vertically in whole pixels looks like a mouse and
zooms. Dragging pans in every case.
