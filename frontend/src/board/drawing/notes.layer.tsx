import { useMemo } from "react";
import type { Note } from "@/contract/board-doc";
import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { useVisibleBoardItems } from "@/notes/visibility";
import { useDrawingStore } from "./drawingStore";
import { NoteLabel } from "./NoteLabel";

/** Text notes. The note being edited is hidden: the editor sits in its place. */
function NotesLayer() {
  const items = useVisibleBoardItems(); // pinned notes outside their moment are neither drawn nor hittable
  const editingId = useDrawingStore((state) => state.noteEditor?.id);
  const notes = useMemo(() => items.filter((item): item is Note => item.kind === "note"), [items]);
  return notes.filter((note) => note.id !== editingId).map((note) => <NoteLabel key={note.id} note={note} />);
}

const notesLayer: BoardLayerDefinition = { id: "notes", order: LAYER_ORDER.notes, Component: NotesLayer };
export default notesLayer;
