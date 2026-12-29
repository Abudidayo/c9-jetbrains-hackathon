# Little homie agent harness - design

Status: **design, revised on 2026-12-10 in C9-79 and again on 2026-12-11 with Jessica's answers to the five
points asked in C9-79. Abdullah agreed it on 2026-12-14 (`docs/DECISIONS.md` D-038).** First written 2026-12-04.
Built since: the ask panel (C9-52, C9-56), the tools and the checker (C9-39), the answer flow (C9-46, D-054), the look
at other games (C9-53) and the local model (D-058).
The prototype board "How the assistant works" shows the same design, with the boards "Ask little homie" and "Little
homie sprite". The boards, this document and the sub-issues of the big issue
"Little homie agent harness" (C9-71) must say the same thing: if one changes, update the others.

One rule shapes the whole design: `docs/DATA_LICENSING.md` rule 4, no hosted LLM features over GRID data. So the model
runs on the coach's own machine and match data does not leave it. See "Where the model runs".

## 1. What it is

The assistant (working name "Little homie", short for "my little homie", what the agent Gekko calls his creature in
VALORANT) is a small agent harness inside the game review. A coach asks a question, optionally about an area of the
map or a block of a panel they highlighted. An AI model decides which lookups to run. **Our own code** runs those
lookups on the local match data and hands back small result tables. The model writes the answer from those tables
only. A checker, which is plain code and not AI, confirms every number and every round against the tables before the
coach sees anything. The answer then shows itself in the app: it marks the map, opens a panel at the right place,
jumps Replay to a round, or writes the note on a snapshot the coach took. An answer that no map or panel can show,
such as an ability order, a comparison or how other teams play against a setup, appears in the little homie chat.

It reads other teams' games in the library when the question needs them, for example "How would Sentinels play
defense on this part of the map?" (section 7).

Not in it: first kills. Lineups wait on a decision (section 12).

## 2. Build parts

Each part is built under one sub-issue of C9-71.

| Part | Sections | Sub-issue |
|---|---|---|
| The tools and the checker | 5 Find, Count and Reference tools, except `find_similar_rounds` and `responses_to`; 6 rules 1 to 6 and 10 to 12, with the checker tests; 8 | C9-39 The tools it uses and the checker |
| The model and the answer flow | 3, 4, 9; 11 example 1 as a test question | C9-46 The model and the answer flow |
| Showing, drawing and writing notes | 5 Show tools; 6 rules 7 to 9; 10 "The answer", "Answers in the chat" and "Snapshot notes" | C9-56 Real answers in the review, drawing and writing notes |
| Look beyond the open game | 7, with `find_similar_rounds` and `responses_to`; 6 rules 13 to 16; 11 example 2 | C9-53 Look beyond the open game |
| The character and the ask panel | 10 "The character" and "The ask panel" | C9-52 The character and the ask panel |
| Open decisions | 12 | C9-71, under "Decide here" |

## 3. The answer flow

```text
 Coach asks (typed or suggested, optionally about a highlighted area or panel block)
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
 4. Model writes a draft: claims, each pointing at a result, and options
        |
        v
 5. Checker              code, not AI: numbers match, rounds named, sample big enough, no promises
        |
        v
 6. App                  facts with map crops and rounds, answers in the chat, options to try, marks on the map,
                         snapshot notes
```

The loop between 2 and 3 repeats until the model has enough, up to a fixed number of steps and a fixed time (rule 11).
A draft the checker turns down goes back to the model with the reasons, within the same limits. If no draft passes,
little homie says it could not find the answer in the data and suggests a question it can answer.

**The draft.** The model writes the answer as separate parts, not one block of text, so code can check each one:

- A **claim** is one row of a result, for example C1.3 from `ability_use`. The model only names the row. Code writes
  its sentence and adds its rounds (D-054).
- An **option** is an agent, one of its abilities and one sentence on what that ability can do here.

Answers are short and plain: one line per fact.

## 4. Context

What the model is given each time.

**The game state (taken the moment the coach asks, or takes a snapshot with the camera)**

The question carries the highlighted part's view, or the open tab's view when nothing is highlighted, in the service's
`SnapshotView` shape (D-037). Python reads the open game's record to describe the round and moment in that view.
Little homie uses this context to choose counts. Answer facts still come from count rows (D-054). Plain code decides
whether the question is about the open round ("this round", "like this", or "now", but not a "Now" that leads into
the question). A question that names a side keeps it. Only for a question about the open round does the prompt name
the round sets for that round's sides, in place of the usual ones. The context:

- The game's details (teams, map, date), which round, and how far into the round the replay is (minutes and
  seconds).
- The in-game clock, the score before this round, the sides, and each team's buy once the moment is known to be
  past the buy phase.
- Who is alive, each player's last recorded place and how long ago it was recorded, gun and abilities left, and the
  spike carrier when the record names one.
- The latest recorded kills, ability uses and spike actions up to this moment. An ability use gives where the caster
  stood. If earlier events were left out, the context says how many.

The game state is match data. It may only be sent to a model running on the coach's machine (section 9). A snapshot is
only ever what the coach takes with the camera (section 10); it keeps the game state from the moment it was taken.

**Inside the review (what the coach is looking at)**

- The open tab (Replay, Utility, Stats, Heatmap or Evaluations) and its filters.
- The highlighted places (for example "B Site, B Main") or the name of the panel block. The view holds the map box.
- The selected team, player and side.
- Which team is the coach's own (from My team), so "we" and "they" are clear.
- What is already drawn on the map. The view carries the coach's drawings; describing them to the model is not built
  yet.

**Outside the review**

- Other games in the library, chosen by the question: the same team's other games, same map first, and other teams'
  games when the question is about them or about how teams play against a setup (section 7).
- The agents each of the coach's own players has played in the library's games, for "If we played another agent"
  (section 10).
- Agent and ability reference: what each ability does. Public game information, not match data.
- Map reference: area names and shapes.

**Always included**

- The tool list.
- The rules in section 6.
- The list of things the data does not contain (section 8), so it can say "I don't have that" early.

## 5. Tools

Four families. The model can only ask for these; it cannot run its own queries.

**What every Find and Count tool returns.** A result has a name the draft can point at (for example R1), its rows, the
sample it was counted over (rounds, and games when there is more than one), and the round references behind each row.
A round reference names its game (opponent, date, map), the round number and, where it matters, the time in the
round. Missing data comes back as missing, never as zero. The exact field names are set in the service code, like
every other data shape (D-024).

### Find - choose which games and rounds to look at

| Tool | What it does |
|---|---|
| `check_coverage` | Runs first, by the app and not the model: is there enough data for this question? Returns how many games and rounds exist for this team, map, side and agents, and which kinds of data are filled. |
| `find_games` | Games in the library on this machine by team, opponent, map, side, date and agents played. Returns a named game set, open game first, with the agent each player played in each game. Never looks outside the library. |
| `find_rounds` | Rounds inside those games by side, buy level, pistol or not, plant site, who won and how it was won. The plant-site filter offers sites on the open map and uses Replay's rule (D-055). Returns a named round set the other tools reuse. Buy levels use the one rule the Economy panel uses, so "eco round" means the same thing in every game. |
| `find_similar_rounds` | Rounds that look like this one, in any team's games in the library. The match is on things the data has: side, which abilities were used in which area in which time window, and how many players were recorded in the area. Returns a named round set, split per team. |

### Count - the statistics

Every one takes a round set and returns counts, the sample size and round references. When the round set spans
several games, the result is split per game and per opponent, and every round reference carries its game. Each tool
uses the same counting code as the panel its facts open in, so a number in an answer and the number on screen always
agree (`docs/ARCHITECTURE.md`). A tool whose facts no panel shows answers in the chat (section 10).

| Tool | What it does | Data it reads | Opens in |
|---|---|---|---|
| `count_kills` | Kills or deaths in an area, for a team or one player, with the agent each counted player played, by part of the round (D-033). A kill there is a fight won (D-044). | kills, positions | Heatmap |
| `duels` | Who wins which fights, player against player: how many fights two opposing players had and how many each won. A fight is one kill between opposing players, as on the Duels panel. Fights in an area come from `count_kills` (D-044). | kills | Duels |
| `weapon_use` | In how many rounds a team or player had a gun at the end of the buy phase, or got a kill with it (D-051). Offered for open-game answers. The round set gives the side and buy level. | kills, loadouts | Economy for guns they had, Chat for kills |
| `ability_use` | In how many rounds an agent or player used an ability, where they stood, the named place they faced, and when in the round (D-045). Never where it landed. | abilities, casts | Utility |
| `economy` | Buy level each round for one team, the round set's team unless another is asked for, by the same rule as the Economy panel. A second call counts the other team. | loadouts, rounds | Economy |
| `position_heat` | The rounds in which a team or one player was recorded in an area, and their share of recorded moments there, by part of the round (D-033). The round set gives the side. | positions, loadouts | Heatmap |
| `spike` | In how many attack rounds a team or player planted the spike, where they stood and when, and in how many defense rounds with a plant they defused it (D-047). Counts on a site and splits by site use Replay's rule (D-055). Counts in smaller spots use the nearest callout. A plant count on rounds picked by their plant site is turned down, as each of those rounds had a plant there. Who carries it is not counted. | bomb, positions | Replay |
| `ability_order` | Which two abilities a team uses within a few seconds of each other, 5 unless the question says otherwise, and in what order (D-046). | abilities, casts | Chat |
| `responses_to` | For a set of rounds showing one play, what the other side did: abilities used in the area and from where, how many players, and how each round ended. Split per team. | abilities, casts, kills, rounds | Chat |
| `compare` | The same count on two round sets, side by side, each with its sample size (D-048). A claim cites one of the two counts. | any of the counts above | Chat |

### Reference - not match data

| Tool | What it does |
|---|---|
| `agent_abilities` | What each ability of one or more agents does, in Riot's own words (D-049). Options come from here. |
| `map_areas` | Area names and shapes for a map. Turns a highlighted box into names such as "B Site, B Main". |

### Show - act inside the app

Plain code runs these on the facts of a checked answer. The model isn't offered them (D-059).

| Tool | What it does |
|---|---|
| `draw_on_map` | Draws with the same pen, arrow, text, markers and ability icons the coach has, on little homie's own layer and in its own colour. |
| `open_view` | Opens a panel with its filters set and the item picked, for example the Utility panel on Killjoy's Turret, or the heat map for one player on defense. |
| `jump_to_round` | Moves Replay to a round and time in the open game. |
| `open_game_at` | A reference that opens another game at a round. It opens only when the coach clicks. The open game keeps its round and time, and one click brings the coach back. |
| `write_snapshot_note` | Writes the note on a snapshot the coach took, when they click "Let little homie write it" (section 10). |
| `suggest_briefing_card` | Writes a short briefing card in the chat: the facts that matter for one team or map, each with its rounds. There is no briefing page. |

### Not in the tool list

A tool does not stay out just because the map cannot show its answer: that answer goes in the chat.

| Tool | Why |
|---|---|
| `highlight` | Merged into `open_view`, which opens a panel with the item already picked. |
| `find_lineups`, `suggest_lineup` | They need a lineup library: the data has no landing spots, only where a player stood and aimed. The library went with the Lineups tab (D-023), so whether it comes back is in section 12. The research on lineup sites is in this file's git history. |

First kills are out of the product, so `count_kills` does not split by first kill. Code answers a question that needs
them with "I don't count first kills or opening duels.", before the model is asked, and a question it can answer
instead. When part of the question can be answered without them, the model answers it and the answer has that sentence
as a note (D-054).

## 6. Rules

Code enforces these, not the model. Each one has a test that feeds it a draft or a call that breaks it.

1. **Numbers only from tools.** Every number in a claim must appear in the result it points at: digits, times such as
   0:34, round numbers, dates and number words. Words that stand for a count (always, never, every, all, most,
   usually, often, rarely, half) are only allowed next to the count they stand for, and only when the result shows
   it, for example "every" for 12 of 12.
2. **Every claim names its rounds.** Each claim carries at least one round reference taken from its result. No round
   references, no claim.
3. **Sample size is always shown.** Every count says what it was counted over, for example "5 of 12 rounds", with
   "across k games" when there is more than one game. When a pattern rests on fewer rounds than the minimum (to be
   decided; the examples use 4 rounds), the answer says it is only a few rounds, for example "2 of 2 eco rounds, only
   a few rounds", and uses no habit word such as usually, always or most. Under a second line (to be decided; the
   examples use 10 rounds) it is called a small sample.
4. **Says when it does not have the data.** `check_coverage` runs first. A question about something on the "does not
   have" list (section 8) gets a plain "this isn't in the data" and a question it can answer instead.
5. **Options, not predictions.** A claim says what happened in the counted rounds. An option says what an ability can
   do, from `agent_abilities`, and contains no number. Its ability is one of its agent's, looked up for this question,
   and its line says no more than Riot's text (D-049). Neither says something will work, and a round result is never
   joined to a habit as its cause: "took the site in 3 of those 4" is a count of its own, never "so they took the
   site". The checker sends back a draft with words of cause or promise, such as because, so they won, led to,
   counters, beats, wins the fight or will work. A question that asks why a round or the game was won or lost gets no
   answer, from code before the model is asked, and a question it can answer instead (D-054); one about fights won or
   lost, a loss right after a when word, which only says which rounds, or a question beside a remark on a loss goes
   on to the model; in doubt, code turns the question away. Options use the agents
   the coach's team played in this game; an option with another agent names the game where one of their players
   played it.
6. **Read-only on match data.** Tools can only read.
7. **Its drawings are separate and undoable.** They go on little homie's own layer, in its own colour, and the coach
   can hide or clear them in one click. It never changes the coach's own drawings or notes.
8. **Nothing is saved without a click.** A snapshot note is only saved when the coach clicks "Save to Evaluations",
   and the coach can edit it first.
9. **Stand position, not landing spot.** An ability from the data is drawn where the player stood and faced. An option
   is drawn as a plan for the coach's team, never as where an ability landed in a game: the data has no landing
   spots.
10. **Known data faults are filtered in the tools.** Corrected events, replayed rounds and renamed players are handled
    inside the tool code, so the model cannot count them twice.
11. **Limits.** A fixed maximum of steps and time per question. If it runs out, it says so and shows what it found.
12. **Stays on topic.** It answers about the games in the app. It is not a general chatbot.
13. **Only games on this machine.** A wider look reads the local library only. Nothing is fetched from outside.
14. **Like for like.** A round from another game counts only under the same definition: same side, same buy level.
    Sides are never mixed. The answer states the definition once. Only `compare` puts two buy levels side by side, for
    one team in the same games, and then each claim states its own (D-048). `economy` counts the buy levels
    themselves, so its rounds share a side only.
15. **Every claim names its game.** Each pattern cites opponent, date, map and round numbers. "In this game" and "in
    their other games" are kept apart, and a pattern that differs by opponent is shown per opponent. Counts are
    "n of m rounds across k games", with fight counts on `duels` given in fights over the rounds counted, as in "2 of 3
    fights over 12 rounds" (D-044). When a sentence can't say which rounds were counted, such as only those a team won,
    the claim says it beside the text (D-054). Small samples are called small. A count over several games cites a round
    from each game it found one in; a game where it found none has no round to cite.
16. **Opening another game is a click.** References open only when the coach clicks. The open game keeps its place.

**Checker tests** (C9-39), each on invented sample data:

- A claim with a number that is not in its result is turned down, and so is a claim with a round that is not in its
  result.
- A claim with no round reference is turned down.
- A pattern under the minimum that does not say it is only a few rounds, or that uses a habit word, is turned down.
- "Every", "always" or "most" without the count that backs it is turned down.
- Fight-result wording must name the winner and match the fight count and named rounds on `duels`, and a claim on
  `duels` names no place, part of the round, weapon or ability. On `count_kills`, "won a fight" describes a kill,
  with the count still over rounds, and "lost a fight" is turned down, as a death can be a self-kill (D-044).
- A claim on `ability_use` has one fixed sentence: who used the ability, where they stood and the place they faced when
  its count has them, and the count. Anything else in it is turned down (D-045).
- A claim on `ability_order` has one fixed sentence too: the team, the two abilities with "and" or "then", the seconds
  and the count (D-046).
- A claim on `spike` has one fixed sentence too: who planted or defused, the place when its count has one, and the count,
  with "with a plant" after a count of defuses (D-047).
- A claim on `weapon_use` gives who had the gun at the end of the buy phase or got a kill with it, then the
  round count. A place, time or spike detail is turned down (D-051).
- A claim that cites `compare` itself is turned down: it cites one of its two counts (D-048).
- A claim or option with a word of cause or promise is turned down.
- An option with a number, or with an agent the coach's team did not play and no named game, is turned down. A number
  in an ability's name, such as ZERO/point, is part of the name, and "all players looking at it" is who an ability
  reaches (D-049).
- An option whose agent was not looked up with `agent_abilities`, or whose ability is not one of that agent's, is turned
  down (D-049).
- An option that gives its ability an effect Riot's text doesn't, such as a Prowler sent through a wall, is turned down
  (D-049).
- A claim about other games that does not name them, or that mixes sides or buy levels, is turned down.
- A question about something the data does not have gets "this isn't in the data".
- `draw_on_map` refuses to draw an ability from the data anywhere but where the player stood.

## 7. How far it looks

A question about a team's habits needs more than the open game. The words in the question set the scope:

- "Usually", "always", "tend to", "ever", "lately", "against other teams", "last time", "other games", "every game",
  "the games we have": look beyond the open game.
- "This round", "here", "just now", "like this": the open game only.
- Unclear: the open game first, plus one line on what a wider look would add.

The question also sets whose games it reads:

- A team in the open game: that team's games.
- Another team ("How would Sentinels play defense on this part of the map?"): that team's games, even when it is not
  in the open game.
- How teams play against a setup ("How do teams get onto B against this?"): every team's rounds that look like this
  one (`find_similar_rounds`, then `responses_to`), split per team. The answer shows every team that was counted (D-054).

A wider look climbs one step at a time and stops as soon as there is enough to say something:

1. The open game, when the team is in it.
2. The team's other games on the same map.
3. The team on other maps. Only when the coach asks, or when step 2 finds nothing. Marked as weaker evidence,
   because habits are map specific.

A look at how teams play against a setup stays on the same map unless the coach asks for others.

It only reads games already loaded in the library on this machine, never anything from outside. If no other game
matches, it says so and names what to load ("No other Sentinels games on Ascent here. Load one to compare.").

**Cost.** Several games are slower with a local model, so the model never sees their raw rounds. The Count tools add
up each game in our code and hand back a few lines per game plus round references.

**On screen.** An answer that reads more than the open game starts with a one-line "Looked at" strip: the open game,
then each other game used (opponent, date, map). Each one can be removed, and the answer is counted again without it.
A "This game only" switch narrows it back. What it did not read is named at the end ("Not looked at: Sentinels on
other maps"), with a button to include it. Round references are chips such as "vs Paper Rex, 30 Oct, R7". A click
opens that game at that round in a second tab; the open game stays at its round and time, one click away.

## 8. What the data can and cannot answer

Checked against the local extract on 2026-12-04 (table and column names only).

**It has**

- Games: map, patch, both teams, score, winner.
- Rounds: side of each team, winner, how the round was won, start and end time.
- Kills: killer, victim, weapon, time, where both players stood.
- Damage: who hit who, with what, how much, where both stood.
- Abilities: who used which ability, when, where they stood, which way they faced, charges left.
- Spike: plant, defuse, explosion, pickup, with time and spot.
- Economy: per player per round at the end of the buy phase - credits, loadout value, armour, weapons, ultimate points, agent.
- Items: buys, pickups and drops with time and spot.
- Positions: where a player was at the moments something happened to them.

**It does not have**

- Continuous movement. A quiet player has no recorded position, so "pushed up slowly" can only be estimated.
- Where an ability landed. Only where the player stood and aimed.
- A site name for a plant. Replay and little homie name the site from where the planter stood when a site is close
  enough and clearly nearer than the others (D-055). Otherwise, the site is unknown and the answer gives the reason.
- Who could see whom, sound, or comms.
- Tournament names, map picks and bans.
- Video.

**Across games**

- Each game has its map, patch and both teams, so games can be grouped by team, map and opponent, and cut off by patch.
- Tournament names are missing, so a reference names the opponent, date and map, not the event.
- Roster changes are not marked; a new player only shows up as a new name. And "usually" can only mean "in the
  games loaded here", so the answer says how many that is.

**What this means for "how do we beat this"** (examples invented)

Little homie can say what a team did in the counted rounds and how those rounds ended, and offer options from what the
coach's agents' abilities can do. It cannot prove why a round was won, so a result is counted, never explained, and an
option is never promised to work.

- Allowed, a fact: "Killjoy used the Turret from B Site, facing B Main, in 5 of 12 defense rounds."
- Allowed, an option: "Fade - Haunt: Haunt over the B Main wall shows who is on site before anyone walks in."
- Not allowed: "Haunt beats this setup." "They lose B because the Turret faces B Main."

**And for "what do they usually do"**

It can count a habit across the games loaded here, game by game and opponent by opponent. Games carry map, patch and
teams, not the event, so a reference names the opponent and date.

- Allowed: "On defense eco rounds, Team A was recorded in B Site before the plant in 3 of 4 rounds across 2 games
  against Team B."
- Not allowed: "Team A always stacks B on eco."

## 9. Where the model runs

**Decided by Abudi, 2026-12-04:** the model runs on his own Mac laptop. Nothing leaves the machine, which fits the
data licence.

A local model is allowed: licence section 4(c) permits AI tools on the data for the project, and nothing is uploaded.
Limits: only during the Hackathon Period, and no training or fine-tuning of a model on the data that is shared or
kept afterwards (section 3(d)). Source:
https://github.com/cloud9esports/stl-hackathon-2026-grid-starter/blob/af2355877299e99b27e247951415e6fb5a40fc82/LICENSE.md#L46

**The model (D-058, agreed 2026-12-22):** gpt-oss-20b, an open model with tool calling, run by llama.cpp's own
server. The service starts it at the first question and stops it after 5 minutes without one, or when the service
stops. It listens only on 127.0.0.1, works offline and needs a new key at each start. It speaks the same kind of API as
hosted providers, so the harness code does not change between local and hosted. Setup is in `service/README.md`.

On Abdullah's 36 GB Mac, the target, Example 1 on the invented sample was answered and checked in 7.0 seconds on
2026-12-23 and 8.7 on 2026-12-25, after about 3 seconds to load the model, and in 3.8 and 6.6 seconds when asked again.
On 2026-12-25 the 24 invented questions took 2.8 seconds at the median and 6.6 at most, and 18 matched their expected
answers. The other 6 were true facts from other rows, though one also had two options that its abilities can't do. 219
more took 4.2 seconds at the median and 26.7 at most. On 2026-12-27 Example 1 took 7.1 seconds, the same 18 matched, and
of 201 more questions 82 got a good answer, 26 one that could mislead and 2 a wrong option, against 73, 36 and 12 two
days before. D-058 says what was changed in between and what is left. Jessica's 24 GB MacBook Pro was a little slower: 7
to 8 seconds, and about 4.5 at the median. `service/time_little_homie.py` measures it. The model uses about 14 GB of
memory while it runs.

**Online version (D-060, 2026-12-21):** the hosted sample site lets judges ask little homie with the team's own OpenAI
key, behind logins we give them. It replaces the idea of 2026-12-04 that each user adds their own Claude, ChatGPT or
Gemini key. The service reads only the invented sample there, and the laptop version never uses a hosted model.

What this does and does not solve:

- Judges need no key and no setup. We pay for the questions, within the limits in D-060.
- It is fine for the invented sample games.
- GRID data is a grey area. The organisers' licence, section 4(c), allows AI tools and services on the data "while
  building your Project", only for the project, with training and retention switched off. Whether that covers the
  running app sending lookup results to a hosted model is unclear. Our own rule 4 is stricter and forbids it.
- GRID data use ends with the Hackathon Period, hosted or local.

So, until the organisers answer: no GRID games in the online version. GRID games stay in the laptop
version with the local model.

The key is a secret on the server only. It is never logged, never shown and sent only to OpenAI.

## 10. On screen: the character, the ask panel and the answer

**The character**

- Little homie lives on the Game review screen as a small pixel companion with no mouth, drawn from the sprite sheet on
  the "Little homie sprite" board. Its home is on the right; the coach can drag it anywhere, and it never covers the
  map controls.
- Hovering it shows two buttons: the pencil, to highlight an area of the map or a block of a panel and ask about it,
  and the camera, to take a snapshot for Evaluations.
- Its state follows what it is doing, as on the "Ask little homie" board:

| State | When |
|---|---|
| idle, then sleeping | Nothing is happening for a while. |
| hover | The pointer is over it and its two buttons show. |
| held, landing | The coach drags it and lets go. |
| listening | The coach is highlighting something or typing a question. |
| thinking | The tools are running, or a snapshot note is being written. |
| talking | Each fact appears as it is marked on the map. |
| drawing, writing | It marks the map with the pen or arrow, or writes text on it. |
| walking | It moves across the screen to where it will mark. |
| done | A checked answer with options is shown, or a snapshot note is ready. |
| unsure | The answer has no options ("Data only"), or the data cannot answer it ("this isn't in the data"). |

- With reduced motion turned on, it stays still: the state changes, the animation does not play.

**The ask panel**

- The panel opens on the right. The coach types a question or picks a suggested one. Suggestions show when the panel
  is empty, and as "Ask next" after an answer.
- A highlighted area or block shows with the question ("Highlighted: B Site").
- Earlier questions for this game stay in the panel, kept with the coach's work for the game
  (`/work/games/{game_id}/questions` in `docs/API_CONTRACT.md`).

**The answer**

- Facts come first, as pictures: a small map crop with the thing drawn, one tick per round showing how often it
  happened, and one short line of text. Each fact has a link that opens it in its panel (Utility, Heatmap, Duels,
  Economy), and each tick opens that round in Replay.
- While it answers, little homie appears as its own named cursor, moves like a person, and marks each fact on the map
  as the fact appears.
- Then "Options to try": an agent, one ability and one line on what it can do here, each with "Show on map", which
  draws it as a plan (rule 9). When one of the coach's players has played another agent in a game in the library, "If
  we played another agent" swaps that option and names the game. Under the options, for example: "Options, not
  predictions. Based on 12 defense rounds in this game."
- Building blocks found: curved, human-like pointer paths (the approach used by the MIT-licensed ghost-cursor) and
  hand-drawn strokes (perfect-freehand, MIT). We draw our own cursor layer; no ready-made product does this for us.

**Answers in the chat**

Some answers have nothing to draw on the map and no panel to open: an ability order, a comparison, how other teams
played against a setup, a briefing card. They appear in the little homie chat as a few short lines or a small table,
each count with its sample and round chips that open the round. They go through the checker like every other answer.

**Snapshot notes**

The coach takes a snapshot with the camera: a block of a panel or a box on the map. The snapshot keeps the game state
from that moment (section 4): the round and replay time, who is alive and the game's details. In the snapshot pop-up
they can click "Let little homie write it". Little homie is given what the snapshot shows, as our code counted it, and
its game state, and picks which one to three of those counted rows the note says. Code writes the sentences and the
checker checks them like an answer. The coach can edit the note, then clicks
"Save to Evaluations". In the evaluation it is marked "Written by little homie". Nothing is saved without that click.

## 11. Examples

### Example 1: the open game, with options

Numbers below are invented. This is the first scripted answer on the "Ask little homie" board, shortened to two of
its three facts; the third, a count from `duels`, is found the same way.

The coach's team is Cloud9. The coach is on round 7 of Sentinels vs Cloud9 on Ascent, highlights B Site and asks:
"Sentinels hold B like this. How do we get onto the site?"

1. Context: open game Sentinels vs Cloud9 on Ascent, 24 Aug, round 7, Sentinels on defense, highlighted area B Site.
   "Like this" points at this game, so the scope is the open game.
2. `check_coverage` - this game has 12 Sentinels defense rounds, with abilities, positions and kills recorded. Enough.
3. `find_rounds` - Sentinels on defense in this game. Round set R1, 12 rounds.
4. `ability_use(R1)` in B Site - Killjoy used the Turret from B Site, facing B Main, in 5 of 12 rounds. Where the
   player stood and faced, not where it landed.
5. `position_heat(R1)` in B Site, before the plant - Sentinels recorded in B Site in 12 of 12 rounds. A count is
   one team or one player, so it doesn't say who was there together.
6. Draft: two claims, each pointing at its result, and three options from `agent_abilities` for Cloud9's agents in
   this game: Fade's Haunt, Raze's Boom Bot and Breach's Fault Line.
7. Checker: the numbers match and both claims name their rounds. The Fault Line option said it "wins the fight for the
   corner", a promise, so the draft went back once. The new line says what the ability does.
8. App: two facts, each with a map crop, one tick per defense round and a link to its panel (Utility, Heatmap). Three
   options, each with "Show on map", drawn as a plan. "Options, not predictions. Based on 12 defense rounds in this
   game." Nothing is saved until the coach clicks.

### Example 2: looking beyond the open game

Games, dates and numbers below are invented.

The coach is reviewing 100 Thieves against Sentinels on Ascent, round 11, and asks: "What does Sentinels usually do
during eco rounds?"

1. Context: open game 100 Thieves vs Sentinels on Ascent. "Usually" asks for a wider look. Sentinels are on defense
   in the open round, so defense it is; the other side is offered, not mixed in.
2. `check_coverage` - Sentinels on Ascent: this game and 3 more in the library. Step 2 of the ladder is enough.
3. `find_games` - Sentinels, Ascent, library only. Game set G1, 4 games.
4. `find_rounds(G1)` - Sentinels on defense, eco rounds. Round set R2, 9 rounds in 4 games.
5. `position_heat(R2)` in B Site, before the plant - rounds with Sentinels recorded there, per game and per
   opponent.
6. Draft: one claim for this game, one per opponent for the other games, each naming its games and rounds.
7. Checker: numbers match, every claim names its games, one definition and one side throughout. The 2 rounds in
   this game are called only a few rounds, not a habit; the 9 rounds are called small.
8. App:

```text
Looked at: This game (14 Nov) | 100 Thieves, 12 Oct x | Paper Rex, 30 Oct x | Paper Rex, 21 Sep x  [This game only]
Eco round: Sentinels on defense, eco rounds. In B Site: Sentinels recorded in B Site before the plant.
In this game            2 of 2 eco rounds, only a few rounds                  R2, R8
Other games on Ascent
  Against 100 Thieves   1 of 2 (with this game: 3 of 4 across 2 games)       12 Oct: R3, R9
  Against Paper Rex     1 of 5 across 2 games                                30 Oct: R2, R7, R10 / 21 Sep: R4, R9
Small sample: 9 rounds in 4 games. What they did, not why rounds were won or lost.
Not looked at: Sentinels on other maps                          [Include - weaker evidence]
```

## 12. To decide

- The old PRD, archived on 7 Dec (#19), ruled out automated counter-strategy advice and a generic chatbot. PRODUCT.md
  now has little homie, with options instead of predictions (D-023). Agree that this settles "the assistant vs the
  PRD".
- Ask the organisers whether the online version may send small lookup results from GRID games to a hosted model, with
  training and retention off.
- How much memory the laptop has, which decides the model size.
- The number of rounds under which an answer says it is only a few rounds, and where a small sample starts. The
  examples use 4 and 10.
- Whether "Little homie" can be the face of it. The name is what Gekko calls his creature; the creature itself is
  Riot's character.
- How many other games a wider look reads at most, and which come first.
- Whether a patch or roster change should cut off older games.
- Whether evidence from other maps is ever shown by default, or only when asked.
- Whether the lineup library comes back so little homie can answer about lineups in the chat. The data has no landing
  spots, so a lineup needs our own entry: where to stand, where it lands and a video link. Who would add the entries.
