import type { components } from "./schema";

export const inventedGame = {
  id: "invented:practice#one",
  source: "invented",
  added: false,
  map: "Ascent",
  started_at: "2030-01-01T12:00:00Z",
  event: "Invented scrim",
  stage: null,
  teams: [],
  score_scope: "all rounds in this game",
  missing: { stage: "No stage was recorded for this scrim." },
} satisfies components["schemas"]["Game"];

export const inventedGameList = {
  games: [inventedGame],
  unreadable: [{ added: false, id: "invented-other-game", reason: "The recorded final score could not be read.", missing: {} }],
} satisfies components["schemas"]["GameList"];
