import { createContext } from "react";

/** The place in the app header where a page can show its own details. Null outside the app shell. */
export const HeaderSlot = createContext<HTMLElement | null>(null);
