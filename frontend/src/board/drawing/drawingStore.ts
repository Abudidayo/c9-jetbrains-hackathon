import { create } from "zustand";
import type { GamePoint } from "@/maps";

/** Colours for strokes and notes. Chosen to read on every map: bright hues, plus white and black (which get a light outline). */
export const PALETTE = [
  { name: "White", value: "#FFFFFF" },
  { name: "Black", value: "#111111" },
  { name: "Red", value: "#FF4655" },
  { name: "Orange", value: "#FF9F1C" },
  { name: "Yellow", value: "#FFE14D" },
  { name: "Green", value: "#3DDC84" },
  { name: "Cyan", value: "#2EC5FF" },
  { name: "Magenta", value: "#E056FD" },
] as const;

/** Stroke widths: BoardDoc `width`, in stage pixels (screen pixels at zoom 1). See README ("Stroke width and zoom"). */
export const STROKE_WIDTHS = [
  { name: "Thin", value: 3 },
  { name: "Medium", value: 5 },
  { name: "Thick", value: 9 },
] as const;

export const DEFAULT_COLOR: string = PALETTE[2].value;
export const DEFAULT_WIDTH: number = STROKE_WIDTHS[1].value;

/** The note being typed into (a new one, or an existing one being edited). Not part of the board until committed. */
export interface NoteEditorState {
  id: string;
  /** True when the note does not exist in the board yet. */
  isNew: boolean;
  x: number;
  y: number;
  color: string;
  text: string;
  /** The text when the editor opened (empty for a new note). */
  original: string;
}

/** A selection rectangle in game coordinates (two opposite corners). */
export interface MarqueeRect {
  a: GamePoint;
  b: GamePoint;
}

interface DrawingUiState {
  /** Style for the next drawing or note (used when nothing is selected). */
  color: string;
  width: number;
  noteEditor: NoteEditorState | null;
  marquee: MarqueeRect | null;
  setColor: (color: string) => void;
  setWidth: (width: number) => void;
  setNoteEditor: (editor: NoteEditorState | null) => void;
  setMarquee: (marquee: MarqueeRect | null) => void;
}

/** UI state of the drawing tools. Board contents live in the app store; this holds only what is not part of a board. */
export const useDrawingStore = create<DrawingUiState>()((set) => ({
  color: DEFAULT_COLOR,
  width: DEFAULT_WIDTH,
  noteEditor: null,
  marquee: null,
  setColor: (color) => set({ color }),
  setWidth: (width) => set({ width }),
  setNoteEditor: (noteEditor) => set({ noteEditor }),
  setMarquee: (marquee) => set({ marquee }),
}));
