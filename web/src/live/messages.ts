import type { components } from "../api/schema";

type Schemas = components["schemas"];

/** What the live connection carries (docs/LIVE_SHARING.md). Every shape comes from the service. */
export type FromPage = Schemas["FromPage"];
export type ToPage = Schemas["ToPage"];
export type LivePerson = Schemas["LivePerson"];
export type LiveSpot = Schemas["LiveSpot"];
export type LiveCursor = Schemas["LiveCursor"];
export type LiveZoom = Schemas["LiveZoom"];

/**
 * The colours of people, by `LivePerson.colour`: bright enough on the dark map, and never the teams' teal or red, little
 * homie's purple, or the drawings' white and sand.
 */
export const personColours = ["#ff9f45", "#5aa9ff", "#ff7ac2", "#b7e04b", "#ffd60a", "#7c9cff", "#e0894f", "#5fd068"] as const;
