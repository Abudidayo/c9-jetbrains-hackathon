/**
 * The few canvas calls the painters use. Konva's `Context` (scene and hit) satisfies it, and so does a recording fake
 * in tests, which is how the painters are checked without a canvas.
 */
export interface Pen {
  save: () => void;
  restore: () => void;
  beginPath: () => void;
  closePath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => void;
  arcTo: (x1: number, y1: number, x2: number, y2: number, radius: number) => void;
  arc: (x: number, y: number, radius: number, start: number, end: number) => void;
  rect: (x: number, y: number, width: number, height: number) => void;
  fill: () => void;
  stroke: () => void;
  fillText: (text: string, x: number, y: number) => void;
  setAttr: (name: string, value: string | number) => void;
}
