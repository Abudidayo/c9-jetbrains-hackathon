import type { ReactNode } from "react";
import { useBoardScale, type BoardScale } from "./zoom";

/** Hands what it draws the board's scale. Only what is inside the map knows it, not the component that draws the map. */
export function AtScale({ children }: { children: (scale: BoardScale) => ReactNode }) {
  return children(useBoardScale());
}
