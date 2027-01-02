# Decisions

One entry per decision. Status is **Accepted** (agreed by both developers or forced by a hard constraint) or
**Proposed** (needs the other developer's agreement before code depends on it). Add new entries at the bottom.

Decisions D-001, D-002 and D-006 to D-022 belonged to an earlier plan and were removed on 2026-12-07. The numbers are
not reused.

## D-003 Everything built from the data goes to git-ignored `data/` - Accepted

Nothing the app writes from the licensed data may land in a tracked folder (DATA_LICENSING rule 3). The data repo
defaults to a sibling of this repo; extracts, logs and metrics default to `data/` at the repo root.

## D-004 Repository - Accepted

`Abudidayo/c9-jetbrains-hackathon` on GitHub, code only, MIT licence (OSI, required by the competition). Private for
now; to be made public before submission, after a final restricted-data check. Shared JetBrains project settings
(`.idea/` minus per-user files) and `.junie/` may be committed as IDE evidence once reviewed for secrets and local
paths.

## D-005 Restricted-data guard - Accepted

Pre-commit hook plus CI job running `scripts/check_no_restricted_data.py` (DATA_LICENSING, "Guard rails").

## D-023 Product: Team Scouter, built from the prototype - Accepted

VALORANT category. The product is Team Scouter as described in `PRODUCT.md`: My team, Library, game review (Replay,
Utility by ability, Stats with Duels and Economy, Heatmap, Evaluations) and little homie. The clickable prototype is
the source of truth for look and behaviour. No screen for combos, lineups or first kills. Abudi agreed the design on
2026-12-07 and Jessica on 2026-12-14.

Changed on 2026-12-14 (C9-79), proposed by Jessica and agreed by Abudi: this said "Out: combos, lineups, first kills".
Little homie now answers about ability order (combos) in its chat (D-038), so the line says there is no screen for
them. The lineup library isn't coming back, so little homie doesn't answer about lineups (D-062). First kills stay out
of little homie too.

## D-024 Stack - Accepted

Decided by Abudi as Foundation owner on 2026-12-08 (C9-60). The app is a quick prototype for the hackathon, not a
product built to scale, so the stack favours speed.

- **Web app:** React + TypeScript + Vite + Tailwind. It only shows data; it does no counting of its own.
- **Data service:** Python (uv, ruff, pytest) with FastAPI, bound to `127.0.0.1`. It reads the match data and does all
  the number crunching (rounds, economy, duels, utility, heatmaps). Python is a must here.
- **One source of truth for data shapes:** the Python service defines them; the TypeScript types are generated from
  its OpenAPI schema, never written by hand, so the two sides cannot drift. `docs/API_CONTRACT.md` describes them.

## D-025 Earlier research code removed - Accepted

The `backend/` folder from the research phase (data reading code, the pattern engine, its tests) and
`scripts/check_golden.py` were removed on 2026-12-07 at Abudi's request. Team Scouter is built new from the Foundation
issue. The old code remains in the git history if a piece of it is ever needed.

## D-026 How work is tracked - Accepted

Linear, project "Team Scouter - web app". One big issue per feature with its sub-issues nested under it. Foundation is
done first by one person and unlocks the rest. Whoever takes a big issue owns all of its sub-issues. Open decisions
sit on the big issue they affect and are recorded here once settled.

## D-027 Team colours - Accepted

Decided by Abudi on 2026-12-08 (C9-60). The coach's team is always teal (`#2fd9b6`) and the opponent is always red
(`#ff4655`), fixed for the whole game. Colours do not swap by side at half-time. The app's own accent (links, the
chosen tab) stays Cloud9 blue.

Changed by Abudi on 2026-12-11: the coach's team was Cloud9 blue and is now the prototype's teal.

Changed on 2026-12-16 at Abudi's request ("match the board"): the game cards in the Library and on My team no longer
colour the teams. They name both teams in the same off-white, as the Library board does, so the colours are for the
game review. D-041 still decides which team takes the coach's colour there.

Which team is the coach's in this build: D-041.

Changed by Abudi on 2026-12-31 with the new look (D-063): the teal and red are now `#33d2b4` and `#f4686c`, the
app's accent is bone instead of Cloud9 blue, and the cards may colour the result again, from the coach's side.

Changed by Abudi on 2027-01-01 (D-066): the teal is brighter, `#13ebc9`, so it stands out on the map as much as the red.

## D-028 The Library includes original and added games - Accepted

Decided by Abudi on 2026-12-08 (C9-62). Every game in the configured match collection appears automatically. A coach
can add a game from another local file or folder. Imported game files are an exception to D-003. The service keeps
its copy in the coach's application data folder and requires any configured location to be outside the repository.
Each game appears once by game ID. Only a game added this way can be removed. The original match folder stays
read-only. Removing a coach's saved work is a separate action.

## D-029 Game art is installed in full during setup - Accepted

Setup downloads the complete public VALORANT map and agent catalog into a git-ignored folder on the machine.
A request for a particular map or portrait during review would reveal information about the coach's games.
Every screen loads game art locally. Missing art uses a placeholder and a plain-language message. The web README and
developer console give the install command.

## D-030 Sign in with Auth0 - Accepted

Abudi decided on 2026-12-07 that the app has a sign-in screen using Auth0 (C9-80). Jessica, as owner of C9-80, settled
its open questions on 2026-12-09:

- **How it works:** the coach types their email and password on our own sign-in screen, as drawn on the prototype's
  Sign in board. The local data service sends them to Auth0 and, once Auth0 accepts them, keeps its own session on the
  coach's machine. The browser never talks to Auth0. The Auth0 application is a Native app with no client secret, so a
  packaged copy needs no secret either. After signing in, the app works without the internet.
- **What Auth0 sees:** only who is signing in: email, password and the team name typed when creating an account. No
  match data and nothing made from it. Auth0 settings live in a local `.env` file that is never committed.
- **Judges:** both. Anyone can create an account, and judges also get a ready-made login in the submission notes. That
  login is never written in the repository.
- **The public version with the invented sample game** (the hosted site, C9-88) opens straight away, without signing
  in. Its service reads only the invented sample and keeps no coach work, so it has nothing to protect.
  Since 2026-12-21, asking little homie on that site is the one thing that needs a sign-in (D-060).
- **Ways to sign in:** email and password only. No Google sign-in.

## D-031 What counts as a fight in Duels - Accepted

Decided by Abudi on 2026-12-09 (C9-63). One kill between players on opposing teams counts as one fight. The killer
wins the fight. Teamkills and self-kills are excluded. The count uses the corrected round replay, including its
kill reversals and round rollbacks.

## D-032 The kind of round - Accepted

Decided by Abudi on 2026-12-10 (C9-64), using the rule from the clickable prototype. One function, `buy_kind` in
`service/scouter/economy.py`, names the kind of round, and nothing else in the service or web app may repeat the rule.
The thresholds are in that file and in the `rule` object of every economy response.

- **Pistol:** rounds 1 and 13, the first round of each half. Overtime rounds are never pistol rounds. The round number
  decides it, so a pistol round is named even when its loadout value was not recorded.
- **Otherwise by the team's loadout value at the end of the buy phase:** full buy at 17,500 or more, half buy from
  10,000 up to 17,499, eco below 10,000.
- **Missing loadout value:** the kind is `null` with a reason in `missing`. It is never counted as zero or as an eco.
- **Per team, not per player:** the rule reads the team total. Each team is named separately in each round.
- **Never tied to who won:** the economy response carries no round winner and no win rate by kind of round.
- **Like for like:** little homie finds rounds by this kind and the same definition applies in every game
  (`docs/research/assistant-harness.md`).
- **"Bought", as on the board (Abudi, 2026-12-15):** each team's block for the chosen round is headed "<team> bought"
  and its player rows have no heading row on screen, as on the prototype. The column names stay for screen readers. A
  row still holds saved and gifted gear, which the value's hover says, as the data doesn't say who paid.
- **The Economy view (Abudi, 2027-01-01, D-065):** a line for each team over the rounds, with the kinds of buy named
  beside it, and under it what each team bought in the chosen round. It sits in the side panel beside the map, like
  every other view. The squares of D-063, in a wide panel, are gone. It still says nothing about who won. Each team's
  block is now headed by the team's name alone where the panel is narrow; screen readers still hear "bought".

## D-033 Parts of a round - Accepted

Decided by Abudi on 2026-12-11 (C9-65). A round has two parts: before the spike is planted and after it. One function,
`round_part` in `service/scouter/round_parts.py`, names the part of a moment, and nothing else in the service or web
app may repeat the rule. Utility and Heatmap both use it.

- **Before the plant:** every moment before the spike is planted, and every moment of a round with no plant.
- **After the plant:** from the moment the plant completes to the end of the round. A moment at the same time as the
  plant is after it.
- **The plant time is the one the Replay uses:** the first completed plant in the round's corrected event list
  (`player-completed-plantBomb`), on the Replay's round clock, which counts seconds from the start of the round. A
  plant that was reversed does not count.
- **Counted over the rounds that have the part:** every round has a part before the plant, but only a round with a
  plant has a part after it. A count of the after-plant part is over the rounds with a completed plant, so "4 of 5"
  and not "4 of 12". The comparison with the plant time uses the unrounded times.
- **Not a count of seconds:** the parts are not "first 20 seconds" or "late round". Any such time bands are the
  screen's reading of the recorded times, not a rule in the service.
- **Never tied to who won:** a part describes when something happened. It says nothing about why the round was won.

## D-034 When a use usually happens (Utility) - Accepted

Decided by Abudi on 2026-12-11 (C9-49). One function, `usual_time` in `service/scouter/utility.py`, says when an
ability is usually used, and the screen only puts its answer into words.

- **Time after the barriers drop:** the time is the in-game timer, counted from the moment the barriers drop (the
  end of the buy phase). A use before the drop is said as such ("5 seconds before the barriers drop"), never as 0:00.
- **Fewer than four timed uses:** the range covers all of them, said as "between 0:05 and 0:40".
- **Four or more timed uses:** the range covers the middle half, the 25th to the 75th percentile by nearest rank,
  said as "usually between 0:05 and 0:20".
- **Five-second steps:** the bounds are widened to whole five-second steps, so the range always holds the uses it
  says it covers.
- **Always counted over:** the screen always says how many timed uses the range is counted over ("3 of 4 timed
  uses"). A use whose round did not record when the barriers dropped has no time and is named, not counted.
- **One side at a time:** Decided by Abudi on 2026-12-17: "should NEVER see both sides for utility section, only attack
  or offense" (he means attack or defense). The Utility tab has no "both sides" choice: the side is Attack or Defense.
  It opens on the side the team shown played first in the game (its side in its first round with a recorded side), or
  Attack when no round recorded one; a side the coach picks stays when the team changes. Every Utility view (the map,
  the counts, the lists and a snapshot of them) is for that one side and says so ("attack rounds"). The web never asks
  the service for all sides of Utility, though the service still can; a snapshot saved before this change with no side
  is drawn on the team's first side.

## D-035 When a heat picture is thin (Heatmap) - Accepted

Decided by Abudi on 2026-12-11 (C9-50). The rule is `THIN` and `thinPicture` in `web/src/review/heatmap/heatDrawing.ts`,
and nothing else may repeat it.

- **Thin:** a picture built from fewer than 5 rounds, or fewer than 30 moments (10 kills or 10 deaths for those
  layers), is thin. It is judged by the rounds the layer shown was counted over (its own `counted_over`), not the
  team's or player's, as positions can be counted over fewer rounds than kills and deaths.
- **Main map:** a thin picture is drawn fainter, with a plain warning that says what it is built from and what a clear
  picture needs.
- **Small maps:** every player's small map is drawn on one scale, so the same count is as bright on every small map. A
  thin player's small map is never drawn on a scale of its own. It carries no badge over its picture, as on the
  board (Abudi, 2026-12-15): its label and hover text say it is too few to read much into.
- **Heat only on the map picture:** heat is kept to the floor the map picture shows. With no picture (pictures turned
  off or missing) no heat is drawn on the main map or the small maps, and the screen says "Heat needs the map
  picture". The counts, the busiest places and the text summary are still shown.

## D-036 Where an evaluation is kept - Accepted

Proposed on 2026-12-11 (C9-51) and decided by Abudi on 2026-12-14.

- **On this machine, with the coach's other work:** the local service keeps each game's evaluation as one JSON file in
  the coach-work folder (`data/coach-work/` at the repository root, git-ignored, or `SCOUTER_STORE_DIR`), next to the
  game's drawings. It is read with `GET` and saved whole with `PUT /work/games/{game_id}/evaluation`. It never holds
  match data, so it can stay after the hackathon data is gone. A new evaluation's title is empty: the page shows the
  match (teams, map and date) in its place, and only a title the coach types is saved.
- **One shape, owned by the service:** the evaluation is a title and a list of blocks: heading, body text, snapshot and
  little homie's text, each with its own ID. The service refuses a block it can't show. Snapshots come from the camera
  (C9-54, D-037). Little homie's text (after C9-46) is in the shape already, so the page shows it when it is there,
  but nothing adds it yet. Each text holds up to 20,000 characters and an evaluation up to 500 blocks; the page says
  when a text or the block count is over and sends nothing until it fits. An evaluation saved in the earlier shape (a
  list as its content) is read as blocks, and a saved one over the limits still opens so the coach can shorten it. One
  that can't be read shows as unavailable on its own card only.
- **Saved as the coach writes:** typing is saved after a short pause and every other change straight away, one save
  after another, so the last change wins. Leaving the review sends what is waiting. The game cards wait for a save on
  its way, so a card always shows the status the coach just set. Changes that could not be saved, even after the coach
  has left the review, are kept in the tab and offered again when the evaluation is next opened. While a change is
  not saved yet, wherever the coach is in the app, the browser asks before the page closes. A save only replaces the
  version it was made from: if another tab saved the evaluation in between, the two are put together block by block
  (`web/src/review/evaluation/mergeEvaluation.ts`). A block changed on one side keeps that change, a text changed on
  both keeps both sides' words (2027-01-02; the same word put in by both at the same place at once goes in once), a
  block removed on one side stays removed unless the other side changed it, and new blocks from both sides stay. If the
  other tab
  locked it in, nothing of this tab's changes is saved: they stay on the page with "Locked in elsewhere. Your changes
  are not saved." and one button, **Unlock and save** (2027-01-02). Coming back to the tab reads the evaluation again.
- **The status is the coach's:** Not started, In progress or Done. It moves to In progress on the first save of an edit
  and never moves to Done by itself. Once the coach has chosen a status, or an evaluation is saved, it only changes
  when the coach changes it. The coach's first choice is saved even when it is the status already shown.
- **Proposed, for Abudi to confirm:** when an evaluation is Locked in, the note's "Unlock and save" puts it back
  to Drafting and adds the snapshot in one save. If another tab locks it first, the note waits for that click.
- **The hosted sample site keeps nothing:** its service has no coach-work routes and takes no writes from visitors
  (D-030). The page keeps the evaluation in the tab's memory and says so: "Kept in this tab only. Reloading the page
  clears it." Nothing is written to browser storage.

## D-037 What a snapshot keeps - Accepted

Proposed on 2026-12-11 (C9-54) and decided by Abudi on 2026-12-14.

- **Where it came from, not a picture:** a snapshot keeps a description of the view: the tab, the round and moment,
  the box on the map, the filters and the part (a duels pair, a team's buy in a round, a player's small heat map).
  The Stats tab's map keeps its view (Duels or Economy) and the Duels cell whose fights it showed. It
  keeps no picture and no number. Each time the evaluation opens, the picture is drawn again from the service's match
  data, the same way the review draws it. So the evaluation still holds no match data (D-036), and it stays small.
- **Panels are parts too (2026-12-15):** the map is clicked for the whole map, with no Whole map button, and each
  panel can be taken whole: `utility_choice`, `utility_places`, `duels_table`, `economy_chart`, `economy_player`,
  `heat_players`, `heat_notes` and `round_team`, each drawn again by the panel's own code.
- **Box in game units:** a box on the map is kept in the map's own coordinates, as the drawings are, so it is the same
  place whichever way the map is turned. The coach's drawings that show in the box (any part of a line, an arrowhead,
  a ring or a label's plate) are copied into the snapshot as they were, up to 200,000 characters of them written as
  compact JSON; the note says so in plain words when a snapshot holds more, and one saved with more before the limit
  still opens and saves as it is. Each
  side of a box is at least an eighth of the map, so a straight or short drag still takes a box whose picture reads.
- **One shape, owned by the service:** the view is a `SnapshotView` with a `kind` for each place a snapshot comes
  from. The service refuses an unknown kind, a missing or extra field and a box with no area in a save. A saved
  snapshot it can't read (one from before the camera kept a view, or one this version no longer knows) opens with its
  note and no picture, so it never hides the rest of the evaluation.
- **Missing shows as missing:** when the data a snapshot needs is not there (the map picture is not installed, the
  round, player or pair is not in the record, an answer can't be loaded), the picture says so in words. It is never
  drawn empty and never shows a zero.
- **Titles in the screen's words, without counts:** "Map - B Lobby, round 12, 0:32", "Duels - Ana vs Cy", "Economy -
  North bought, round 12". The prototype puts scores in some titles; they are left out so the saved text holds no
  number counted from the match.
- **Open in review** goes back to the tab, round, moment and filters. The tabs that show the round bar without
  drawing a moment (Utility, Heatmap, Duels, Economy) keep where the bar was too. A box goes back to the whole map, which the
  review always shows.
- **Saved before it says so:** a snapshot joins the evaluation only once the service has it. Until then the note stays
  open; if it was not saved, the note keeps its text and says why in plain words. A snapshot the service refuses is
  left out, so it never holds up later saves.
- The cost: a snapshot shows what the data says now. A game whose record changes (a re-import) changes its
  snapshots. A bitmap would keep the old look, but it would be match data kept in the evaluation. The data behind
  the pictures is asked for once per visit to the review, so a re-import shows on the next visit.
- **The in-game clock (2026-12-16, Abudi):** a snapshot of a moment in the Replay (the map or a team's roster) says
  what the in-game clock showed then, on a line under its title:
  - "Buy phase: 0:05 left" before the barriers drop;
  - "1:12 left in the round" after they drop;
  - "Spike planted: 0:32 of 0:45 left" after the plant;
  - "Spike defused", "Spike exploded" or "Round over" once the spike or the round has ended.

  The service sends each round's `clock` (`service/scouter/round_clock.py`). It is built from the recorded barrier
  drop, plant, defuse, explosion and round end, and from the game's fixed timers: 1:40 after the barriers drop and
  45 seconds on the spike. The line is worked out again each time the snapshot is shown and is never saved, so the
  title holds no time taken from the match, and snapshots saved earlier show it too. New titles no longer carry the
  moment ("Map - B Lobby, round 12"). When the barrier drop or the plant time wasn't recorded, or the round's times
  were moved, the line says the time left is unknown and why, never 0:00. Snapshots from the other tabs draw no
  moment, so they have no clock.

## D-038 How little homie works - Accepted

Jessica answered the five open points of C9-79 on 2026-12-11 and Abudi agreed on 2026-12-14. The design is
`docs/research/assistant-harness.md`; this entry records what was settled.

- **Other teams' games:** little homie reads them when the question needs them. A question about another team ("How
  would Sentinels play defense on this part of the map?") reads that team's games, even when it is not in the open
  game. A question about how teams play against a setup ("How do teams get onto B against this?") reads every team's
  rounds that look like the open one (`find_similar_rounds`, then `responses_to`), split per team, on the same map
  unless the coach asks for others. It only reads games in the library on this machine.
- **Answers the map can't show go in the chat:** a tool does not stay out because no map or panel can show its
  answer. `ability_order`, `responses_to`, `compare` and `suggest_briefing_card` answer in the little homie chat as a
  few short lines or a small table, each count with its sample and round chips, and go through the same checker.
  There is no briefing page.
- **Same numbers as the panels:** each Count tool uses the counting code of the panel its facts open in (Duels,
  Economy, Utility, Heatmap or Replay), so a number in an answer and the number on screen always agree.
- **Still out:** `highlight`, now part of `open_view`; `find_lineups` and `suggest_lineup`, which need a lineup
  library (it isn't coming back, D-062); and first kills, so `count_kills` does not split by first kill.
- **Under the minimum number of rounds:** the answer says it is only a few rounds, for example "2 of 2 eco rounds,
  only a few rounds", and uses no habit word such as usually, always or most. The minimum is 4
  (D-062).
- **Game state:** what was happening in the game when the coach asks or takes a snapshot with the camera: the game's
  details (teams, map, date), the round and replay time, score and buys, who is alive and where, and what has
  happened in the round so far. A snapshot keeps the game state from the moment it was taken, and "snapshot" only
  ever means what the coach takes with the camera.
- **One sub-issue per part:** each part of the spec is built under one sub-issue of C9-71 (section 2 of the spec,
  "Build parts"). The points that were still open are settled in D-062.

## D-039 Team logos come from vlr.gg, installed at setup - Accepted

Decided by Abudi on 2026-12-14. The match data has no team logos, and the prototype shows one beside every team name.

- **The list:** `web/src/teams/team-logos.json` maps public team names, and other ways they are written, to each
  team's vlr.gg logo address. It covers every VCT partner team of the four leagues (Americas, EMEA, Pacific, China),
  Cloud9 and Team Liquid among them, and was compiled by hand from public vlr.gg pages. It holds nothing from the
  match data. `web/src/teams/README.md` gives the source and date.
- **Install:** like the game art (D-029), `npm run fetch:assets` downloads every logo on the list once into the
  git-ignored art folder and lists any that fail. No logo is requested while a game is reviewed, so the downloads say
  nothing about which games the coach has. Logo images are never committed.
- **Shown:** a team is matched by name or alias, ignoring case, accents, spaces, punctuation and a trailing "Esports"
  or "Gaming". A team with no match, or whose logo isn't installed, shows its initials. Team colours stay as D-027.
- **Public sample:** the hosted site installs the logos the same way at build, so the invented sample shows the real
  Cloud9 and Team Liquid logos.
- **Risk, accepted by Abudi:** vlr.gg's terms (https://www.vlr.gg/terms) forbid scrapers and data-gathering tools, and
  team logos are their owners' trademarks.

## D-040 Kills in an area are counted on the Heatmap - Accepted

Decided by Jessica on 2026-12-16 (C9-39, part 3b). None of the issues asked Duels to count by place: Duels counts
fights between two opposing players and who won them (C9-63, C9-44), and the Heatmap shows where players were
(C9-66, C9-50), with layers for kills and deaths.

- **`count_kills` counts with the Heatmap:** it counts kills and deaths with the Heatmap's kills and deaths layers
  and opens in the Heatmap, not Duels, so a number in an answer and the number on the Heatmap agree. The spec's
  table and the Harness board say so.
- **Areas:** `count_kills` and `position_heat` name each square of the Heatmap by the named place nearest its
  centre, as the Heatmap names its squares (`busiestPlaces` in `web/src/review/heatmap/heatDrawing.ts`). An area's
  count adds up its squares.
- **Weapon:** kills carry the gun inside the service (D-051). `count_kills` still doesn't split by weapon.
- **Time in the round:** the part of the round, before or after the plant (D-033). No seconds windows.
- **What the Heatmap doesn't draw:** a moment, kill or death with no recorded place, or a kill or death with no
  recorded team, isn't drawn on the Heatmap, which draws the rest of the round and says how many it left out. On a
  player's count, a kill or death with a blank player ID may be the player's too. So a round with one counts for the
  areas where the rest was drawn, and is left out of the other areas, with the reason: it may have been there. No
  area's count of moments, kills or deaths, their total or an area's share is known then, so none is given.
- **What a claim can say:** a count is about its team or player alone. The checker turns down a claim on one of
  these counts that names another player, or points at players without naming them, such as "opposing players" or
  "a teammate"; an agent other than the one the records give the counted player in every game of the count the claim
  gives, or one that isn't right after the player, as in "Kite (Sova)", since "killed a Sova" may be another
  player's; a weapon, the spike, an ability, or what the players did there, such as "held" or "lurked". Any other
  team, the round set's team too, or words such as "the other team", come only after "against" or "vs", at the end
  of their sentence. A count is over rounds, not moments, places or any other word. A share is of the counted team's
  or player's own moments, kills or deaths, not of everything in the area, and "his", "its" or "their" is of the team
  or player named last before it; a player's share isn't the team's ("for the team"). On a count of the round set's
  other team, a side word is that team's side: over Cloud9's defense rounds, Team Liquid was on attack. A count with
  no area in it backs no claim. The words for weapons, the spike, abilities, what players did and players not named
  are lists of common wordings, as Jessica accepted for the checker's word lists on 2026-12-15.

## D-041 Cloud9 is the home team in this build - Accepted

Decided by Abudi on 2026-12-15 ("Keep Cloud9 fixed and let me browse other teams").

- **Why:** the hackathon build is for Cloud9's coaches, so Cloud9 is their team wherever it appears.
- **How:** Cloud9 is found by name in one place, `cloud9In` in `web/src/teams/cloud9.ts`, matching "Cloud9" or "C9"
  the way logos are matched (D-039). `homeTeamIn` in the same file picks the coach's team among a game's teams:
  Cloud9 when it played, otherwise the saved team.
- **What it overrides:** a saved team. When Cloud9 is in the Library, My team opens on Cloud9 and the coach can browse
  other teams but not make one of them their team. In a game Cloud9 played, Cloud9 takes the coach's colour (D-027)
  even when another team is saved. In a game without Cloud9 the saved team still applies.
- **Undo later:** for a build for any team, drop the Cloud9 lookup from `homeTeamIn` and from My team, so the saved
  team decides everywhere, and remove this entry's override.

## D-042 Home rosters and evaluation sharing - Accepted

- When both Cloud9 and Cloud9 GC are available, My team offers both rosters. A switch changes the current
  view without overwriting the coach's saved team. A game with either roster treats that roster as home.
- Replaced on 2027-01-02 by D-069: Copy link copies at once, with no checklist and no Public title. A title or note
  that names the match, by the rule below, is left out, and the notice says so. What goes in the link is unchanged.
- Copy public link shows the coach a checklist of heading and body text. The selected text goes into
  a read-only URL fragment. The reader has no connection to the local service. It neither loads a game nor
  accepts writes. Snapshot titles, images, notes on snapshots, match references, status, team IDs and assistant
  blocks are excluded. Coaches must exclude private or restricted text before copying.
- The Public title starts as the saved evaluation title (2026-12-16, Abudi: sharing failed "even when I already have
  a title") when that title does not name the match. A title or a note names the match when it holds the whole match,
  the other team's name (both teams' when the coach's team is not known), the day it was played ("1 Jan 2030",
  "1 January 2030", "2030-01-01") or the final score ("13-11", either order). Such a title leaves the box empty, with
  "Your title names the match, so type a public one." Such a note is left out of the checklist. The coach's own team
  name and the map alone do not name the match. The coach can edit the Public title; it is never saved back. This
  replaces the 2026-12-15 rule that the box was always empty.
- The link is a fixed copy. It cannot be revoked. Deploy only the standalone reader in
  `web/public/evaluation/` to the viewer host. Do not upload the checkout or the local data directory.

## D-043 How the map is turned and named (Appearance, C9-57) - Accepted

Area names decided by Abudi on 2026-12-16 ("match the board"). View from decided by Abudi on 2026-12-16, over the
board: "Defender and attacker spawn should always be bottom and up ... never left and right."

- **View from:** the spawns are always at the top and bottom of the map, never left and right, on every map. Attacker
  side puts the attacker spawn at the bottom and the defender spawn at the top; Defender side turns the map half round,
  so the defender spawn is at the bottom. Each map is turned in quarter turns by where its spawn callouts sit
  (`getOrientation` in `web/src/map/orientation.ts`). This overrides the board, which shows Ascent as the picture comes,
  with its spawns left and right. A map without both spawn callouts cannot be put on a side, so it is shown as the
  picture comes from either side. Drawings, snapshot boxes and highlights are kept in game units, so they stay on the
  same map spots whichever way the map is turned.
- **Area names:** the map names only its main areas, in short words, as the board does on Ascent: each site with its
  Main (or its Long and Short when it has no Main) and its Lobby, Mid once, and both spawns, plus Market on Ascent. They
  are picked from the valorant-api.com callouts in `mainAreas` (`web/src/map/callouts.ts`). Everything else that names
  a place (a heat map's busiest places, a snapshot or highlight box, Utility's places) keeps the full callout names.
  Four names sit off the map in the public data (Summit's attacker spawn, Corrode's A Main and A Lobby, Breeze's A
  Lobby). `web/src/map/data/callout-fixes.json` puts each in its room, for the map and the match service alike.
- **Map key:** Abudi, 2026-12-16, removed the lines above the replay map to give it room ("I want the map to feel a
  bit bigger"). The facts moved into the Appearance menu's Map key. On 2026-12-17 Abudi found the key wordy ("too much
  text remove"), so the key is a compact legend: each entry is a small drawing of the mark itself (the team's colour, the
  X of a death, a cast tag, a dashed tag, the arrow on a face, a travel cone) and two to six words ("Cast from here, not
  landing", "Placed from afar, spot unknown", "Estimated movement", "Moving this way", "Way of travel"). The honesty facts
  stay (a cast spot is not a landing spot, an estimate is an estimate, where utility placed from afar acted is not in the
  data); what needs more words than that is in the entry's hover title. Only the marks the round on screen draws are
  listed. The spike's state (such as "Spike carrier unknown") stays as a line. Only what is missing, such as a player with
  no position or map art that isn't installed, stays above the map. Snapshot pictures keep the key in their caption.
- **Faces on exact places:** Abudi, 2026-12-16: a player's face is always drawn exactly on their recorded or estimated
  place, never spread apart, and with no lines or dots back to a place ("I should not see that ever"). Faces of
  players standing close overlap; the hovered or focused face is drawn on top and the tooltip still names the player.
  Faces are smaller so a group stays readable: 36 map units for Medium (Small and Large keep the prototype's ratios,
  26.4 and 48), down from 48. Changed by Abudi on 2027-01-01 (D-066): Medium is 48 again, Small 36 and Large 62.4.
- **Arrow on a face:** Abudi, 2026-12-16. The feed records no facing or view direction for players, only an aim at a
  cast, so the arrow shows the way the player is moving: the heading Smooth estimates between recorded places, the
  same one the travel cones use. It shows only in Smooth, while the player moves at a tenth of a run or faster on a
  known way, and fades with the speed. Standing, on an unknown way, dead, or in Recorded spots and Routes, there is
  no arrow. The Map key says "Moving this way", and its hover title "The way the player is moving, not where they look". This brings back
  an arrow removed on 2026-12-15 to match the prototype.

Changed by Abudi on 2026-12-31 with the new look (D-063): the Appearance menu and its Map key moved into the round
player's settings, behind the gear, and nothing sits at the map's top right. Area names became four choices, called
Callouts as the players do: None, Sites, Main (the names above) and All (every place on the map).

## D-044 Fights in an area are counted by count_kills - Accepted

Decided by Jessica on 2026-12-16 (C9-39, part 3c).

- **Why:** the Duels panel has no places. The Heatmap is where kills and deaths have an area (D-040).
- **Duels:** `duels` counts which rounds two opposing players fought in, how many fights they had, and how many
  each player won. A fight is one kill between the players.
- **Fight wording on Duels:** a claim names both players and makes the winner clear, as in "Fern won 2 of 3 fights
  against Kite over 12 rounds" or "Kite died to Fern 2 times over 12 rounds". Fight counts use the player's wins
  and the pair's fight total, and say the rounds they were counted over. A round named with a winner must contain
  a fight that player won against the other, and so must each round the claim links to. With a fight count, which
  is over all the pair's rounds, the claim may link to the others too, as long as one link is a round won. A round
  named with a fight count comes after "including", since the count is over all the rounds counted, not only that
  round; "including round 1 and round 2" includes both. The sentence has a fixed shape: the two players and
  the result, then only its counts ("2 of 3 fights", "over 12 rounds"), the rounds it was in ("including round 2",
  "in the second round"), the open game ("in this game") and "only a few rounds". Anything else after the result
  could read as won too, as in "won 2 of 3 fights against Kite and the round", so it is turned down. A claim with
  a fight result says nothing else, so a next sentence such as "Round 1." or "At 0:09." cannot be read with it.
- **Without a winner:** a claim can give the pair's fight total or the number of rounds with a fight. The fight
  total takes no count word such as "always", since it is all of their fights. The rounds with a fight take one as
  any count of rounds does: "Fern and Kite always fought, 4 of 4 rounds". A clock time names a fight the row gives
  at that time, as in "Fern and Kite fought at 0:15 in round 2"; a sentence with a winner gives none, since the
  fight at that time may be the other player's. A fight is a kill, so no time says how long they fought ("fought for
  15 seconds").
- **Whole rounds:** `duels` counts over whole rounds, so a claim on it names no place, part of the round, time in
  the round such as "in the first 30 seconds", weapon, the spike, an ability or what the players did, as in "fought
  at B Site" or "killed Kite with an Operator". A fight in an area is a `count_kills` claim.
- **Fight wording on the Heatmap:** on `count_kills`, "won a fight" describes a kill in the area: the Heatmap's
  kills leave out self-kills and teamkills (D-031). Its deaths include them, so "lost a fight" is turned down and a
  claim says died or deaths. A kill or death claim names no round, half, game or map that no word such as "in",
  "of" or "including" ties to the count, as in "won a fight and the round" or "got a kill, the round too", and no
  numbered round, open game or map right after a joining word, as in "and round 2" or "and Ascent", since that reads
  as won. The count is still over rounds and is about the chosen team or player (D-040).
- **What brought it about:** a fight result with how it came about, as in "killed Kite 2 times by baiting him", is
  turned down as a word of cause (rule 5), as a round result already was.
- **Round results:** the checker turns these down on `economy`, `duels`, `position_heat` and `count_kills`. The
  checker uses lists of common wordings, as Jessica accepted on 2026-12-15.

## D-045 How ability uses are counted and said - Accepted

Decided by Jessica on 2026-12-17 (C9-39, part 3d).

- **Counted as on the Utility panel:** `ability_use` counts with the Utility panel's own code, so a number in an answer
  and the number on the panel agree. A count is the rounds with a use, over the rounds the agent or player was recorded
  in. A round with no use and no recorded inventory is not known, so it is left out of the count, as on the panel.
- **Where they stood:** the place is the Utility panel's: the nearest named place within 15 metres of where the player
  stood, else elsewhere. It is never where the ability landed.
- **The place they faced:** the records give the way a player aimed, not a place. The place they faced is the nearest
  other named place within 20 degrees either side of that aim (`faced_place` in `service/scouter/places.py`). It says
  which way they faced, not what they could see. With no place that way, or no recorded aim, no place is given. On the
  public map points, with an aim 8 degrees off at random towards a nearby place, 15 and 20 degrees named that place most
  often (86%), ahead of 10, 25 and 30; 20 also leaves fewer aims without a place.
- **When:** the time is the Utility panel's usual time (D-034), said without "usually", as in "between 0:05 and 0:20
  after the barriers dropped in 3 of 4 timed uses".
- **Missing is not zero:** a use with no recorded place or aim, or one that doesn't say who used it or which ability it
  was, or that names a player on neither team, leaves its round out of the counts it might belong to, with the reason.
  A recorded place rules out the counts of other places. In a round that counts anyway, such a use leaves the number of
  uses unknown. A row split by place keeps its whole count when no named place can split it.
- **One fixed sentence:** a claim on `ability_use` says who used the ability, where they stood and the place they faced
  when the count has them, its part of the round, its time and the count, as in "Killjoy used the Turret from B Site,
  facing B Main, in 5 of 12 defense rounds". The sides, games, map, date, opponent and round numbers the other counts
  can name may be in it too. The checker reads the sentence piece by piece and turns down anything left over, so it
  needs no list of forbidden words. The verb is always "used", also for a count of 0: "used Turret in 0 of 12 rounds".
- **A player with no recorded name:** in every count tool, a count for that player calls them "Unknown player", never
  their ID, and no claim can use it. A count for their agent names the agent, as for any player.
- **The same agent on both teams:** the sentence then says whose agent it is, with the player in brackets, as in
  "Jett (Kite) used Cloudburst", or with the opponent or opponents.
- **Several games:** a game whose records never show the ability counts as 0 only when another game of the result shows
  that agent with it, so the games add up to the total. An ability no game shows is not known. A date or a map in the
  sentence is the one of every game counted.

## D-046 Which abilities a team uses together, and in what order - Accepted

Decided by Jessica on 2026-12-17 (C9-39, part 3d).

- **Together:** `ability_order` counts pairs of two different abilities that one team used within 5 seconds of each
  other, from one use to the next. The question can ask for another whole number of seconds, from 1 to 30. A pair can be
  two players' abilities or two of one player's. Five seconds is a first guess: it has not been checked on real games.
- **In what order:** each pair has a count of the rounds where the two were used together, whichever came first, and a
  count for each order seen. A round can count for both orders.
- **Counted over:** the rounds in which the records show both agents, read with the Utility panel's own code. A use in
  the buy phase counts, as on the panel. A count of one part of the round needs both uses in that part.
- **Missing is not zero:** a round is left out, with the reason, when a use it can't place may have made the pair: one
  that doesn't say who used it or which ability it was, or that names a player on neither team, or one by a player whose
  abilities were not recorded. It stays in when no such use can have been within the seconds. Two uses recorded at the
  same moment are together, but their order is not known.
- **Pairs with no count:** a pair nobody asked for has a count only when the records show it, or may show it, at least
  once. The result also lists the rounds where missing records may hide any other pair, with what is missing, so no
  count is not read as no pair.
- **What it doesn't say:** it gives the moment each ability was used, not how long it lasted or where it landed, and
  not that the players meant the two to go together.
- **One fixed sentence:** the team, the two abilities, the seconds and the count, as in "Sentinels used Fade's Haunt,
  then Raze's Boom Bot within 5 seconds of each other in 4 of 12 attack rounds", or "Fade's Haunt and Raze's Boom Bot"
  for either order. "Of each other" stays, as "within 5 seconds after the plant" would say when in the round it was. The
  checker reads it the way it reads a claim on `ability_use` (D-045), so the seconds are always said.
- **Where it shows:** in the chat, as no panel shows it.

## D-047 How plants and defuses are counted and said - Accepted

Decided by Jessica on 2026-12-17 (C9-39, part 3e).

- **Plants:** `spike` counts the rounds in which a team, or one player, planted the spike, over its attack rounds. Only
  a completed plant counts, the one the Replay shows. A player's count has every such round of the games they were
  recorded in, also one that doesn't show them: the records still say that nobody planted in it, or that someone else
  did. The game's own list of players counts as a record of them.
- **Defuses:** it counts the rounds in which a team, or one player, defused the spike, over its defense rounds with a
  plant. Only a completed defuse counts.
- **One side:** a team plants on attack and defuses on defense, so the round set must have that side. A round set of
  both sides is refused, with the side to ask for.
- **Where:** the place is the nearest named place within 15 metres of where the player stood when they planted or
  defused, as on the Utility panel. The Replay draws the planted spike there too. The records name no plant site. A
  count split by place lists the rounds whose plant or defuse has no named place, with the reason, and keeps its whole
  count when no place can split it.
- **When:** the usual time of the plants (D-034), after the barriers dropped.
- **Missing is not zero:** a round is left out, with the reason, when the records show the spike was planted or defused
  but not the action itself, when they may stop before the round's end, or, for a count of one player or place, when the
  action doesn't say who or where.
- **One fixed sentence:** "Sentinels planted the spike at B Site in 5 of 12 attack rounds", or "Kite defused the spike
  in 2 of 5 defense rounds with a plant". The place comes before the count, as "with a plant at B Site" would say where
  the plant was. The checker reads it the way it reads a claim on `ability_use` (D-045).
- **Who carries it is not counted yet:** a look at real records on 2026-12-17 showed that the feed records the spike
  being picked up and dropped as it does any other item, with the item's id `spike`. The service reads those now, so
  the Replay shows who carries it. `spike` still counts plants and defuses only.

## D-048 How two counts are put side by side - Accepted

Decided by Jessica on 2026-12-17 (C9-39, part 3e).

- **The same count, twice:** `compare` runs one of the Count tools on two round sets with the same filters, such as plants
  on Ascent and on Bind, or ability uses in eco and in full buy rounds. It counts nothing itself, so each side is the
  number the tool gives on its own, with its own rounds and sample size.
- **Which rows go together:** the ones that count the same thing, such as one ability from one place. A player is matched
  by ID, not by name. The team is left out of the match, so two teams can be compared. Places go together by name, also
  on two maps, such as B Site on Ascent and on Bind, and each count gives its own map.
- **A row only one side has** shows as missing on the other, never as 0. Asking for it by name gives its count.
- **Rounds both counts were taken over** are listed.
- **No verdict:** it gives no difference and doesn't say which side does something more. A claim is about one of the two
  counts and cites that one, so each number keeps the rounds it was counted over.
- **Beyond the open game** an answer still keeps to one side. It may give two buy levels when `compare` put them side by
  side for the same team in the same games, and then each claim says its own.
- **Where it shows:** in the chat, as no panel shows two counts.

## D-049 Where options get what an ability does - Accepted

Jessica chose the source on 2026-12-17 (C9-39, part 4). The checks follow from rule 5 of the harness.

- **The text is Riot's own,** from valorant-api.com, the list our agent and ability names already come from. The script
  that refreshes the map data writes it to `web/src/map/data/ability-descriptions.json`. Only the colour tags and line
  breaks are taken out. Nothing is fetched while the app runs, and the web app doesn't carry the text.
- **What `agent_abilities` gives:** each ability of the agents asked for, by the name the Utility panel shows, whether it
  is an ultimate or a passive, and the text. One call can ask for a whole team, as a question has 12 calls in all.
- **What the checker holds an option to:** its ability is one of its agent's, and `agent_abilities` was run for that
  agent in the same question, so the line is written with the text at hand and not from memory. A number in an
  ability's name, such as ZERO/point or Double Tap, is not a count. Nor is "all players" right after what the ability
  does to them, which is how Riot's texts say who it reaches: "flash all players looking at it" (added 2026-12-26: on
  Abdullah's Mac the check kept turning down Breach's Flashpoint). What "all defenders" do themselves still needs a
  count.
- **The line says no more than Riot's text** (added 2026-12-27). On Abdullah's Mac the real model sent a Prowler
  "through walls" and had a Fault Line "knock enemies away" (D-058). `effects.py` lists 27 things an ability can do,
  such as going through a wall, making one, pushing players out, slowing, flashing or healing them. When the line says
  one of them, Riot's text has to have words for it. A line that says too much goes back to the model with those words
  and Riot's text, and is left out after the last draft. The text can also be that of another ability the line names, or
  any ability of another agent it names. For Phoenix's Blaze and Hot Hands it includes his passive, as his own fire
  heals him. What comes after "while", "after" or "before" is left alone, as that is what else happens. So is a push of
  our own, as in "so we can push them out", and what we avoid, as in "so we don't get flashed".
- **What it doesn't check:** the rest of the line. That is whom the ability reaches (except that reviving a teammate
  needs a "dead ally" in Riot's text), how long or how far, what breaks it, whether it makes sense in that place, and a
  plan, such as "slow their push" with a smoke or "force them into B" with a wall. Common wordings only: a new way to
  say an effect gets through. Nor whose ability another one named in the line is, as "blocks the Turret's view" can be
  about the opponent's, nor whether it had a charge left in that round. What is true in the game but not in Riot's text
  is turned down too, such as a Paranoia sent through a wall.
- **Today's text:** a game update can change what an ability does. The text is from the date in the file, also when the
  game on screen is older, as an option is for the next game. Run the script again after such an update: the data
  service takes its ability names from these files too, and the app from the art it installs. `npm run fetch:assets`
  says when a file is out of date. Until someone then refreshes the files, the Utility panel can show a renamed
  ability's new name while little homie still uses the old one. Setup doesn't refresh them itself, as it would change
  files in git on every machine.
- **Permission:** whether the text may stay in a public repository is on the list in `DATA_LICENSING.md`.

## D-050 Killjoy's Turret stays on the Replay map, with the way it faces - Accepted

Decided by Abudi on 2026-12-17 (C9-57, Replay): "kill joy turret u will keep and where it is facing is the opposite of
the wall since that is most likely how killjoy places the turret and the one facing the most angles".

The game data never records where a Turret sits, which way it faces, or when it is picked up or destroyed. A use of
the Turret gives only where Killjoy stood and, sometimes, the way she aimed (`cast_direction`).

- **Where and how long:** the mark stands where Killjoy stood when she put the Turret down, from that moment for the
  rest of the round. Her next Turret takes its place, as she has one at a time, even when that one has no recorded
  position. It is gone at the round's end and before its own time when scrubbing back. A use whose time is not
  recorded is not drawn and ends no other.
- **The mark:** a kept round tag with the installed Turret icon (else its first letter), dashed like other utility
  placed away from the player, in her team's colour (D-027). It is drawn under the players' faces, so a face still
  shows on its exact place (D-043).
- **Facing:** in the game a Turret faces where Killjoy looked when she put it down. When her aim at that use is
  recorded, the cone shows it, solid, as "the way she aimed". When it is not, the cone is the way with the most open
  floor from that spot, away from the nearest walls, dashed and fainter, as "estimated from the walls": one ray per
  degree over the map picture's floor. Each ray stops at the first wall. Only the first 25 metres contribute to the
  pull. The full distances help detect passages on both sides of a divider, where the facing is unknown
  (`estimateFacing` in `web/src/review/turret/turrets.ts`). It is read from the picture before the map is turned and
  kept in game units, so it stays on the same map spot whichever way the map is turned. With no map picture, a spot
  off the picture's floor, or no clearly most open way (open all round, or the middle of a corridor), no cone is drawn
  and the facing is "unknown". This is drawing of the map picture, not counting, so it lives in the web app.
- **Never the landing spot:** the tooltip and the Map key say "Turret: placed from where Killjoy stood; facing is her
  aim, or estimated from the walls when her aim isn't recorded. The game data doesn't record where it sits or when
  it's destroyed." A Turret with no recorded position is not drawn and is listed above the map as "No position for
  <player>'s Turret" while it would stand.

## D-051 How guns are counted and said - Accepted

Decided by Jessica on 2026-12-17 (C9-39).

- **Rounds, not guns or kills:** `weapon_use` counts the rounds a team or player had a gun, or got a kill with it.
  The round set gives the side and buy level. A requested gun gets a row even if the records show zero.
- **Had:** it counts the Economy panel's loadouts at the end of the buy phase. The gun can be bought, saved or
  received, so an answer says "had", not "bought". A gun picked up later doesn't count. The answer opens in Economy.
- **Kills:** only a kill the feed labels as a kill counts. Its own weapon change gives the gun. An ability or knife
  kill has no gun, also with an ability that is itself a gun, such as Chamber's Tour De Force. The first kill with the
  gun gives the round reference's time when recorded. A round with no recorded start, or whose times can't be used,
  still counts a known kill, without its time. No panel shows a kill's gun, so this answers in the chat.
- **Missing is not zero:** a round without team loadouts is excluded from a count of guns held. For each gun, leave a
  round out when a relevant inventory or kill is unknown, or the records may stop before the end of a round of kills.
  If a player is known to have had the gun or got a kill with it, the round still counts for that gun. When no gun is
  asked for, the rounds that may hide a gun with no row are listed beside the rows, so it is not read as never had.
- **One fixed sentence:** "Team Liquid had an Operator at the end of the buy phase in 5 of 12 defense rounds", or
  "Kite got a kill with an Operator in 3 of 12 attack rounds". The claim names no place or time within the round.

## D-052 An ultimate orb written late doesn't leave out its round - Accepted

Decided by Jessica on 2026-12-17 (C9-39), after a look at real records.

- **Why:** the feed can write down that a player took an ultimate orb a moment late, behind events that came after it.
  Its time is then earlier than the time of the event before it. Until now any such time left the whole round out of
  Duels, Utility, the Heatmap and little homie's counts, and Replay couldn't give the round's clock.
- **What changes:** an orb up to 5 seconds behind no longer makes a round's times unusable, however many of them the
  round has, as each is checked on its own. The app neither shows nor
  counts the orb itself, and every ability, kill and spike action keeps its own recorded time.
- **Where the players stood:** the players' places in that record count at the time of the event before it, so they can
  be a moment off. Replay marks the time of those places as not exact, as for any moved event.
- **Everything else stays strict:** any other event out of order, an orb further behind, or a time that can't be read
  still leaves the round out, with the reason.

## D-053 How the Vision marker works - Accepted

Decided by Abudi on 2026-12-17: "investigate how vision can be placed in valoplant, it should function the same". We
matched how ValoPlant's vision cones behave, from its public planner (valoplant.gg, tried without an account) and its
Overwolf listing ("environment-clipping vision cones"). No code, art or branding was taken from it.

- **What ValoPlant does:** three cone tools, narrow, medium and wide, dragged from the tool panel onto the map. A cone
  starts at the point where it was dropped and looks straight up. A handle in front of it turns it. It reaches as far
  as the player can see: every ray stops at the first wall, so the cone shows through a doorway and not through the
  wall beside it, and a cone dropped outside the floor shows nothing. Dragging the cone's centre moves it and keeps the
  way it looks. Dragging it onto the bin deletes it. Its width can't be changed once it is placed, and every cone is
  white.
- **Ours, the same where it matters to a coach:** with the Vision marker chosen, a click puts the cone where the
  player stands, looking straight up the screen. A drag from that point aims it the way the drag goes. Size picks how
  wide the player sees: Thin 30 degrees, Medium 60, Thick 103 (VALORANT's view, as the travel cones use). The cone
  reaches to the first wall, read from the map picture as the travel cones are (`sightCone` in
  `web/src/map/floor.ts`). With Move, the round handle in front of the icon turns the cone, and dragging the icon
  moves it without turning it. The Eraser takes it away, as it does every drawing.
- **Our own style kept:** the cone keeps our marker icon and its label, and the drawing colours. Teal and red are the
  team colours (D-027), so a coach can show their team's and the opponent's sight lines apart. The cone fades with
  distance and takes no pointer, so a player under it keeps their hover.
- **Keyboard:** with Move, Tab reaches each cone's handle. The arrow keys turn it 15 degrees a press, 45 with Shift,
  and Delete takes the cone away. Each step can be undone.
- **Game units:** the cone's place and the way it looks are kept in game units (D-043), so it stays on the same spot
  and looks the same way across the map whichever way the map is turned.
- **What is different:** a cone is placed by clicking the map with the tool chosen, as every other drawing here,
  rather than dragged out of the panel. Without the map picture there are no walls to find, so the cone reaches a set
  320 map units. The map picture can't show height, smoke or doors, so a cone can go through a closed door or over a
  box a player couldn't see past. A Vision marker saved before this change, with no way to look, looks straight up.

## D-054 How the open-game answer is put together - Accepted

Proposed by Jessica (C9-46) and agreed by Abdullah on 2026-12-22.

How little homie gets from a question to a checked answer (C9-46, part 1). It covers the open game only; other games are
C9-53. The steps below come from trying a real model on invented questions, which failed in the ways they prevent.

- **The model names rows, code writes the sentences.** A draft lists count rows, such as C1.3, and up to three options.
  Code writes each row's sentence and adds its rounds, so a number never passes through the model. The checker still
  checks every part. The only words the model writes that reach the coach are the options' lines. An option says what an
  ability can do, not what someone did, and is shown only beside at least one fact.
- **The app takes the opening steps itself.** For every question it checks coverage, gets six round sets ready (each
  team on defense, on attack and both) and adds the buy levels and the won or lost rounds the question names. With
  highlighted places, it also counts what the other team does in the first two and looks up what our agents' abilities
  can do, for the options (added 2026-12-21 with the real model, D-058). The model takes its options from the top of
  that list. So for a question about us getting onto, into or past a place, Duelists and Initiators come first, then
  Controllers, then Sentinels, by Riot's own role for each agent (added 2026-12-24, Jessica: Cypher's Trapwire was
  offered as a way onto a site). Plain code reads who is going in from common wordings: us in "How do we get onto B when
  they hold it?", them in "How do we beat Jett pushing into B?". Every other question keeps the order of the game's
  records, and so do about one in four ways of asking how to get in that the word lists miss. Now and then a question
  about holding a place gets the new order too, and so do most that only mention our own attack, such as "What do they do
  when we attack B?". Only the order of our own abilities depends on it, never a fact or which options are allowed. These
  steps don't use up the model's 12 calls, but the 60 seconds cover them.
- **A highlighted place is counted for the side the question is about** (added 2026-12-27: on Abdullah's Mac, questions
  about holding or retaking a place showed how the other team defends it). Plain code reads that side from common
  wordings: their attack for "How do we hold B?", their defense for "How do we get onto B?". Then only that side is
  counted, and when nothing was used from the place, also what was used facing it. A question about after the plant has
  that part of the round counted first. The team that planted is then the one that holds, so "How do we hold B after we
  plant?" is about their defense. When the words name no side or both, or could be about either, as in "How do we hold B
  after we take it?" and "Do they push out here?", their defense is counted, and their attack where that finds nothing,
  as before. The question's words decide what the model is shown at the start. It can still run any other count.
- **Rows from the other half of the game are asked about once** (added 2026-12-29, after the run of 27 December in
  D-058: "How do we break their A hold?" was answered with how we hold A). When the question implies a side without
  naming it, with or without a highlighted place, and no chosen row counts only rounds on that side, the draft goes back
  once with the round sets to count, at the buy level the question names. "This round" and
  "like this" mean the open round's side. So do "now", and "here" with no place highlighted, unless the question clearly
  implies the other one: "How do we break their B hold here?" is about their defense, also when they attack in the open
  round. "They push" doesn't do so clearly, as defenders push too. The same rows sent again stay, as with the mix-ups
  below, and when both apply they are asked about together. "Our B hit" is now read as our attack, "break their execute"
  as theirs, "stop us" as their defense, "for the retake" as going back in, and "holding the Operator" as no side. Only
  for the open game.
- **A sentence doesn't always say which rounds were counted,** such as only those a team won, or that some had to be
  left out. Each claim therefore carries `counted_over` and `not_counted`, which the app shows with the text. Two notes
  under the answer say more (added 2026-12-27). For what happened at a site after the plant, or a defuse there, one says
  in how many of the counted rounds the spike was planted at that site. When the question names one round and a fact
  counts more, the other says whether it happened in that round, or that the fact doesn't count that round. For a fight
  it says who won it.
- **Rows have to fit the question's rounds.** The question can name a team, a side, a buy level and who won. When no
  chosen row fits all of them at once, the draft goes back. A question about what one team did, such as "where did they
  plant", takes rows about that team only. This reads common wordings only, as the checker does.
- **The model is asked once about a mix-up** (added 2026-12-23, after the run on Abdullah's Mac in D-058): who had a
  gun, or kills with any gun, for a question that seems to be about kills with one gun; kills with a gun, for one that
  seems to be about who had it (these two added 2026-12-27); and kills or deaths, for one that seems to be about where
  players stood or were recorded. When every chosen row is of that kind, the draft goes back once. The model hears what
  its rows count, and which count to run if the question asks for that. If it sends the same rows again, they stay: a
  word list can't be sure what a question means, so it never costs the coach an answer. It isn't asked on its last draft
  or with no calls left, when it couldn't count again. This holds for answers from other games too, but not for how
  teams play against a setup.
- **How teams play against a setup shows every team that was counted** (added 2026-12-27: the model often sent one
  team's rows only, which then read as what teams do). For a team without a row, plain code adds the rows that say the
  same as the ones the model picked, or else the most common of the same kind, such as another ability. Each team gets
  at most 3 rows when two teams were counted, and 2 when there are more. A model that gives up hears which rows say what
  each team did, once.
- **Three drafts at most.** After that, or when time or calls run out, the parts that passed are checked again together
  and shown. When time or calls ran out, the answer says so. If there is no usable draft by then, it shows up to three
  checked facts that fit the question's rounds. "I can't answer" goes back once, as the model sometimes gave up with a
  count that fits. For kills with a gun, where players were, or two abilities together or in order, the model also hears
  which count that is, and is asked a second time if it still hasn't run any count.
- **What the data lacks is answered by code,** before the model is asked. So is a question that asks why a round or the
  game was won or lost, such as "why did we lose?": no count can say why, so it gets no answer and a question it can
  answer instead (added 2026-12-21: the real model sometimes answered it with counts, which reads as the cause). The
  same goes for "How did we lose the second half?", "What went wrong on B?" and "Why did our B hits fail?" (added
  2026-12-27). This reads common wordings only, as the checker does. Fights and duels won or lost ("how come Kite won so
  many fights?"), how a place or a player was won or lost ("How did they win mid?") or a retake was won, a win or loss
  right after a when word, which only says which rounds ("why do they save after they lose the pistol?"), and a question
  beside a remark on a loss ("How do they hold B? I don't see why we keep losing it.") go on to the model, since counts
  can answer them. A why that is asked itself gets no answer even beside a second question ("Why did we lose? Was it our
  economy?"). In doubt, code turns the question away, and the coach gets a question that can be answered.
- **First kills and opening duels are said to be not counted** (added 2026-12-27, asked for by Jessica: on the hosted
  site the model answered "Who wins their opening duels?" with whole-game fights, or with nothing). They are out of the
  product, though the data has kills, so the reply is "I don't count first kills or opening duels." and not that it
  isn't in the data. Code gives it before the model is asked, with a question it can answer instead. It does so too when
  first kills pick the rounds or the moment ("After they get the first kill, where do they go?"). When another part of
  the question can be answered, the model answers that and the sentence is a note. Common wordings only.
- **A suggested question is tried first.** The app runs its count on the open game and suggests it only if that finds
  something. With nothing to suggest, or no time left to look, it suggests nothing.
- **Not offered to the model:** choosing rounds by plant site, as no record names the site and the result was always
  empty, or by how the round ended, as the records have it in free text the model would have to guess. `check_coverage`,
  `find_games` and `map_areas` aren't offered either: the app runs the first two, and the place names are in the tool
  list.

## D-055 Where Replay puts the planted spike - Accepted

Decided by Jessica on 2026-12-18 (C9-47).

- **Where to draw it.** The feed records only where the planter stood when the plant completed. The spike is planted at
  the planter's feet, so Replay draws it at that spot and says it is where the planter stood. Thrown or cast abilities
  still have no recorded landing point.
- **How to name the site.** A spike can only be planted on a site, so use the nearest site's named point. It must
  be within 30 m of where the planter stood, and every other site's named point must be at least 1.5 times as far.
  The round panel says "Planted, A Site" for A, or the equivalent for that site. Otherwise it says
  "Planted, site unknown" and gives the reason.
- Little homie's counts by site and plant-site round filters use the same site rule. A smaller spot uses the nearest
  callout (decided by Jessica, 2026-12-21).

## D-056 How Astra's stars are counted and shown - Accepted

Decided by Abudi on 2026-12-17, from the Replay's round panel (C9-57).

- **What the match data records:** Astra's stars are an ability of their own, `stars`, whose charges are the stars
  she has left to place. Placing one is a use of `stars`. Turning one into a Gravity Well, a Nova Pulse or a Nebula is
  a use of `gravity-well`, `nova-pulse` or `nebula-dissipate`, each with charges of its own. So placing a star and
  using one are told apart.
- **What it doesn't:** Nebula and Dissipate share one ID, so a use of it can be either. A star coming back to her,
  after a Dissipate or a recall, has no event: only a later report shows the stars left going up again. Where a star
  sits is never recorded, only where she stood (D-045), so a star is never drawn as placed there.
- **What the roster shows:** her C, Q, E and X under their own names and icons, then her stars with the Astral Form
  icon, as she places them from it. The icon carries the stars left, from the charges at the Replay's time, and "3
  placed" beside it is how many she placed from the round's start. The tooltip adds what she turned them into and
  what the match data can't tell. The E reads "Nebula / Dissipate".
- **Counted by the service:** `scouter/stars.py` counts the recorded uses at each moment (`star_uses` in the round's
  timeline). A count becomes unknown from the moment its charges drop by more than the uses recorded since the report
  before, and every count is unknown when the round's events were not recorded. A star coming back is not counted.

## D-057 A round's buys on the round bar - Accepted

Decided by Abudi on 2026-12-17: "when in select or single mode and hovering over that specific round, it shows bought
util, weapons, who ... as well as ult x/y and then ready for ult ready. should summarise buy as eco, half buy, full buy
with a slight glow in colors to represent that".

- **The card:** hovering a round on the round bar, focusing it from the keyboard or tapping it on a touch screen shows
  what both teams took in at barrier drop, the coach's team first, in the team colours of D-027. Each team has its
  side, its kind of round and its value, then a row per player: face, name, agent, main gun and sidearm, armor, the
  abilities held with their charges, and the ultimate. It works when choosing one round and when picking rounds for the
  Heatmap, where it also says why a round can't be picked. It sits above the chips, or below them where that has
  more room, so the coach can hover or scroll the rows and still reach other rounds. Enter moves focus into the card and Escape returns to the chip. It uses
  the "<team> bought" rows of D-032 with the value in the team's line.
- **No winner in the card:** the card replaces the chip's old tooltip and never says who won the round, so a buy is
  never read as the round's result (D-032). The chip's colour and the line under the bar still say who won.
- **The kind of round:** the service's `kind`, named by `buy_kind` alone. A kind that can't be named says so with the
  service's reason, and a pistol round says "Pistol round". The web app never names a kind itself.
- **The glow:** each chip glows softly in the coach's team's kind of round, as the coach reads the bar for their own
  team. The card ends by saying whose buy the glow is. The colours are the Economy chart's buy levels, so the app has
  one key: eco amber `#e9c46a`, half buy slate `#8d989f`, full buy green `#5bd69a`, as `--color-buy-*` in
  `theme.css`. A pistol round and a kind that can't be named have no glow. The app has a dark theme only; the three
  colours sit at mid lightness, so they would also read on a light one.
- **The ultimate:** "Ult ready" when the feed's flag on the ultimate says so, otherwise "Ult 5/7". The feed records each
  player's ultimate points but not the points the ultimate needs, so the service reads those from the same game: the
  points the player held whenever the ultimate was ready at barrier drop, on the same agent. When that is never seen,
  or the readings disagree, the card shows "Ult 5" with the reason on hover. Unknown points show a dash, never a 0. The
  Economy view's rows show the same.
- **Asking the service:** the buys of every round are read once when the game opens, for the glow, and kept for the
  card and the Economy view, so hovering many rounds asks for nothing more.

Changed by Abudi on 2026-12-31 with the new look (D-063), who found the card "way too big and clunky":

- **The card is compact:** the two teams face each other, one slim row per pair of players, with the face, ultimate,
  abilities, armor and main gun. It says "At barrier drop" under the round's number, as that is when everything on it
  was counted. A player's name, agent and sidearm, and the team's side, are on hover and read out to screen readers.
  The ultimate reads "Ult" in a box when ready and "5/7" otherwise.
- **Where it shows:** over a round in the round player's pop-up of rounds, and over the Heatmap's Pick rounds. Hover,
  focus and tap work as before, and it still never says who won.
- **The glow is on the card only:** a dot in the buy's colour beside its name. The pop-up's rounds are coloured by who
  won and nothing else, so one colour means one thing. The Heatmap's Pick rounds keep the glow.

## D-058 Little homie's model runs in llama.cpp on the coach's Mac - Accepted

Proposed by Jessica on 2026-12-21 (C9-46) and agreed by Abdullah on 2026-12-22. It fills in two points of C9-71:
where the model runs and how much memory the laptop needs. It builds on Abdullah's decision of 2026-12-04 that the model
runs on his Mac laptop (spec section 9).

- **The model:** gpt-oss-20b, an open model with tool calling (Apache 2.0 licence), in the 12.1 GB MXFP4 file from
  `ggml-org/gpt-oss-20b-GGUF` on Hugging Face. `service/README.md` gives the download and its checksum.
- **How it runs:** llama.cpp's own server (`llama-server`, from Homebrew), started at the first question and stopped
  after 5 minutes without one, or when the service stops, even if the service is killed. It listens only on 127.0.0.1,
  works offline, needs a new key at each start and doesn't show its prompts, so no other program or web page on the
  laptop can use it or read a question. No prompt is written to disk. Nothing leaves the machine (DATA_LICENSING rule
  4).
- **Settings:** the model must call a tool on every turn, with low reasoning, temperature 0, up to 600 tokens per reply
  and 16,384 tokens of context. Letting the model choose between a tool and plain text gave errors or tool calls
  written as text in the 17 Dec trial. Medium reasoning was slower and no better: 14 of the 21 invented questions
  matched, two ran out of time, and Example 1 took 20 seconds.
- **Memory:** about 14 GB while it runs: 12.5 GB of weights held for the graphics chip and 1 to 2 GB for the server.
  The target is Abdullah's 36 GB Mac. On Jessica's 24 GB Mac it runs, but macOS compresses and swaps other apps'
  memory while it does.
- **Time,** invented sample only (`service/time_little_homie.py`). Abdullah's Mac is the target.

  | | Abdullah's 36 GB Mac (M5 Max), 27 Dec | The same Mac, 25 Dec | The same Mac, 23 Dec | Jessica's 24 GB MacBook Pro (M5 Pro), 21 Dec, two runs |
  |---|---|---|---|---|
  | Example 1, answered and checked | 7.1 s | 8.7 s | 7.0 s | 7.0 s and 8.3 s |
  | Example 1, asked again | 4.6 s | 6.6 s | 3.8 s | 3.5 s and 4.2 s |
  | Loading the model before the first question | 3.2 s | 3.1 s | 2.5 s | 4.1 s and 11.2 s |
  | Every question: median, longest | 24 questions: 2.6 s, 5.4 s | 24 questions: 2.8 s, 6.6 s | 24 questions: 3.5 s, 13.1 s | 21 questions: 4.7 s, 13.4 s and 4.4 s, 14.4 s |
  | Matched the expected answer | 18 of 24, the same ones as on 25 Dec | 18 of 24 (16 of the same 21) | 15 of 24 (13 of the same 21) | 16 of 21, both times |

  On the same 21 questions, the median on Abdullah's Mac was 3.9 seconds on 23 December and 2.9 on 25 December. On 25
  December Example 1 took three drafts both times, as the check turned down "all players" in an option. It no longer
  does (D-049). 201 more questions and 18 snapshot notes took 4.2 seconds at the median and 26.7 at most that day. Of
  all 245 answers, 10 took more than 10 seconds. On 27 December the 219 took 4.1 at the median and 14.4 at most, and
  again 10 of all 245 took more than 10.
- **What didn't match.** On Jessica's Mac, the 5 others were true, checked answers built from other rows. On Abdullah's
  on 23 December, 6 of the 9 others were too: the same 5, and one new question. The other 3 were poor answers:
  - "Which Cloud9 players got kills with the Vandal?" was answered with who had one.
  - "Were they recorded in B Site before the plant on defense ecos?" was answered with their kills there, in 1 of 2
    rounds. They were recorded there in 2 of 2.
  - "Did they use ZERO/point before Recon Bolt on defense?" got no answer, though a count has it.

  All 3 matched on Jessica's Mac. For the first and the third, the app sends the model exactly the same words and
  settings as it did then, so our changes didn't cause them. The two Macs have different chips and llama.cpp versions
  (builds 10964 and 12977), and which of the two matters wasn't tested. For the second, the app now says "eco rounds"
  where it said "buy level eco", so the cause is unknown.
  Since then plain code asks the model again in all three cases, and names the count that fits (D-054). On 25 December
  all 3 matched on the first draft, so the model wasn't asked. The other 6 were the same as on 23 December: true facts
  from other rows, though in one of them two options sent an ability through walls that it can't go through.
- **The long run of 25 December** used the code of the day before, on invented games only. Claude read all 245 answers
  against those games. For the 201 extra questions four agents did, and four others checked each problem they found. No
  coach has judged them. No untrue count was found, though not every one was counted again. Of the 201, 73 got a good
  answer and 80 a true one of little help, or none. 36 answers could mislead and 12 were wrong.
  - **The wrong ones** were wrong in an option, never in a fact. In 11 the ability does something it can't, which is now
    held to Riot's own text (D-049). One offered three abilities with no charges left.
  - **Those that could mislead** answered another question than the one asked, such as with only our own team for "How
    do teams get onto B?", or with kills with a gun for who had one. The checks added since catch 23 of the 36 (D-054).
    They were written from this run. The run of 27 December, below, shows how the real model takes them.
  - **Sent back, the model does what the reason says when the reason names the count or the rounds:** 5 of 7 such
    questions were then answered, 3 of them well. Asked only whether there is a count that fits, it gave up again on 21
    of 26, and was right to on 8.
- **The run of 27 December** asked the same 245 questions with those checks in (#133, #134 and #135). It was judged the
  same way: five Claude agents read the answers and three others shared a second look at the problems. No coach has
  judged these either. Again no untrue count was found, though not every one was counted again. Of the 201 extra
  questions:

  | | 27 Dec | 25 Dec |
  |---|---|---|
  | Good | 82 | 73 |
  | True, but of little help, or no answer | 91 | 80 |
  | Could mislead | 26 | 36 |
  | Wrong, always in an option | 2 | 12 |

  - **How sure this is:** the agents weren't the same as last time, and whether an answer misleads or only helps little
    is a judgement. Of the same questions, 46 got a better mark than on 25 December and 28 a worse one, so a small
    difference says little. The fall in wrong options is the clearest: 11 answers had an ability do something it can't,
    and now 1. One more, "Prowler can push enemies", was marked wrong at first and then as misleading, since D-049 now
    lets an ability that chases push players away.
  - **The 2 wrong ones:** a Boom Bot that can "eliminate enemies before they can react", and three abilities with no
    charges left, offered for a retake from the moment on screen.
  - **What the checks cost:** beside a refused option the model sent every good one again, in 34 of 34 drafts. Two
    questions got no answer because true rows were turned down. One of them lost a good answer, as the reason didn't say
    which side was missing. In three answers a true Paint Shells option was lost: the ability check asks for Riot's own
    words, and an older check on numbers then turns down the "each" in them.
  - **The side is the main one left** of the 26. At least 6 count the other half of the game than the one asked about,
    or both together. The app holds the rows to a side only when the question says attack or defense. A side that is
    only implied, as in "their A hold", is used just to choose the first counts for a highlighted place, and wordings
    such as "keeps shutting down our B hit" are missed. Since 29 December the model is asked once about such rows
    (D-054), and the "each" in Riot's text passes. No run of the real model has shown yet how it takes that.
  - **Others left:** a buy named without a side is answered for one side without saying that the other was left out (the
    second pistol round), a question on which ability comes first gets only the order that never happened or a limit of
    5 seconds, and a question on one gun gets kills with any gun when the model sends the same rows twice.
- **What was left from the run of 25 December.** 13 of the answers that could mislead weren't caught:
  - A bare "B" is answered for B Main or B Lobby, without B Site.
  - Part of the question is dropped without a word: "after they lose the pistol", the second pistol round, or a map
    other than the open game's. Or the count covers both sides of the game when the question was about one.
  - In a question on how teams play against a setup, any "retake" makes it one about the defenders after the plant,
    also in "where do other teams put their players so retake is hard?".
  - Once each: a player missing from a list, only the order that never happened, and "our attack rounds" read as theirs.

  And these give a true answer that helps little:
  - A question about one round, or the round on screen, gets counts over the whole half. When it names the round, a note
    now says what happened in it (D-054).
  - Outside questions about a setup, no count says how many rounds a team won. None says which player got the most
    kills, in the whole game or in an area.
  - Kills with a gun are counted in rounds, not kills (D-051), and the answer doesn't say so when the coach asked for
    kills.
  - Asked about other games, the model falls back on buy levels when it finds no better count.
  - It sometimes gives up with good rows in hand, adds a place nobody asked for, or leaves out half of a two-part
    question.
  - Asked for options with another agent, it can offer the agents we already play, or give up.
  - A setup question with "ppl", "anyone", "attackers" or "defenders" isn't read as about every team.
- **What the real model needed:** with a highlighted place, the app looks up what our agents' abilities can do before
  the model starts, and plain code turns away a question that asks why a round or the game was won or lost (both in
  D-054).
- **Not chosen:** Ollama and LM Studio, the spec's first idea. They run the same kind of model, but each is one more
  app to install and keep running, and llama.cpp's server takes the settings above directly.

## D-059 Plain code shows the answer, not the model - Accepted

Proposed by Jessica on 2026-12-21 (C9-56) and agreed by Abdullah on 2026-12-22. It carries on from D-054.

- **The Show tools aren't offered to the model.** `draw_on_map`, `open_view` and `jump_to_round` run in plain code on
  the rows a checked answer names (`service/scouter/harness/show.py`). The model can't choose a place, a round or a
  filter, so none of them can be made up, and showing an answer uses none of its calls or time.
- **A link opens the panel the count came from,** with the same team, side, part of the round and rounds. The Utility
  panel can't pick rounds, so it shows every round of that side, and Duels and Economy show the whole game. A count over
  both sides opens on the side in the first round it is about, or in the first round counted when it happened in none.
  Counts that no panel shows have no link.
- **One tick per round counted,** marked when what the fact says happened in it. For fights between two players, those
  are the rounds the named winner won. A round opens at the earliest recorded moment of the fact. The app never calls
  it the first, as an earlier one may not have been recorded.
- **What is drawn for a fact:** a ring around the named place, or up to 5 arrows from where the player stood in the way
  they faced. The drawing step turns down an ability from the data at any other spot.
- **An option's plan** is an arrow into the place the answer is about, labelled "Plan" with the agent and ability. On
  attack it starts at the attackers' way in to that area (Main, Long, Garage or Lobby, as the map names it). Into a way
  in itself, or without one, it starts at the nearest named place on our half of the map, and a map that names none gives
  no plan. It never shows where the ability would land. When the counted rounds have no one side, the plan is for attack.
- **A briefing card is counted by plain code too.** A question for a briefing on a team gets at most 5 checked facts
  from a fixed set of counts on the open game, about the opponent unless the question says otherwise. The model isn't
  asked.
- **"If we played another agent":** one option may use an agent that one of our players in this game played in another
  of our games. Plain code finds the player and the game, reading at most 3 other games for at most 10 seconds, and the
  checker makes sure they match. It is one more option, so words such as "better" and "should" are turned down.

## D-060 Judges ask little homie on the hosted site through our own OpenAI key - Accepted

Decided by Jessica and Abdullah on 2026-12-21 (C9-46). It replaces the 2026-12-04 idea that each user of an online
version adds their own API key (`research/assistant-harness.md`, section 9).

- **What:** the hosted sample site (`SCOUTER_HOSTED=1`, C9-88) lets judges ask little homie. It uses the team's own
  OpenAI key, behind logins that we create and give to the judges. A judge needs no key and installs nothing.
- **Invented sample only.** The hosted service can read nothing else, so no GRID data, and nothing made from it, reaches
  OpenAI (DATA_LICENSING rule 4). The coach's own service always uses the local model (D-058), whatever OpenAI settings
  the machine has.
- **The model:** `gpt-6-luna` with low reasoning, up to 2,000 tokens per reply with its reasoning, and it must call a
  tool on every turn.
  The service uses OpenAI's Responses API: on the Chat Completions API this model takes tools only with reasoning off
  ([OpenAI's model page](https://developers.openai.com/api/docs/models/gpt-6-luna)). It asks OpenAI not to store the
  replies for later use (`store: false`). OpenAI's own abuse-monitoring rules still apply.
- **The key** is only a secret in the Render dashboard (`sync: false` in `render.yaml`). It is never in the repository,
  an answer, an error or a log.
- **Sign-in** is the one from D-030, for this route only. Only the emails in `SCOUTER_ASK_EMAILS` can ask. The hosted
  site can't create an account or reset a password: whoever runs the Auth0 tenant creates the judges' logins. Create
  a login before adding its email to the list, because anyone can create an account in the same tenant from their own
  copy of the app. Everything else on the site still opens without signing in.
- **Limits:** each login asks one question at a time and up to 200 a day (`SCOUTER_ASK_DAILY_LIMIT`), counted from
  midnight UTC. It was 50 until 2026-12-22, when all the judges got one shared login.
- **The same question again** gets the same answer straight away. The model isn't asked and it doesn't count towards the
  day's limit (agreed by Jessica on 2027-01-02). Everything that can change the answer has to be the same: the game, the
  team, the words, the highlight, the moment on screen and how far to look. Only a whole answer is kept, never one that
  failed, ran out of time or lost a part, and the newest 200 stay until the service stops. The coach's own service keeps
  no answers, as a game there can be replaced between two questions.
- **Nothing is saved.** Sign-ins and the daily counts live in memory, so both start again whenever the service does:
  after a new version, a restart, or the 15 minutes without visitors after which Render's free plan stops it. A judge
  then signs in again. As the daily count can start again too, the firm limit on cost is a monthly spend limit on the
  OpenAI project with **Enforce a hard limit** turned on. Without that it only sends alerts
  ([OpenAI's spend limits](https://developers.openai.com/api/docs/guides/spend-limits)).

## D-061 Ability timers on Replay are worked out from a per-patch rules file - Proposed

C9-94. Replay shows each player's ability state over the round, not only their charges. Jessica owns Replay (C9-57) and
should agree before code builds on it.

- **What the feed gives:** each ability's charges and whether it is ready, and each player's ultimate points. No
  cooldown, no kills towards a charge and no fuel. A look at real records on 2026-12-18 showed a charge coming back
  mostly in the full reports, such as at a plant or the round's end, and no record of a Viper smoke being turned off.
  An undo takes a use back as if it never happened; it never means "turned off".
- **The rules file:** `service/scouter/ability_rules.json`, public game knowledge from patch notes and the wiki, each
  entry with its sources. Values change between patches, so each ability has entries for patch ranges, picked by the
  game's `patch` in the games index. A patch outside the file, or in a gap between two entries, has no rule. A value
  that wasn't verified is null, which means unknown. The file covers every patch the VALORANT games in the starter
  data come from (checked on 2026-12-24, counts only).
- **Recorded wins:** charges, ultimate points and ready are shown as recorded. A worked-out value is marked as an
  estimate and says the patch, the rule and the use it counts from. A recorded rise in charges ends the count. A count
  the records say is higher than the rule allows makes the rule not fit, so the state is unknown.
- **Cooldowns and kills:** a used charge comes back one at a time, counted from when it was used or the last one came
  back, and only up to the most the player held that round, as a charge never bought isn't known to come back. Kills
  are the player's own kills of an opponent since then. When the rule says a charge is back but the records don't show
  it yet, Replay draws a full ring and says so.
- **Fuel:** full at the start of the round. With no record of turning a smoke off, each use counts as on until the
  fuel runs out, so Replay shows the least fuel left ("at least about 40%"). Turning one on shows at least the fuel it
  needs. With both of Viper's smokes on, the fuel drains at the rate the rules give for both, not the sum of the two.
  Fuel coming back is counted only when the rules give its delay, which they don't for Viper yet, so after the fuel
  could have run out it shows as not known.
- **The points an ultimate needs:** read as D-057 reads them, from the points held whenever it was ready at barrier
  drop in the same game, as that is recorded. When the game never shows them, or its readings disagree, the rules for
  the game's patch give them. This fills in the round bar's card and the Economy view too, so they show "Ult 5/7" where
  they showed "Ult 5", and Replay agrees with them.
- **Where it shows:** under each ability icon in the Replay roster: a ring and seconds left, "1 more kill", a slim
  fuel bar, and "5/7" or "Ready" under the ultimate, with the full words on hover. No new panel.

## D-062 What was still open about little homie - Accepted

Decided by Jessica on 2026-12-31 (C9-71). Except for the lineups, each point keeps what the app already does. They were
section 12 of `docs/research/assistant-harness.md`.

- **The assistant and the old PRD:** settled by PRODUCT.md and D-023. Little homie offers options, not predictions, and
  only answers about the games in the app.
- **The face:** little homie stays the character and the name.
- **Few rounds:** a count over fewer than 4 rounds says it is only a few rounds. From 4 to 9 rounds it is called a small
  sample (`MIN_ROUNDS` and `SMALL_SAMPLE_ROUNDS` in `service/scouter/harness/checker.py`). The Heatmap keeps its own
  line for a thin picture (D-035).
- **How many other games:** at most 5 besides the open one on the same map, and at most 5 on other maps, newest first
  (`MAX_OTHER_GAMES` in `service/scouter/harness/reach.py`). The answer names what it didn't look at.
- **Older games:** no patch or roster change cuts them off. The newest are read first, and the coach can take a game out.
- **Other maps:** read only when the coach asks, or when no other game on this map has rounds that fit. They are marked
  as weaker evidence.
- **Lineups:** the lineup library doesn't come back for this build. The data has no landing spots, so every lineup would
  have to be entered by hand, with a video. A question such as "What are Sova's lineups on B?" gets "This isn't in the
  data".

## D-063 The new look - Accepted

Accepted by Abudi on 2026-12-31, who approved the "Clean" prototype. The app takes its look on every page. The
prototype is the source of truth for it, as for the rest.

- **Colours:** a near-black page (`#101114`), cards and pop-ups just above it (`#17181c`), controls a step lighter,
  and warm off-white text (`#ece8e1`) with two greys under it. The tokens are in `web/src/theme.css`; pages use them,
  never colours of their own.
- **Bone instead of blue:** the accent is the text colour, bone. The main button, a chosen tab or chip, and what is
  pressed are bone with dark text on it. Cloud9 blue is gone from the app's own controls.
- **Team colours:** still teal for the coach's team and red for the opponent (D-027), but softer: `#33d2b4` and
  `#f4686c`. They only ever mean a team. A game card colours its result from the coach's side: teal for a win, red for
  a loss. Under Other teams the results are bone and grey, and a Library game without the coach's team has no
  result colour.
- **Shapes:** boxes have 6px corners and controls 4px. A pop-up is lifted by a faint outline and a shadow.
- **No accent line on a rounded box:** a line along one edge of a box with rounded corners bends at the corners.
  Something chosen is shown by its fill. A straight underline under a text tab, square at both ends, is fine.
- **Simple controls:** each page keeps what a coach uses all the time. Filters sit behind one button with a pop-up,
  and settings behind a gear.
- **Status words:** an evaluation reads "Not started", "Drafting" or "Locked in". The saved values stay "Not started",
  "In progress" and "Done", so nothing saved changes; `evaluationStatusWords` in `web/src/games/teamLabels.ts` turns
  one into the other.
- **Shared pieces:** the main button, the quiet button, the text link, the text field and the notice under a form are
  defined once in `theme.css` and used by every page, the sign-in page included.
- **Fonts:** Barlow for text, Barlow Condensed for display words, and Barlow Semi Condensed for scores and big
  numbers, as in the prototype.

The game review, from Abudi's words on the prototype ("It should be as simple as possible", "like a video player",
"Evaluations is basically a document"):

- **One round player:** it replaces the round bar. One line for the round's time, with the kills above it and the
  spike, the barrier drop and the abilities on it, and under it the previous and next round, back 5 seconds, play, fast
  forward and the time. The rounds open from "Round 7 of 22". It plays at normal speed; fast forward goes to 2x, then
  4x, then back. Half speed is "Slow motion" in the settings, and 8x is gone.
- **What opens first:** a round opens at its barrier drop and the next round follows by itself. Both can be turned off in
  the settings. A round whose drop was not recorded opens at its start.
- **The abilities' dots don't catch the mouse:** a busy round has many, so a click on the line always goes to the moment
  clicked. Pointing at a dot, or reaching it with the keyboard, says what it was.
- **The settings are behind the gear:** Callouts, Player names and View from, and what the player shows. What is rarely
  changed, and the Map key, open from there.
- **Evaluation and Ask little homie are tabs on the right:** they take the side panel, and the map and the player stay.
  The evaluation is a plain document with no count of the rounds it covers.
- **Health is a ring round the face,** and the number beside the player's name ("72 HP", or "Health not recorded").
- **Marks on the map:** an ability is a dark disc with its icon in white and a ring in its key's colour (C, Q, E or X),
  never a team's. Heat is in the colour of the team it counts. All map colours are in `web/src/map/mapTheme.ts`, which
  also repaints the installed map pictures in the page's greys.

## D-064 How rounds won and kill totals are counted and said - Accepted

Agreed by Jessica on 2027-01-01 (C9-95).

- `rounds_won` counts the team's wins out of rounds with a known winner. It leaves out a round without a
  winner and refuses a set already picked by who won. The answer says, "Cloud9 won 5 of 12 attack rounds."
- `kill_totals` counts events from the Heatmap's whole-round kills and deaths layers, including events
  with no position to draw. Teamkills and self-kills only count as deaths. If missing records could change a player's
  total, it is unknown with a reason. The answer says, "Quill got 7 kills over 10 defense rounds."
- Route only whole-round questions to these counts. Player totals name a player or rank players. Counting one team's
  results on the other team's buy is left out on purpose. Against the other team means the teams in the open game.
- A different count, a missing ready slice, or a lower-ranked row can prompt one retry. Checked picks stand after
  that. Say which slices are missing and how many tied rows the claim limit leaves out.
- Attack and defense counted apart answer a whole-game question together. A question about rounds won takes no other
  count. If the time runs out on a ranking, show its best players, or none if they couldn't be ranked.
- Plain code writes both sentences and checks the wording and rounds against the row. The count cannot
  explain why a round or game was won. First kills and opening duels still get their own reply.

## D-065 Fewer words, and fixes to the new look - Accepted

Decided by Abudi on 2027-01-01, after using the new look (D-063).

- **Fewer words:** a screen doesn't explain itself. Sentences that say what a view is, or repeat a heading, are gone. A
  number still says what it was counted over, in a few words or on hover, and missing data is still shown as missing.
- **No notes on the pages:** "Sample data, invented results", "Changes you make here are temporary", the "Invented game"
  tags and the Riot Games notice are off the pages. One "About" button in the header opens all of it, on every page with
  invented games, as the sample must still be labelled as invented and Riot's policy asks for its notice.
- **Team logos are plain:** no ring or outline round a logo. The team's name beside it carries its colour. Players'
  faces keep the ring, as it shows their health.
- **Errors are red:** the words and the field at fault.
- **One game card:** My team's card is used in the Library too.
- **Locked in covers the card:** when an evaluation is done, its card dims under a large red "LOCKED IN", in the style
  of VALORANT's agent select. That red is VALORANT's own and is used for nothing else, so it isn't read as the
  opponent's.
- **Pick rounds opens the round player's own pop-up of rounds,** where many can be chosen. The old tiles are gone, and
  with them the glow of each round's buy (D-057). The buy card still opens on hover.
- **Duels fits the panel** without scrolling.

## D-066 Agents on the map: bigger, brighter, and their facts beside them - Accepted

Decided by Abudi on 2027-01-01, after using the new look: the faces were "really small", the coach's team was harder
to see than the opponent, and pointing at a face showed a question mark and a box in the map's top left corner.

- **Bigger faces:** Medium is 48 map units, Small 36 and Large 62.4 (`PORTRAIT_SIZE` and `iconScale`). The spike
  badge, the letters on a face without a picture, the ring, the arrow, kill lines and Turret marks all follow the face's
  size. Players standing close overlap, and the one pointed at comes to the front (D-043).
- **Brighter teal:** `#13ebc9`, the same hue as before, lighter and more colourful. Measured on the map's floor
  (`#22242a`), the old teal already stood out more than the red by lightness, but its faint marks differed from the
  floor mostly in lightness, so they read as grey. The new teal's faint ring (30%) and travel cone now differ from
  the floor in colour at least as much as the red's, and more in lightness. The cone is also drawn stronger for both
  teams, 26% instead of 19%, as it was still hard to see over the floor. At full strength no teal can be as
  colourful as the red on a screen, so the full ring makes up for it in lightness. The whole app uses the one teal.
- **The facts beside the face:** pointing at a face, or reaching it with the keyboard, shows a small card right beside
  it, never over it and never outside the map: the name and agent, health, the gun held with its picture, and what the
  player is doing as the data says at that moment: carrying the spike, an ability used in the last 3 seconds (as long
  as its tag stays on the map), planting or defusing, or dead. A plant or defuse shows from its recorded start until it
  is done, the player dies, or the game's 4 or 7 seconds have passed, as the feed records no plant let go. What was not
  recorded is left out, and a missing gun or health is said to be missing. The face's label says the same.
- **Plain pointer:** pointing at something that only shows information keeps the normal arrow. Nothing on the map can be
  selected as text.

## D-067 Zooming the map - Accepted

Asked for by Abudi on 2027-01-01.

- **What zooms:** only the map on Replay, Utility, Heatmap and Stats, from 1x to 6x. Every button, panel and the round
  player stay where they are at the same size.
- **How:** the wheel and trackpad pinch zoom towards the pointer, and two fingers pinch on a touch screen. The plus,
  minus and "whole map" buttons sit in the map's top-right corner, and `+`, `-` and `0` do the same. Dragging an empty
  spot with the Move tool moves the map; with a drawing tool, Space held or the middle button does. The map can't be
  moved out of sight. On a phone a plain swipe or wheel still scrolls the page; only a pinch, ctrl+wheel or the buttons
  zoom.
- **What stays:** the zoom carries over between rounds and tabs of one game and through play, pause and seeking. Another
  game starts at the whole map, and "View from" keeps the same spot in view.
- **Sizes:** the map and what is drawn on it to size (heat, spots, a drawing's shape) grow with the zoom. Faces, marks
  and lines grow more slowly, about as the square root of the zoom, and text stays the same size on screen. A mark stays
  on its place (D-043).
- **Snapshots:** a whole-map snapshot is still the whole map, and a box saves exactly the part inside it. Saved
  snapshots don't zoom.

## D-068 Working on a game together - Accepted

Asked for by Abudi on 2027-01-02. How it works is in `docs/LIVE_SHARING.md`.

- **Share** on an open game: type an email, press Enter, and the invite goes out. Two choices only, Can view and Can
  edit.
- **Everyone is where they are.** A drawing belongs to the round it was drawn on, or to its tab outside the Replay, so
  someone sees it when they go there. Drawings saved before this have no place and show everywhere.
- **Bubbles and cursors** show who is there: at the top right, on the round player at their moment, and in the list of
  rounds.
- **Take control** is the name Abudi gave to following someone: clicking a bubble shows you what they see, and an X on
  the same bubble ends it. People who can edit can both draw and write meanwhile.
- **Little homie stays private.** Nobody invited sees someone else's questions or answers until one is added to the
  evaluation. Accounts that sign in on the coach's computer without an invite are all the coach, so they share one list
  (docs/API_CONTRACT.md).
- **The hosted site now takes new accounts**, so an invited person can sign in. This changes D-060, which allowed none.
  Asking little homie there is still only for the judges' emails. Shared work there is kept in memory, never on disk.
- **Real games stay on the coach's computer** (docs/DATA_LICENSING.md). Sharing works between people who use the same
  service. Sharing a real game with someone on another computer needs the protected site (C9-92).
- **No new database and no editing library.** Whole documents with ETags, merged by block and drawing ID, already did
  this between two tabs. The live connection only says that something changed, and carries cursors and places.
- **Made safe after a review (2027-01-02).** On the coach's computer an account whose email has an invite is a guest,
  accepted or not, and one gate refuses guests every route not listed for them. After a restart of the hosted site the
  newest copy of each kind of work wins until someone saves, and the owner's copy replaces what anyone the owner's list
  no longer lets edit wrote. Limits strangers could use up are counted for each computer, emails are compared in ASCII,
  bodies, stored work and live connections have caps for each computer too, and saves check the person's place again as
  they are written.

## D-069 A smaller evaluation, and a note bar - Accepted

Decided by Abudi on 2027-01-02, from five versions: the plain document of today stays ("4 Now").

- **One width for every panel**, 400px, so opening the evaluation no longer pushes the map. An expand button at its top
  left fills the page and shrinks it back, both animated.
- **It saves by itself.** No Save button and no "..." menu. Words appear only when a save fails.
- **Copy link** is one click: the link is copied and a small notice says so. No pop-up and no public title. What the
  link holds is unchanged (D-042).
- **Write while you watch**: a one-line note bar over the round player, turned on and off from the player. A note goes
  into the evaluation with its round and moment, and clicking that goes back to it. An unfinished
  note is still there after leaving the game and coming back in the same tab.

## D-070 Clear counting questions are answered without the model - Accepted

Agreed by Jessica on 2027-01-02, to make little homie answer faster. It adds to D-064.

- **Which questions:** how many rounds a team won, and the kills and deaths of one player or of the top players, over
  the whole open game, a side or a kind of buy. Every word has to be one the code knows (`match_question`).
- **How:** plain code picks the same counts the model is told to pick, writes the same sentences and puts them through
  the same checker. So a coach sees no difference except the wait.
- **When it isn't sure, the model is asked as before:** any other word, a side or a kind of buy that the two readers of
  the question don't agree on, two teams or two players with one name, no such rounds, or a total that isn't known. The
  model then also gets what was already counted, and if it has no answer either, the coach still reads why. With a
  place highlighted, a question about kills or deaths goes to the model too, as it can mean that place.
- **On the coach's own machine** the local model isn't loaded for these.
- **On the hosted site** they still count towards a login's daily limit, as the count is taken before the question is
  read.
