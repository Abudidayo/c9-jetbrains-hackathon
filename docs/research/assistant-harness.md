# Little homie agent harness - design

Status: **design, under review**. Written 2026-12-04, last changed 2026-12-07. Nothing here is built. The review and
revision are tracked in Linear (C9-79), and the build in the big issue "Little homie agent harness" (C9-71).

One rule shapes the whole design: `docs/DATA_LICENSING.md` rule 4, no hosted LLM features over GRID data. So the
assistant never claims a counter works, and the model runs on the coach's own machine so match data does not leave
it. See "Where the model runs".

## 1. What it is, in one paragraph

The assistant (working name "Little homie", short for "my little homie", what the agent Gekko calls his creature in
VALORANT) is a small agent harness inside the app. A coach asks a question, optionally
about a captured area of the map. An AI model decides which lookups to run. **Our own code** runs those lookups on the
local match data and hands back small result tables. The model writes the answer from those tables only. A checker,
which is plain code and not AI, confirms every number against the tables before the coach sees anything. The answer
can then show itself in the app: draw on the map, open the heat map with the right filters, highlight a chart, or pin
a card to the briefing.

## 2. The parts

```text
 Coach asks (text, optional captured area)
        |
        v
 1. Context builder      packs what the coach is looking at + the tool list + the rules
        |
        v
 2. Model                picks tools, never touches data
        |   ^
        v   |  small result tables (counts, sample size, round references)
 3. Tool runner          our code, on this machine, read-only on the data
        |
        v
 4. Model writes a draft made of claims, each claim pointing at a result
        |
        v
 5. Checker              code, not AI: numbers match, rounds linked, sample big enough
        |
        v
 6. App                  answer cards, drawing on the map, charts, heat map, briefing
```

The loop between 2 and 3 repeats until the model has enough, up to a fixed number of steps.

## 3. Context

What the model is given each time.

**The snapshot (taken the moment the coach asks)**

The app already has everything on screen loaded, so it hands that over instead of making the model look it up:

- Which game, which round, and how far into the round the replay is (minutes and seconds).
- Score, sides, and each team's buy this round.
- Who is alive, last recorded position of each player, abilities left, who carries the spike.
- What has happened so far in this round: kills, abilities used, plant.

The snapshot is match data. It may only be sent to a model running on the coach's machine (section 7).

**Inside the editor (what the coach is looking at)**

- The open tab (Replay, Utility, Stats, Heat map, Lineups) and its filters.
- The highlighted area or panel, turned into area names (for example "B Site, B Main") plus the box itself.
- The selected team, player and side.
- What is already drawn on the map and what is already in the briefing.

**Outside the editor**

- The same team's other games in the library, same map first (see "How far it looks" below).
- Every other team's games on the same map. This is what answers "how do other teams deal with this".
- Agent and ability reference: what each ability does. Public game information, not match data.
- Map reference: area names and shapes.
- The lineup library (section 4).
- The coach's saved briefings and notes.

**Always included**

- The tool list.
- The rules in section 6.
- The list of things the data does not contain (section 5), so it can say "I don't have that" early.

**How far it looks**

A question about a team's habits needs more than the open game. The words in the question set the scope:

- "Usually", "always", "tend to", "ever", "against other teams", "last time": look beyond the open game.
- "This round", "here", "just now": the open game only.
- Unclear: the open game first, plus one line on what a wider look would add.

A wider look climbs one step at a time and stops as soon as there is enough to say something:

1. The open game.
2. The same team's other games on the same map.
3. The same team on other maps. Only when the coach asks, or when step 2 finds nothing. Marked as weaker evidence,
   because habits are map specific.

It only reads games already loaded in the library on this machine, never anything from outside. If no other game
matches, it says so and names what to load ("No other Sentinels games on Ascent here. Load one to compare.").
**Cost.** Several games are slower with a local model, so the model never sees their raw rounds. The Count tools add up
each game in our code and hand back a few lines per game plus round references.

## 4. Tools

Four families. The model can only ask for these; it cannot run its own queries.

### Find - choose which games and rounds to look at

| Tool | What it does |
|---|---|
| `check_coverage` | Before anything else: is there enough data for this question? Returns how many games and rounds exist for this team, map, side and line-up, and which fields are filled. |
| `find_games` | Games in the library on this machine by team, opponent, map, side, date, agents played. Returns a named game set, open game first, that the other tools reuse. Never looks outside the library. |
| `find_rounds` | Rounds inside those games by side, buy level, pistol or not, plant site, who won, how it was won. Returns a named round set the other tools reuse. Buy levels use one fixed definition (the one `economy` uses), so "eco round" means the same thing in every game. |
| `find_similar_rounds` | "Rounds that look like this one", across all teams. The match is on things we can actually see: side, which abilities were used in which area in which time window, how many players were recorded in the area, where the first kill happened. |

### Count - the statistics

Every one takes a round set and returns counts, the sample size, and round references. When the round set spans
several games, the result is split per game and per opponent, and every round reference carries its game.

| Tool | What it does | Data it reads |
|---|---|---|
| `count_kills` | Kills and deaths in an area, split by player, agent, weapon, time in round, first kill or not. | kills |
| `duels` | Who wins which fights, player against player or by area. | kills, damage |
| `weapon_use` | What a player or team buys and gets kills with, by buy level and side. | kills, loadouts, items |
| `ability_use` | Where an ability is used from, which way the player faced, and when in the round. | abilities, casts |
| `ability_order` | Which abilities are used together and in what order inside a time window. | abilities |
| `economy` | Buy level each round for both teams and what happened next. | loadouts, rounds |
| `position_heat` | Share of recorded moments per map cell, for a team or one player, by side and time window. | positions, loadouts |
| `spike` | Plant spots, plant timing, who carries, defuses. | bomb |
| `responses_to` | For a set of rounds showing one play: what the **other** side did. Abilities used in the area, from where, how many players, first kill, result. Grouped by team. | abilities, casts, kills, rounds |
| `compare` | Same measure on two round sets, side by side, each with its sample size. | any of the above |

### Show - act inside the app

| Tool | What it does |
|---|---|
| `draw_on_map` | Uses the same Pen, Arrow, Text, marker and ability icons the coach has. Draws on the sketch layer only. |
| `open_view` | Opens a tab with filters set, for example the heat map for one player on defense, or the economy panel on one round. |
| `highlight` | Lights up a row, bar or cell in a panel that is already open. |
| `jump_to_round` | Moves the replay to a round and time in the open game. |
| `open_game_at` | A reference that opens another game at a round. It opens only when the coach clicks. The open game keeps its round and time, and one click brings the coach back. |
| `suggest_briefing_card` | Prepares a card. It is only saved when the coach clicks. |

### Reference - not match data

| Tool | What it does |
|---|---|
| `agent_abilities` | What each ability of an agent does. |
| `map_areas` | Area names and shapes for a map. |
| `find_lineups` | Lineups from our own library by map, agent, ability and the area it should land in. Returns stand spot, landing spot and a video link with start and end time. |
| `suggest_lineup` | Prepares a new lineup entry. Saved only when the coach clicks. |

**Lineup library.** Researched 2026-12-04: no lineup site offers a documented API, and the open datasets are a
handful of demo entries (one has no licence). Commercial lineup sites must not be scraped. So the library is ours:
each entry has map, agent, ability, side, stand spot, landing spot, a name, who added it, and a YouTube link with
start and end seconds, played in the standard YouTube embed (at least 200 x 200, never covered or restyled). Coaches
add entries by clicking the two spots on the map and pasting a link. Agent, ability and map art and area names can
come from valorant-api.com (unofficial, free).

Sites checked in a browser on 2026-12-04 (a handful of entries each, nothing copied):

| Site | Search by area | What an entry has | Can we read it by program? |
|---|---|---|---|
| lineupsvalorant.com | Yes, "from" and "to" area | Stand and landing area, images, minimap. No video seen. Largest collection seen. | No API. Its data addresses are off limits in its robots file. Terms have no scraping line. |
| blitz.gg | No (map, agent, side, ability) | Stand and landing dots on a minimap, a video file per lineup. | No API. Terms forbid copying or displaying its material. |
| strats.gg (Tracker Network) | No | Image and video; details behind a paid tier. | Tracker Network terms forbid scraping. |
| valoplant.gg | No | Pins on a minimap. | No; the page is a drawn canvas with nothing to read. |
| tracker.gg, mobalytics | - | No real lineup tool. | - |

So nothing can be pulled in by program without breaking a site's rules. What is allowed: link out to a lineup's page
on those sites, or ask for permission (lineupsvalorant.com is a small site with a contact email; blitz.gg has a
partnerships page).

Landing spots come **only** from this library. Match data still only gives where a player stood and faced. The app
labels the two separately whenever they appear together.

## 5. What the data can and cannot answer

Checked against the local extract on 2026-12-04 (table and column names only).

**It has**

- Games: map, patch, both teams, score, winner.
- Rounds: side of each team, winner, how the round was won, start and end time.
- Kills: killer, victim, weapon, first kill of the round, time, where both players stood.
- Damage: who hit who, with what, how much, where both stood.
- Abilities: who used which ability, when, where they stood, which way they faced, charges left.
- Spike: plant, defuse, explosion, pickup, with time and spot.
- Economy: per player per round at the end of the buy phase - credits, loadout value, armour, weapons, ultimate points, agent.
- Items: buys, pickups and drops with time and spot.
- Positions: where a player was at the moments something happened to them.

**It does not have**

- Continuous movement. A quiet player has no recorded position, so "pushed up slowly" can only be estimated.
- Where an ability landed. Only where the player stood and aimed.
- Who could see whom, sound, or comms.
- Tournament names, map picks and bans.
- Video.

**Across games**

- Each game has its map, patch and both teams, so games can be grouped by team, map and opponent, and cut off by patch.
- Tournament names are missing, so a reference names the opponent, date and map, not the event.
- Roster changes are not marked; a new player only shows up as a new name. And "usually" can only mean "in the
  games loaded here", so the answer says how many that is.

**What this means for "what counters this play"**

The harness can find rounds across all teams where the same play shows up, and report what the other side did and
how those rounds ended. It cannot prove that what they did is *why* they won. So the answer is worded as an
observation: "Against this setup, Team X used a flash from B Main and entered with Raze in 4 of 6 rounds. They took
the site in 3 of those 4." Never: "Flash and Raze counters this."

## 6. Guardrails

1. **Numbers only from tools.** The model may not write a number that is not in a tool result. The checker compares
   every number in the draft with the results and rejects the draft if one does not match.
2. **Every claim links to rounds.** No round references, no claim.
3. **Sample size is always shown.** Under a minimum (to be set), the answer says "not enough rounds to say" instead
   of a percentage.
4. **Says when it does not have the data.** `check_coverage` runs first. Questions about things in the "does not
   have" list get a plain "this isn't in the data".
5. **Options, not predictions.** It may say what a team did and what an ability can do. It may not say something
   will work. Results are shown as what happened, not as cause.
6. **Read-only on match data.** Tools can only read.
7. **Drawing is undoable and separate.** Assistant drawings go on the sketch layer, marked as the assistant's, and
   can be moved, erased or undone. It never changes or deletes the coach's own drawings or notes.
8. **Nothing is saved without a click.** Briefing cards are suggested, not added.
9. **Stand position, not landing spot.** Abilities are drawn where the player stood and faced.
10. **Known data faults are filtered in the tools.** Corrected events, replayed rounds and renamed players are
    handled inside the tool code, so the model cannot count them twice.
11. **Limits.** A fixed maximum of steps and time per question. If it runs out, it says so and shows what it found.
12. **Stays on topic.** It answers about the games in the app. It is not a general chatbot.
13. **Only games on this machine.** A wider look reads the local library only. Nothing is fetched from outside.
14. **Like for like.** A round from another game counts only under the same definition: same side, same buy level.
    Sides are never mixed. The answer states the definition once.
15. **Every claim names its game.** Each pattern cites opponent, date, map and round numbers. "In this game" and "in
    their other games" are kept apart, and a pattern that differs by opponent is shown per opponent. Counts are always
    "n of m rounds across k games", and small samples are called small.
16. **Opening another game is a click.** References open only when the coach clicks. The open game keeps its place.

## 7. Where the model runs

**Decided by Abudi, 2026-12-04:** the model runs on his own Mac laptop. Nothing leaves the machine, which fits the
data licence.

A local model is allowed: licence section 4(c) permits AI tools on the data for the project, and nothing is uploaded.
Limits: only during the Hackathon Period, and no training or fine-tuning of a model on the data that is shared or
kept afterwards (section 3(d)). Source:
https://github.com/cloud9esports/stl-hackathon-2026-grid-starter/blob/af2355877299e99b27e247951415e6fb5a40fc82/LICENSE.md#L46

Candidate from research (2026-12-04, not benchmarked by us): gpt-oss-20b, an open model with tool calling that needs
about 16 GB of memory, run through Ollama or LM Studio. Both expose the same kind of API as hosted providers, so the
harness code does not change between local and hosted. Test our own tool list on it before committing.

**Online version (Abudi, 2026-12-04):** behind a login, and each user adds their own Claude, ChatGPT or Gemini
API key. We host no model and pay for none. The harness talks to whichever provider the key belongs to.

What this does and does not solve:

- It solves cost and hosting.
- It is fine for games a user uploads themselves and for invented sample games.
- GRID data is a grey area. The organisers' licence, section 4(c), allows AI tools and services on the data "while
  building your Project", only for the project, with training and retention switched off. Whether that covers the
  running app sending lookup results to a hosted model is unclear. Our own rule 4 is stricter and forbids it.
- GRID data use ends with the Hackathon Period, hosted or local.

So, until the organisers answer: no GRID games in the online version. GRID games stay in the laptop
version with the local model.

Keys: stored only in the user's browser or encrypted per account, never logged, never sent anywhere but the chosen
provider.

## 7b. The assistant on screen

- It lives on the Game review screen as a small companion. Hovering it shows a pencil; clicking the pencil lets the
  coach highlight an area of the map or a panel, then type a question or pick a suggested one. The companion can
  be dragged anywhere on the screen.
- While it answers it appears as its own named cursor, moves like a person, and draws with the coach's tools. Each
  finding appears as it marks it on the map.
- Findings are shown as pictures first: a small map crop with the thing drawn, and one tick per round showing how
  often it happened. Text is one short line.
- An answer that reads more than the open game starts with a one-line "Looked at" strip: the open game, then each
  other game used (opponent, date, map). Each one can be removed, and the answer is counted again without it. A
  "This game only" switch narrows it back. What it did not read is named at the end ("Not looked at: Sentinels on
  other maps"), with a button to include it.
- Round references are chips such as "vs Paper Rex, 30 Oct, R7". A click opens that game at that round in a second
  tab; the open game stays at its round and time, one click away.
- Building blocks found: curved, human-like pointer paths (the approach used by the MIT-licensed ghost-cursor) and
  hand-drawn strokes (perfect-freehand, MIT). We draw our own cursor layer; no ready-made product does this for us.

## 8. Example, end to end

Numbers below are invented.

Coach captures B Site on Ascent and asks: "How do other teams get onto this site against a Killjoy setup?"

1. Context: map Ascent, area B Site, defending team has Killjoy, tab Replay.
2. `check_coverage` - enough Ascent games with Killjoy on defense.
3. `find_similar_rounds` - defense rounds with Killjoy abilities used inside B Site in the first 20 seconds. Round set R1, 41 rounds, 9 teams.
4. `responses_to(R1)` - per attacking team: abilities used toward B Site, from where, entry player, result.
5. `compare` - rounds with a flash from B Main before entry against rounds without.
6. Draft: three claims, each tied to a result.
7. Checker: all numbers match, all claims have rounds, one claim has only 3 rounds and is downgraded to "not enough rounds".
8. App: answer cards with round links; "Show on map" draws the most common entry; "Open heat map" shows attackers' positions in those rounds.

## 8b. Example: looking beyond the open game

Games, dates and numbers below are invented.

The coach is reviewing 100 Thieves against Sentinels on Ascent, round 11, and asks: "What does Sentinels usually do
during eco rounds?"

1. Context: open game 100 Thieves vs Sentinels on Ascent. "Usually" asks for a wider look. Sentinels are on defense
   in the open round, so defense it is; the other side is offered, not mixed in.
2. `check_coverage` - Sentinels on Ascent: this game and 3 more in the library. Step 2 of the ladder is enough.
3. `find_games` - Sentinels, Ascent, library only. Game set G1, 4 games.
4. `find_rounds(G1)` - Sentinels on defense, buy level eco. Round set R2, 9 rounds in 4 games.
5. `position_heat(R2)` - rounds with 3 or more Sentinels recorded on B by 0:30, per game and per opponent.
6. Draft: one claim for this game, one per opponent for the other games, each naming its games and rounds.
7. Checker: numbers match, every claim names its games, one definition and one side throughout. The 2 rounds in
   this game are shown as rounds, not as a habit; the 9 rounds are called small.
8. App:

```text
Looked at: This game (14 Nov) | 100 Thieves, 12 Oct x | Paper Rex, 30 Oct x | Paper Rex, 21 Sep x  [This game only]
Eco round: Sentinels on defense, buy level eco. Stacked B: 3 or more players recorded on B by 0:30.
In this game            2 of 2 eco rounds, too few to call a habit           R2, R8
Other games on Ascent
  Against 100 Thieves   1 of 2 (with this game: 3 of 4 across 2 games)       12 Oct: R3, R9
  Against Paper Rex     1 of 5 across 2 games                                30 Oct: R2, R7, R10 / 21 Sep: R4, R9
Small sample: 9 rounds in 4 games. What they did, not why rounds were won or lost.
Not looked at: Sentinels on other maps                          [Include - weaker evidence]
```

## 9. To decide

- Ask the organisers whether the online version may use GRID data with a user's own model key.
- How much memory the laptop has, which decides the model size.
- The minimum number of rounds before a number is shown.
- Whether "Little homie" can be the face of it. The name is what Gekko calls his creature; the creature itself is
  Riot's character.
- How many other games a wider look reads at most, and which come first.
- Whether a patch or roster change should cut off older games.
- Whether evidence from other maps is ever shown by default, or only when asked.
