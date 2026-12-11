import type { Tool } from "./drawings";

const paths: Record<Tool | "Undo" | "Redo" | "Clear", string> = {
  Move: "M6 3l14 9-6 1.8-3 6.2Z",
  Pen: "M4 18c4-8 6 3 10-5s4-4 6-7",
  Line: "M4 19 20 5",
  Arrow: "M5 19 18 6m-7 0h7v7",
  Rectangle: "M4 6h16v12H4Z",
  Circle: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  Text: "M5 6h14m-7 0v13",
  Eraser: "m5 15 8-9 6 5-7 8H8Z",
  Spike: "M8 3h8v3H8Zm4 3v3M5 9h14l2 3v5l-2 3H5l-2-3v-5Zm10 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  Vision: "M12 20 4 6a12 12 0 0 1 16 0Z",
  Danger: "m12 3 10 18H2Zm0 7v5m0 2.5v.5",
  Unsure: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM9.4 9.5a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2.9-1.2 1.8v.4m0 3v.1",
  Star: "m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1-5.4-2.9-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z",
  Flag: "M6 21V4h11l-2.5 4 2.5 4H6",
  Undo: "m9 5-5 5 5 5m-5-5h10a5 5 0 0 1 0 10h-3",
  Redo: "m15 5 5 5-5 5m5-5H10a5 5 0 0 0 0 10h3",
  Clear: "M5 7h14m-10 0V4h6v3M7 7l1 13h8l1-13",
};

export function DrawGlyph({ name }: { name: keyof typeof paths }) {
  return <path d={paths[name]} fill={name === "Move" || name === "Vision" ? "currentColor" : "none"}
    fillOpacity={name === "Vision" ? .25 : undefined}
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />;
}

export function DrawIcon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><DrawGlyph name={name} /></svg>;
}
