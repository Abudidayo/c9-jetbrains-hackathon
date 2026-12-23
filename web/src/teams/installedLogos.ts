// Team logos `npm run fetch:assets` installed, by vlr.gg team ID. The folder is git-ignored and may be empty.
const files = import.meta.glob<string>("../map/game-assets/team-logo/*.png", {
  eager: true, import: "default", query: "?url&no-inline",
});

export const installedTeamLogos: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -".png".length), url]),
);
