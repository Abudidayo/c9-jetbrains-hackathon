import type { RefObject } from "react";
import { DrawIcon } from "./DrawIcon";
import type { DrawingEditor } from "./useDrawingEditor";

/**
 * Where a drawing is dropped to delete it. It shows in the map's bottom-left corner while a drawing is carried,
 * clear of the Appearance button (top-left) and little homie (bottom-right). The drawing layer reads its place from
 * `area`. A screen reader hears what was erased, since the drawing is simply gone.
 */
export function EraseArea({ editor, area }: { editor: DrawingEditor; area: RefObject<HTMLDivElement | null> }) {
  const { carry, erasedNote } = editor;
  return (
    <>
      <div ref={area} className="draw-erase" aria-hidden="true" data-shown={carry !== null} data-over={Boolean(carry?.over)}>
        <DrawIcon name="Clear" />
        <span>Drop to erase</span>
      </div>
      <p className="draw-erased" role="status">{erasedNote}</p>
    </>
  );
}
