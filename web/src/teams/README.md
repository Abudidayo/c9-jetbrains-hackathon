# Team logos

`team-logos.json` maps public team names to the logo vlr.gg shows for each team (D-039). Each entry has the team's
`name`, other ways it is written (`aliases`), its vlr.gg team ID (`vlrTeamId`), the logo's address (`logoUrl`) and, for
a dark logo, `invert: true` so it is drawn light on the app's dark panels.

- **Source:** the participant lists of the four VCT 2026 Kickoff events on vlr.gg (Americas, EMEA, Pacific, China),
  which hold every partner team of the four leagues, including Cloud9 and Team Liquid, the teams of the invented
  sample. Compiled by hand on 2026-12-14 from those four public pages, with the Cloud9 and Team Liquid team pages
  checked against them. The list holds nothing from the match data.
- **Install:** `npm run fetch:assets` downloads every logo on the list once (six at a time, each
  given up after 15 seconds) into the git-ignored `src/map/game-assets/team-logo/`, named by vlr.gg team ID, and lists any
  that fail. A logo that fails is removed if an earlier run installed it, so the team shows its initials, not an old
  picture. Nothing is requested while a
  game is reviewed, so the downloads say nothing about which games the coach has. Logo images are never committed.
- **Lookup:** `teamLogos.ts` matches a recorded team name to the list ignoring case, accents, spaces (written or
  not), punctuation and a trailing "Esports" or "Gaming". A team with no match, or whose logo isn't installed, shows its initials.
- **Adding a team:** add an entry by hand from the team's public vlr.gg page and run `npm run fetch:assets`. Don't add
  a scraper. vlr.gg's terms (https://www.vlr.gg/terms) forbid scrapers and data-gathering tools, and the logos are
  their owners' trademarks.
