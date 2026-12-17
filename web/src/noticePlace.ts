import { createContext } from "react";

/**
 * Where a page shows the hosted site's notices instead of the page footer: the game review fills the window, so it
 * gives them the foot of its tools column. Null when the site has no notices (everywhere but the hosted site).
 */
export const NoticePlace = createContext<((element: HTMLElement | null) => void) | null>(null);
