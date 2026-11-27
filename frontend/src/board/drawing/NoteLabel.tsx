import { memo } from "react";
import type { Context } from "konva/lib/Context";
import type { Shape as KonvaShape } from "konva/lib/Shape";
import { Shape } from "react-konva";
import type { Note } from "@/contract/board-doc";
import { useBoardGeometry } from "@/board/stage/boardView";
import { boardItem } from "@/board/stage/boardPointer";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import { paintNote, paintNoteHit } from "./paintNote";

const NOTE_ATTR = "note";

function scene(context: Context, shape: KonvaShape): void {
  paintNote(context, shape.getAttr(NOTE_ATTR) as Note);
}

function hit(context: Context, shape: KonvaShape): void {
  paintNoteHit(context, shape.getAttr(NOTE_ATTR) as Note, shape.colorKey);
}

/** A note: an upright label with a constant on-screen size (it lives in a ScreenAnchor), top left on its point. */
export const NoteLabel = memo(function NoteLabel({ note }: { note: Note }) {
  const { gameToStage } = useBoardGeometry();
  const at = gameToStage(note);
  return (
    <ScreenAnchor x={at.x} y={at.y} {...boardItem(note.id)}>
      <Shape sceneFunc={scene} hitFunc={hit} perfectDrawEnabled={false} {...{ [NOTE_ATTR]: note }} />
    </ScreenAnchor>
  );
});
