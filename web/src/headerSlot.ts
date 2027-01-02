import { createContext } from "react";

/** The place in the app header where a page can show its own details. Null outside the app shell. */
export const HeaderSlot = createContext<HTMLElement | null>(null);

/**
 * The right end of the app header, where the open game shows who else is in it and the Share button
 * (docs/LIVE_SHARING.md). Null outside the app shell.
 */
export const HeaderPeopleSlot = createContext<HTMLElement | null>(null);
