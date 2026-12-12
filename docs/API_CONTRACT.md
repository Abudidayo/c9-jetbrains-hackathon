# Local match API

The service listens on `127.0.0.1:8000`. Match routes are read-only. The Pydantic models define the API types. The web app generates
TypeScript from [the exported OpenAPI schema](../service/openapi.json). Run `uv run --directory service python export_openapi.py`
from the repo root when the models change. The schema export reads no match data.

## Sign in

Every route outside the public sign-in, create-account, forgot-password and session-check routes requires a valid
local session. Without it the service returns HTTP 401 with `{"detail":"Sign in to use Team Scouter."}`, including
for game, Library, saved-work and OpenAPI requests. The Vite proxy adds the `/api` prefix on the browser side.
The hosted sample site (`SCOUTER_HOSTED=1`) has no sign-in and no `/auth` routes (DECISIONS D-030).

| Request | Body | Success |
|---|---|---|
| `POST /auth/sign-in` | `email`, `password` | 200 with `name` and `email`. Sets the session cookie. |
| `POST /auth/create-account` | `email`, `password` (at least 8 characters), `team` (1-80 characters) | 200 with the signed-in coach and session cookie. |
| `POST /auth/forgot-password` | `email` | 200 with a `message` that says to check for a reset link if an account exists. |
| `GET /auth/session` | None | 200 with `name` and `email`, or 401 when signed out. |
| `POST /auth/sign-out` | None | 204. Deletes the local session and clears its cookie. |

Sign-in errors carry a plain `detail` string. Wrong credentials return 401, too many attempts return 429,
invalid fields return 422, and unavailable sign-in or missing settings return 503. The browser's
`scouter_session` cookie is HttpOnly, SameSite=Strict, valid on `/` for 30 days over local HTTP.
Only its SHA-256 hash is stored locally. Auth0 tokens are discarded after the service retrieves the coach's profile.

## Match routes

| Request | Response | Scope |
|---|---|---|
| `GET /games` | `GameList` with `games` and `unreadable` | Game cards and index entries that could not be read across both collections |
| `GET /games/{game_id}` | `GameDetail` with `game` and `rounds` | One game, with rounds ordered by round number |
| `GET /games/{game_id}/rounds/{round_number}` | `Timeline` with `game_id`, `round_number`, `players` and `events` | One round of that game |
| `GET /games/{game_id}/stats/duels` | `DuelStats` | All opposing roster pairs in one game |
| `GET /stats/duels?game_id=…&game_id=…` | `DuelStats` | Opposing roster pairs across the selected games |
| `GET /games/{game_id}/stats/economy` | `Economy` with `game_id`, `counted_over`, `rule` and `buys` | What each team bought in each round of that game, and the kind of round |
| `GET /games/{game_id}/stats/utility` | `UtilityStats` | Each use of each ability in one game, and counts by side and part of the round |
| `GET /stats/utility?game_id=…&game_id=…` | `UtilityStats` | The same, across the selected games |
| `GET /games/{game_id}/stats/heatmap` | `HeatStats` | Where players were in that game, counted over a grid of the map |
| `GET /stats/heatmap?game_id=…&game_id=…` | `HeatStats` | The same across the selected games |
| `GET /openapi.json` | OpenAPI document | Types and routes only |

Use the opaque game ID returned by the list. Round numbers start at one. Dates and event timestamps are ISO 8601
with a UTC offset. A game time recorded without one is read as UTC by both the service and the web app. Every
nullable match observation has a reason in the same object's `missing` map, keyed by field name. For example, an
unknown team balance gives `credits: null` and a `missing.credits` explanation. Zero is a recorded value. Counts belong to the enclosing game, round, team or player as described below.

## Game cards and round results

`GET /games` returns an object. Read the cards from `games`. Each entry in `unreadable` has a plain-language
`reason`, an `added` flag and the game `id` when known. An unusable ID is `null` with an explanation in `missing.id`.
A malformed row can appear alongside readable cards. If all eligible rows are unreadable, the request still
returns 200 with an empty `games` array and the reasons. A failure to read an original collection index file returns 503.
`GET /games` and `GET /games/{game_id}` return 503 with a reason when the added-games folder cannot be listed.
Listing games refreshes the added copies. An unreadable added copy with a known ID can be removed by that ID.

- A `Game` has `id`, `added`, `source` (`invented` or `local`), `map`, `started_at`, `event`, `stage`, `teams` and
  `score_scope`. Each team has a stable `id`, a `name`, and its `rounds_won`. The score covers all rounds in
  this game. An unfinished game has an unknown final score. A finished game whose index row gives a score that isn't
  a whole number of 0 or more is unreadable; a blank score is unknown.
- A `Round` has `number`, `started_at`, `ended_at`, `winner_team_id`, `end_reason`, `teams` and `score_after`. The
  winner and win type come from the round result. Each team's `team_id` links to the card and its `side` applies to
  this round. `credits` and `loadout_value` are the team's recorded totals at the end of this round's buy phase.
- `score_after` lists each team's `team_id` and the `rounds_won` from round 1 up to and including this round, in the
  order of the game's teams. It is `null` with a reason in `missing` when it cannot be counted: a round between 1 and
  this one is not in the list, or this round or an earlier one has no winner from this game. Once a round's score is
  `null`, every later round's score is `null` too.
- A missing round list is null. A known round with no recoverable timeline still has a round summary.
  If an added copy no longer passes the add checks, game detail returns the rounds it can read with the
  reason in `missing.rounds`, including when the list still has rounds. A round
  start needs a readable round number. One without it is ignored along with its results and team and player
  reports, and the round in progress stays open. A round keeps the ID from its start, or the first ID an end gives
  it when its start gave none. An ID that any other event, such as an undo or the end of a buy phase, gives along with
  the number of a round that has no ID of its own also names that round, even when the event is otherwise ignored.
  Each of these IDs keeps naming the round it was last given to for the rest of the attempt, even when that round
  starts again, as long as the round has no other ID. An end or reversal matches by ID when both give one, or by
  number when either ID is missing, unless its own ID named a round before a map restart. An ID that more than one
  round has names the latest of them. A round ID that is given must be text. An end or reversal whose sequence number
  is given but can't be read matches no round. An end or reversal with no matching round is ignored along with its
  results and team and player reports. So is an end for a round that is not open, which may repeat an earlier report,
  but that round counts as ended.
  A game start that names its own map begins a new attempt and switches to that map, unless it is late. An event that
  names no map belongs to the map in progress. Only a game start or a round start with a readable number changes the
  map in progress, and never back to a map that was in progress earlier, since maps are played one after another; such
  a start is late, and it still belongs to the map it names. So is a round start after a game end that stands, since
  no round starts once the game has ended. A late game start begins no new attempt and a late round start opens no
  round, and the results and totals such a start reports don't count, even when they can't be read, though its teams
  do. Before reading the report of a start that begins a new attempt, the service discards all earlier rounds, results
  and events for that map. The new attempt has no results yet, even ones reported with its start, as a round start has
  none. If the map's end, any results or any event that names a round, such as a round start or the end of a buy
  phase, were reported before the start, even ones undone since, later reports can still list the abandoned attempt's
  results, so the new attempt takes a result only for a round whose own end report names its winner, or one the game
  end's own full report names a winner for, until that end is undone or the round starts again. An entry for the round
  that names no winner gives no result, so it doesn't count. Each full report's results replace the earlier ones, so a
  later one can still change or drop such a result. Results given as null, or as anything other than a list, leave the
  earlier ones in place; within a list, an entry Replay can't read gives that round no result. An event that names a
  round of the abandoned attempt and none of the new one, such as a round end, a reversal or the end of that round's
  buy phase, is a late report from the abandoned attempt, so nothing it reports counts, not even its teams. A round ID
  that any event of an attempt gives names a round of that attempt, even when only the end of the round's buy phase
  gives it. A round start brings its round into the new attempt, and the new attempt's start for its next round can
  give an ID the abandoned attempt used, so a start is such a late report only when the new attempt has already
  started that round number or a later one. The start itself is outside a round. Replay skips player observations
  while no round is open, and after a game end that stands, even when the last round never had an end of its own; the
  game end's own report still counts for that round, as a round end's does, and so do round ends and undos. A round
  start opens the round and clears its earlier end. Undoing a start removes the round from Replay, and undoing an end
  reopens it, unless a later round has started since and its start still stands. Rounds are played in order, so such a
  late undo is ignored along with its results and team and player reports, and its round stays as it was. So is a
  start for an earlier round than the latest one the attempt has started. Undos come latest first, so once a later
  round's start is undone, an undo for the round before it is the next step back, not a late one. An event that names
  only earlier rounds than the latest one the attempt has started, such as a delayed end of an earlier round's buy
  phase, is a late report from those rounds. So is the start or end of a buy phase, or an undo of either, for a round
  that is over, even the latest one, since a buy phase comes before its round's end. Such a late report changes no
  round, and its results and totals don't count, even when they can't be read, though its teams do. Only the map or
  round an event names can show that it is late; any other report counts in the order the feed gives it. An event that
  names a round Replay can't match and not the latest one the attempt has started, such as the end of a later round's
  buy phase, is ignored as an unmatched round end is, along with its results and team and player reports. A start, an
  undone start and a reopened round also lose the round's result, including one reported with them, and a later report
  can give it again. A round being played has no result yet, so a report made during it gives it none, such as a
  result left over from an abandoned attempt; only the report with its end, or the game end's own report, can give it
  one. Once the game has ended, no round is being played. A game end that a later reversal undoes counts as never
  having happened: the round it left open was still being played, so the game end's own report and later ones made
  during that round can't give it a result, and the events after it count as part of that round. A round still open at
  the end of the feed never ended, so it has no result unless the game end stands. Adding a game still checks that
  such a result can be read, but doesn't use it.
  When an event opens or reopens a round, Replay treats an unreadable actor or target, or its unreadable ID, as
  missing even if another round was open.
  An undo pairs with the latest action of its kind by the same actor on the same target. Replay reads an event's
  actor and target, and their states and changes, only as objects, and their IDs only as text. Anything else can't
  be read and counts as missing.
  Replay skips null team and player entries. It skips sides, economy and player attribution for a reported team
  with no ID, including a blank or whitespace-only ID. A non-text team or player ID in an observation makes
  Replay unreadable.

## Economy

`GET /games/{game_id}/stats/economy` returns one entry in `buys` for each team in each round, in round order. An
entry has `round_number`, `team_id`, `side`, `credits`, `loadout_value` and `kind`. `credits` and `loadout_value` are
the team's totals at the end of that round's buy phase, which is what `counted_over` says. They are team totals, not
per-player buys. A total that was not recorded is `null` with a reason in the entry's `missing` map. It is never zero.

- `kind` is `pistol`, `full buy`, `half buy` or `eco`, named by one rule (DECISIONS D-032) that `rule` repeats in
  every response: rounds listed in `pistol_rounds` (1 and 13) are pistol rounds. Any other round is a full buy at a
  loadout value of `full_buy_from` or more, a half buy from `half_buy_from` up to one below `full_buy_from`, and an eco
  below `half_buy_from`. Without a loadout value a round that is not a pistol round has `kind: null`.
- Find rounds by kind with the optional query parameters `kind` and `team_id`. Repeat `kind` to ask for several
  kinds, for example `?kind=eco&team_id=blue` for every eco round of one team. Entries without a kind never match a
  `kind` filter. An unknown `team_id` returns 404 and an unknown `kind` returns 422.
- `kinds` and `team_ids` say what the list was limited to: all four kinds and both teams when it was not filtered.
- The response has no round winner. It is not tied to who won the round, and no win rate is counted by kind of round.
- `buys` is `null` with a reason in `missing` when the game has no round records.

## Library teams and My team

`POST /library/games` takes a JSON `LibraryQuery` with a required `source` (`local` or `invented`). Optional
`search` matches every whitespace-separated word, ignoring case, across both team names, the map, event and stage.
`team_id` matches either side. `team_name` matches a team recorded by that name without an ID; such a team is a
choice of its own in `teams`, with an empty `id`, apart from any team with an ID and the same name. `map_name` and
`evaluation` match the recorded map and evaluation status. Blank team IDs and names, and spaces around map names,
are read as in My team (below).
Omit a filter or send null to include all values. `order` is `newest` by default or `oldest`. Games without a
recorded date appear last in either order.

The read-only response contains `games` (each with `game` and its evaluation `status`), `matching_games`, and
`total_games`. `teams` and `maps` are alphabetized choices from all readable games in the selected source.
Each team count covers the distinct games it played in that source. `active_filters` counts the team, map,
evaluation and non-default order choices. Search does not contribute to the badge. `unreadable` and
`unreadable_games` report unreadable index entries across the catalog, as in `GET /games`.

The local service reads status from saved coach work and ignores any supplied `statuses`. On the hosted sample site
the browser sends an optional `statuses` object keyed by game ID from its tab. The hosted service uses it for that
request only. A game without a saved status is `Not started`. An unreadable local evaluation has a null status with
a reason in `missing.status` and is excluded when a specific evaluation status is selected.

| Request | Response |
|---|---|
| `GET /teams?source=local` | `TeamDirectory` with the distinct team IDs and recorded names from readable Library cards |
| `GET /teams/overview?team_id={team_id}&source=local` | `TeamOverview` with the team, its record, recent form, players, filter options and unfiltered game cards |
| `GET /teams/games?team_id={team_id}&source=local` | `TeamGames` with matching cards, outcomes and both the matching and total game counts |

Use the same `source` as the Library display (`local` or `invented`). An old saved team ID can still be requested
when it has no games. The overview then returns an unnamed team and an empty list. A blank or whitespace-only
team ID on a game card is treated as absent in My team. It has no team picker entry, and a request for a blank
team ID matches no games. A team ID can hold any text, such as a slash or `..`, so both routes take it as the
`team_id` query parameter. In the path, an encoded slash would be read as a slash and a dot segment would be
dropped. Hosted mode serves these same read-only routes over the bundled, invented game. The browser's hosted
team choice lives in tab memory.

- The record counts wins, losses and draws over cards with both final scores. A tie has outcome `draw` and counts
  only as a draw. With no scored games, all three values are null. Recent form includes up to ten dated games, oldest
  shown first, including games with unknown results. Undated games are excluded from form. `shown_games`,
  `dated_games`, `undated_games` and `total_games` say what the form covers out of all of the team's games.
- My team uses only the latest map attempt for player observations and team reports, as Replay does.
  Player IDs, names and agents come from the observed round timelines. For each player name and agent, the
  service uses the report's state when usable and falls back to its change. Blank or whitespace-only text is
  absent, and so is a character that isn't an object. In either record, the character's name identifies the agent
  when present, otherwise its ID is used.
  A partial report without a usable value keeps the earlier one. A full report leaves that value missing.
  If a name that isn't text leaves a player without a name, in a full report or with no earlier name to keep, the
  game's rounds can't be read.
  In a full report, name and agent observations come only from players listed in the state.
  Agent counts are distinct games in which an agent was seen for that player. An agent recorded by Riot's
  agent ID and the same agent recorded by name count as one agent, under its name. The main agent has the largest
  such count, with ties broken alphabetically.
  `games_with_agent` and `observed_games` give the scope for each player. A game can count for more than one agent if
  the feed records more than one. If the feed reports a player on more than one team anywhere in that attempt,
  including reports outside rounds and reports Replay ignores, such as a late round end or start, no team counts that
  player's agents, K/D or appearances for that game. A late report from an abandoned map attempt isn't part of the new
  attempt (see below), so its teams don't count. A team ID in a player's own event state or change counts at the top
  level and in its series, game and round parts. Blank or whitespace-only team IDs count as absent.
  The game counts towards a team's player coverage only if it has another player recorded for that team alone.
  Player data coverage can be lower than the team's Library game count. Players and K/D come from the match feed
  alone, so a missing or unreadable ability file leaves them in. A game whose rounds Replay can't build, such as a
  round that ends before it starts, counts as an unreadable feed. The service caches the outcome of reading each
  game's players, including an unreadable feed, until the game's summary or feed changes. It retries I/O failures
  on the next visit. A team overview discards readings for games that are no longer in the Library.
- K/D divides the sum of a player's kill totals by the sum of their death totals, one pair per game. The last report
  that touches either total must give both totals as non-negative whole numbers in a full report of that game. Kills
  and their reversals touch both players' totals, even when the feed doesn't record them as players. Either total in
  the state or change of an event's own actor or target also counts, even after the last round, unless the feed
  records that actor or target as something other than a player. Actors and targets must be objects when present.
  K/D checks a player's state and change objects, their series, game and round parts, and their kill and death
  fields. An actor or target ID or type must be text whenever given, for any event and with or without counts.
  A value of another type makes the event unreadable for K/D. Null and missing values are absent, and so is a
  blank type.
  A kill or reversal with a missing player leaves totals unknown. A count given as null proves no total, but the
  player's totals then need a new full report. A null or missing full-state flag means the report isn't full.
  Any other value for that flag must be true or false. Series reports and changes and their game, team and player
  entries must be objects when present. Their game, team and player lists must be lists. Each player entry needs a
  nonblank text ID, and a game that reports any player needs a nonblank text map ID. Game IDs must be text when
  present. K/D does not use team IDs. Kill and death counts must be whole numbers when present, including in
  changes. An unreadable event or report, including a wrong type in a field K/D uses, leaves every player's totals
  in that game unknown. A round start without a readable round number, an unmatched round end or reversal, another
  event that names a round Replay can't match and not the latest one, an end for a round that is not open, or a
  start or undo that comes after a later round has started, gives no
  totals, but if it reports any, or they can't be read, every player's totals in that game are unknown until the
  next full report. A later full report restores
  totals only for the players it gives both counts for. Valid changes alongside a complete full report do not
  change its totals. A game is left out rather than counted as zero when the last report does not give both totals
  or the game has no confirmed finish. A game end must name this map in its own target record. A game-end
  reversal routed to the map clears that end. A start that names this map in its own target record begins a new
  attempt and clears the earlier game end, round ends and player totals, unless the feed has already moved on from
  this map to another. Such a late start gives no totals and leaves them as they were, even when its report can't be
  read. So does a round start for this map once the feed has moved on from it or after a game end that stands, an
  event that names only earlier rounds than the latest one the attempt has started, and the start or end of a buy
  phase, or an undo of either, for a round that is over. A full report on the start or later can establish player
  totals for the new attempt. Without a confirmed end, the final score must be known and above
  0-0, every round up to that score's last round must be closed, and the feed must show no round after it, not even
  in an event Replay can't use, such as an end without its start, an undone start or the end of a later round's buy
  phase. Any event whose actor or target is a round with a readable number shows that round, unless it is a late
  report from an abandoned attempt. An actor or target that gives no type is a round when the event's type names a
  round in its place, as `round-ended-freezetime` does for its actor.
  A round that starts again or has its end reversed needs another end. Undoing a round's start, or starting the round
  again, takes back the play since it started, so each player whose totals changed since then has unknown totals until
  a full report gives both again, which may be that event's own. `kills` and `deaths` are the summed totals and
  `games` counts the games used. A player with no such game has a null K/D object. If the counted games have zero
  deaths, the ratio is null and the kills still count. A game whose feed or rounds can't be read still supplies its
  index result and card, without its players.
- A final score counts when the other team's ID is missing or blank. That opponent is grouped by its recorded name in
  recent form and the opponent counts, with an empty `id`. An opponent with neither an ID nor a name has no opponent
  entry. A name alone cannot link those games to an opponent with a recorded ID. An opponent with an ID goes by its
  latest recorded name in recent form and the opponent counts, as in the team picker, even in a game that recorded
  another name for it or none.
- Filter with `opponent` (team ID) or `opponent_name` (the recorded name of an opponent without an ID), `map_name`,
  and `result` (`all`, `win`, `loss`, or `draw`). `order` is `newest` by default or `oldest`. Games without a date appear after the dated games in both orders. Each entry wraps the same `Game`
  used in the Library with the selected team's outcome. My team trims spaces around recorded and requested map
  names, keeps letter case, and treats a blank name as absent. Opponent counts cover all of that team's cards
  before filtering.

## One round over time

- `players` contains timestamped player state changes in chronological order. Each includes `at`, `player_id`,
  `team_id`, `name`, `agent`, `position`, `alive` and `abilities`. Positions are world-space x/y in centimetres.
  A sample carries the last recorded state for that player in the round. The observations are discrete. Each ability
  entry gives an `id` and the player's remaining `charges` at that time. An explicit empty inventory in post-event state or a
  player delta clears the recorded abilities. A cast target can also supply the remaining count for that ability.
  A partial update can report player changes in either the post-event state or the delta. An absolute charge count
  takes precedence. A charge increment without a known starting count leaves the count unknown.
- `events` contains recorded casts, kills and spike actions, ordered by `at`. A `cast` has `player_id`, `ability_id`,
  `charges_left`, `cast_position` and `position_source`. The point is where the caster stood. A matching ability
  supplement supplies the interpolated position when available, otherwise the service uses the feed's caster position
  or returns null. Only casts linked to round events are included. There is no landing field.
- A `kill` has `killer_id` and `victim_id`. A `spike` has the feed's `action` and `player_id` when known.
  A reversed kill removes the death. The replay rebuilds affected players from their ordered observations,
  skipping the reversed action's own effect. Independent spends, gains and positions retain their original times.
  A cast's charge cost comes from the matched supplement or the cast target's charge delta when available.
  When only balances are available, two known readings establish the net change. The reader pairs the observed
  spend with the refund on reversal and retains any excess movement as independent. That split is an inference
  when the feed supplies only net amounts. If the cast amount cannot be determined, the corrected count is null.
  Rolled-back round attempts are excluded. An empty event list means the observed round stream contained no matching
  action. A missing stream is null.

Unknown games and rounds return HTTP 404. Invalid round-number syntax returns 422. An unreadable local index or
feed returns 503 with "The local match feed could not be read.", on every game route and for every failure that Find
games reports as records that could not be read. That includes a time that can't be read, a round whose times don't
all give a time zone or all leave it out, a round whose start, barrier drop and end are out of order, and a player
position that isn't a finite number (such as `"NaN"`), which counts as unreadable like a position given as text. The
round timeline checks the times of the round it returns, and the Heatmap, Utility and Duels routes check every round
they read, including when counting across games, for an original game as for an added copy. An original game's
details and Economy still open when its round summaries can be read, as on `main`. After changing the contract, update this document, export the schema and regenerate existing
web types in the same pull request.

## Duels

Every kill between opposing players is one fight and the killer gets one win (DECISIONS D-031). The service uses
the corrected timeline and can verify a player's team from another round of the same game. Each participant must
have one unambiguous team for the game. Teamkills, self-kills, reversed kills and rolled-back attempts are excluded.

- `rosters` contains one entry per game and team, with `game_id`, `team_id` and `players`. Each player has a
  `player_id`, `team_id`, `name` and `agent`. The roster shows each player's last recorded name and agent for
  that game and team. Conflicting team observations can place a player on multiple rosters in the same game.
- `pairs` contains one entry for every pair with confirmed opposing team assignments in any selected game. Each
  entry has two opaque `player_ids`, `fight_count`, `wins_by_player` keyed by ID, and `fights`. Each fight gives
  `game_id`, `round_number`, `at`, `killer_id` and `victim_id` for opening the replay at the kill. Fights follow the
  requested game order, then round and event time. A player can have zero wins after a recorded fight.
- `counted_over.games` lists each requested `game_id` and its usable `round_numbers`. The same shape on each pair
  lists rounds where both players had observations or a corrected kill confirmed they met. It includes only games
  with such rounds.
  When the pair had no recorded fights, both counts are null and `fights` is empty. `missing.fight_count` and
  `missing.wins_by_player` are `never_met` if the pair has usable rounds or `no_evidence` if it has none.
- `excluded_rounds` identifies rounds by `game_id` and `round_number`. `no_timeline` means the round lacked an
  event stream. `no_opposing_players` means the service found no pair of opponents from observations or corrected
  kills. A game with no round records has an empty `round_numbers` list and no excluded round entries.
- `excluded_kills` lists corrected Replay kills whose opposing teams could not be verified. Each entry has the same
  fields as a fight plus `reason`. `ambiguous_team` means at least one player had conflicting team observations.
  `unknown_team` means at least one player had no known team in the game. A round can still contain usable evidence
  for other pairs. Teamkills and self-kills are not fights and are not listed here, because their teams are known.
  An observation that lists a player on both teams is a conflicting team observation.

The multi-game route requires at least one `game_id`. Repeated game IDs are counted once, in first-requested order.
One optional `player_id` selects pairs containing that player. Two distinct IDs always return the pair containing
both: when no selected game confirms them as opponents, the pair has null counts, `no_evidence` and no counted
rounds, and any kill that could not be assigned stays in `excluded_kills`.
A duplicate player ID returns 422. Filters apply to `pairs`. Matching player IDs are combined across games, with
names, teams and agents recorded per game. An unknown game returns 404. An unreadable feed or invalid player
observation returns 503.

## Utility

Where and when each ability was used. Every use is one cast that the Replay shows (a reversed cast is not a use).
Uses are grouped per team, player, agent and ability. A player who plays two agents (in different games) is two
groups, so an ability is counted only over the rounds in which the player had that agent. The routes read the same corrected round replay as the round
timeline, with the same round clock and the same positions.

```json
{
  "rule": {"parts": ["before_plant", "after_plant"], "plant_event": "player-completed-plantBomb", "summary": "..."},
  "place_rule": {"radius": 1500.0, "summary": "..."},
  "filters": {"side": null, "part": null, "team_id": null, "player_id": null, "ability": null},
  "counted_over": {"games": [{"game_id": "practice.1.ascent", "round_numbers": [1, 2]}]},
  "players": [
    {
      "team_id": "blue", "player_id": "kite", "name": "Kite", "agent": "Jett",
      "rounds_without_inventory": [], "missing": {}
    }
  ],
  "abilities": [
    {
      "team_id": "blue", "player_id": "kite", "agent": "Jett", "ability_id": "cloudburst",
      "uses": [
        {
          "game_id": "practice.1.ascent", "round_number": 1, "at": "2026-01-01T12:00:14Z", "seconds": 9.0,
          "seconds_after_buy_phase": 4.0, "team_id": "blue", "player_id": "kite", "agent": "Jett",
          "ability_id": "cloudburst", "side": "attacker",
          "part": "before_plant", "cast_position": {"x": 25.0, "y": 46.0}, "position_source": "supplement",
          "place": "Attacker Side Spawn", "place_status": "named", "missing": {}
        }
      ],
      "sides": [
        {
          "side": "attacker",
          "rounds_played": [{"game_id": "practice.1.ascent", "round_number": 1}],
          "rounds_used": [{"game_id": "practice.1.ascent", "round_number": 1}],
          "use_count": 1,
          "parts": [
            {
              "part": "before_plant", "rounds_played": [{"game_id": "practice.1.ascent", "round_number": 1}],
              "use_count": 1, "rounds_used": [{"game_id": "practice.1.ascent", "round_number": 1}]
            },
            {
              "part": "after_plant", "rounds_played": [{"game_id": "practice.1.ascent", "round_number": 1}],
              "use_count": 0, "rounds_used": []
            }
          ]
        }
      ],
      "overall": {
        "rounds_played": [{"game_id": "practice.1.ascent", "round_number": 1}, {"game_id": "practice.1.ascent", "round_number": 2}],
        "rounds_used": [{"game_id": "practice.1.ascent", "round_number": 1}],
        "rounds_unknown": [],
        "use_count": 1,
        "parts": ["... as in a side row ..."],
        "usual_time": {
          "from_seconds": 0, "to_seconds": 5, "covers": "all", "uses_timed": 1, "uses_in_range": 1
        },
        "uses_untimed": 0,
        "places": [
          {
            "place": "Attacker Side Spawn", "status": "named", "use_count": 1,
            "rounds_used": [{"game_id": "practice.1.ascent", "round_number": 1}]
          }
        ]
      }
    }
  ],
  "excluded_rounds": [],
  "excluded_uses": [],
  "excluded_use_rounds": []
}
```

- A use has `game_id`, `round_number`, `at`, `seconds`, `seconds_after_buy_phase`, `team_id`, `player_id`, `agent`,
  `ability_id`, `side`, `part`, `cast_position`, `position_source`, `place` and `place_status`. `seconds` is the time since the round started,
  the clock the Replay uses to open a round, so `at` and `seconds` land on the same frame there. It counts from the
  round's start record and **includes the buy phase**, so it is not the in-game timer.
- `seconds_after_buy_phase` is the in-game timer: `seconds` less the time the buy phase ended (the feed's
  `round-ended-freezetime` event, when the barriers dropped). A negative number is a cast during the buy phase. When the
  round did not record the end of the buy phase, or it was reversed, it is `null` with a reason in `missing`, never
  `seconds`. A screen that says "between 0:00 and 0:20" in the game's own time must use this field, not `seconds`.
  Both are rounded to 3 decimals for the response only: the part of the round is decided on the unrounded times.
- **The position is where the ability was cast.** `cast_position` is where the player stood when casting, with the
  same `position_source` as in the round timeline (`supplement` or `feed`). The feed records no landing point, so the
  response has none and no field may be read as one. A cast with no recorded position has `cast_position: null` and
  `position_source: null` with a reason in the use's `missing`. It is never `0, 0`.
- `side` is `attacker` or `defender` for the caster's team in that round. A round that did not record it gives
  `side: null` with a reason in `missing`. Such a use is listed under `uses` but belongs to no row of `sides`, and
  the round is named in `excluded_rounds` with the reason `no_side` (below).
- `part` is `before_plant` or `after_plant`, named by one rule (DECISIONS D-033) that `rule` repeats in every
  response. A round with no plant is all `before_plant`.
- Each entry in `sides` counts one side for that player and ability. `rounds_played` lists the rounds the player
  played on that side, which is the "of N" the counts are over, and `rounds_used` lists the rounds with at least one
  use, so "used in `len(rounds_used)` of `len(rounds_played)` rounds". `use_count` counts casts, so it can exceed
  the number of rounds. A side the player never played has no row. An ability the player held but never cast has
  `uses: []`, `use_count: 0` and the rounds they played: that zero is a real count, because the rounds are listed.
- `parts` gives the counts by part, each with its own `rounds_played`, the rounds that part is counted over.
  `before_plant` is every round played on the side. `after_plant` is only the rounds in which the spike was
  planted (a completed plant, D-033), so "used after the plant in 4 of 5 rounds" is over the 5 rounds with a plant
  and not the 12 played. Without a `part` filter, the side's own `rounds_played` is every round played on the side. An empty `rounds_played` on a part means
  there is no round to count over (for example a defence side that never saw a plant), which is not zero.
- **A missing ability row means unknown, not zero.** An ability has a row for a player and agent only when it was
  cast or was seen in a recorded inventory. A player whose ability inventory was not recorded in a round has the
  round in their `players` entry under `rounds_without_inventory`. Only a full state that lists the player's
  abilities records their inventory. A partial state or a change names only what changed, such as the charges a cast
  reports, so it is not an inventory, and a round in which the player cast but no full state listed their abilities
  is still listed there. An ability they held
  but did not cast in those rounds can have no row, or can have a row whose `rounds_played` includes those rounds,
  so a screen must read
  "never used" only for an ability that has a row, and show the rounds without an inventory next to it.
- `players` has one row per player and agent, with the last recorded `name`, for choosing an agent and then one of
  their abilities. `rounds_without_inventory` is narrowed by the `side` and `part` filters like `rounds_played`.
  `abilities` is ordered by team, player, agent, then ability. Uses follow the requested game order, then round and time.
- `counted_over.games` lists each game and the round numbers that were read. `excluded_rounds` names rounds that are
  missing from a count: `no_timeline` (the round has no event stream, so it was not read) and `no_side` (the round
  was read, but a team that played in it has no recorded side, so that team's players have no `rounds_played` row for
  it and their casts there have `side: null`; the entry has that `team_id`). `excluded_uses` lists casts whose team
  could not be verified, with the reason `ambiguous_team` (the player was seen on both teams anywhere in the game,
  including one observation that lists them on both, the same rule as Duels, so every one of their casts in that
  game is left out) or `unknown_team` (the player has no known team in that game), so a missing use is explained
  and never dropped. `excluded_use_rounds` lists the rounds those uses were in, each once, so a screen can say
  "3 uses left out (rounds 4, 7)" without counting. As in Duels, the team is decided per
  game: a player with one known team in the game played a round when they were observed in it or took an action in
  it (a cast, a kill, being killed, or a spike action such as a plant or defuse), even with no observation of them
  there. Such a round has no inventory recorded. When a round's observations do not name a player's agent or name, the one they were seen
  with in that game is used, if it is the only one.
- **Each use has a place.** `place` is the nearest named place on the map (the map's own named points, the ones
  the map labels show) to where the player stood, if one is within `place_rule.radius` (1500 game units, 15
  metres), with `place_status: "named"`. A use farther than that from every named point has `place: null` and
  `place_status: "elsewhere"`. A use with no position has `place: null` and `place_status: "no_position"`; a use
  with a position on a map with no named points has `place: null` and `place_status: "no_named_places"`. Every null
  has a reason in `missing`. The map has points, not area shapes, so a place
  is a nearest named point and never "inside" an area. `place_rule.summary` says this in words for the screen.
- **`overall` is the count a screen shows** for one ability: over the rounds the filters select. Without `side` it
  is over every round the player played on this agent, also a round with no recorded side; with `side` it is that
  side's rounds; with `part: "after_plant"` it is only the rounds with a plant (D-033). It has `rounds_played`,
  `rounds_used`, `use_count` and `parts` as a side row does, and these:
  - `rounds_unknown`: the rounds in `rounds_played` with no use whose inventory was not recorded (the player's
    `rounds_without_inventory`), so whether the ability was used there is not known. A screen says "not used" only
    for the other rounds with no use: "Not used in round 1; round 2 not known". Every count of use a screen shows
    (a tile, a sentence, a place) is over the known rounds, `rounds_played` less `rounds_unknown`, and says so:
    "1 of 2 known rounds (round 3 not known)". When no round is known it says "not known", never "0 of 1".
  - `usual_time` (DECISIONS D-034): when the ability is usually used, as seconds after the barriers dropped (the
    in-game timer). With fewer than four timed uses the range covers all of them (`covers: "all"`); with four or
    more it covers the middle half, the 25th to the 75th percentile by nearest rank (`covers: "middle_half"`). The bounds are widened
    to whole five-second steps, so the range always holds the uses it says. A negative bound is before the barriers
    dropped. It is `null` when no use has a time. It is computed from the unrounded times.
  - `uses_untimed`: the uses whose round did not record when the barriers dropped, so they have no time. It is sent
    also when `usual_time` is `null`, so a screen can say why there is no usual time.
  - `places`: the uses by place, with `use_count` and the `rounds_used` there (a round with uses at two places is in
    both), most rounds first, then elsewhere, then no position, then no named places. "Used here in 5 of 12 rounds" is
    `len(rounds_used)` of `len(overall.rounds_played)`, less `overall.rounds_unknown` when there are any.

Optional filters: `side` (`attacker` or `defender`), `part` (`before_plant` or `after_plant`), `team_id`,
`player_id` and `ability`. `filters` repeats what was asked. A filter narrows the uses. `side` also narrows
`rounds_played` to that side, and `part` narrows it to the rounds that have that part (D-033), so the side's count
and the part's count are over the same rounds: with `part=after_plant`, a side's `rounds_played` is its rounds with
a completed plant, and an empty list means there was no such round, not zero. `team_id`, `player_id` and `ability`
leave `rounds_played` alone. A filter that matches nothing returns empty lists, which means no evidence, not zero. `excluded_uses` follows `player_id` and `ability` only, because a use with
no known team cannot be placed under a team or a side. `no_side` entries of `excluded_rounds` follow `team_id`. An unknown `side` or `part` returns 422.

The multi-game route requires at least one `game_id`. Repeated game IDs are counted once, in first-requested order.
Players and abilities with the same IDs and the same agent are combined across games, with `rounds_played` and
`rounds_used` naming the game of each round. The same player on another agent is a separate entry. An unknown game returns 404. An unreadable feed or invalid player observation returns 503.

## Heatmap

`GET /games/{game_id}/stats/heatmap` and `GET /stats/heatmap?game_id=…&game_id=…` count where players were, drawn
over the same game coordinates and the same corrected round replay as the Replay map, so a heat cell is a place
Replay shows that player. Repeated games are counted once, in first-requested order, and counts for the same player
are added across games. The multi-game route needs at least one `game_id`. How the screen draws a thin picture, and
why it draws heat only on the map picture, is DECISIONS D-035.

The response names the `map` the games were played on. One grid is never built from two maps: when the selected games
are on different maps, or the map of one of them is not recorded, the request returns 422 with
`Selected games are on different maps`. A filter value that cannot be read (such as `round=0`) also returns 422, with
`detail` as a list of the values that could not be read. Both are declared as one `RefusedRequest`, whose `detail` is
a sentence or that list.

**The unit is a moment, never a second.** The feed records a player's position only when something happened (an
ability, damage, a spike action). So the service counts moments: one recorded position of one player. `rule.unit` is
`moments` and `rule.summary` says this in plain words for the screen. Five rules decide what is a moment:

- Moments count from 2 seconds before the barriers drop (`rule.lead_seconds`), as the prototype says. Positions
  recorded in the buy phase are not counted as moments of their own.
- Where each living player is when counting starts is their first moment of the round: the last position recorded at
  or before the start, which is where Replay shows them then. The feed reports every player at the barrier drop, but
  Replay keeps no sample for a reading that changes nothing, so a player who stood still since the buy phase has no
  new reading to count. A player dead at the start has no opening moment. A player with no reading by then starts at
  their first reading inside the window.
- Only a change of place is a new moment. A position that repeats the player's last moment is the same place carried
  forward, even when the player died and came back to life there in between. Repeats are judged only among the
  moments inside the counting window, starting from the opening moment. Two different positions in the same cell are
  two moments. The part of the round (before or after the plant) is applied after this, so the two parts add up to the
  whole. The opening moment is at the start of the window, so it is before the plant.
- A reading of a player who is dead is not a moment.
- A position the feed reports as unknown is not a moment on the map. It adds to `unplaced` and is never counted in a cell.

Kills and deaths are their own layers. A kill and a death are drawn where that player was last recorded at or before
the kill, which can be earlier than the kill. A position the feed records after the kill in the same instant (later in
the same feed batch) is not used. A kill counts only when the feed labels it a kill between opponents. A
death counts for every kill, teamkill and self-kill, so deaths can exceed kills (DECISIONS D-031).

### The grid

Cells are squares of `grid.cell_size` game units (400). Cell `(cell_x, cell_y)` covers game x from
`cell_x * cell_size` up to the next cell and the same for y. Cells are an exact floor division, so negative positions
work. The game's x runs down the map image and y across it. The web app draws a cell by passing its corners through
the same `gameToNormalized` conversion Replay uses. The screen draws on the whole map image, using the map metadata
for the map named in `map`. `grid.bounds` is not the map's edge. It gives the outer edges, in game units, of every cell
that holds any recorded position of the selected games, so it is only where data exists. It is computed from all the
readings of the selected games with no filter applied, so it does not change with `side`, `part`, `round`, `team_id`,
`player_id` or `show`, and one frame serves every layer, team and player. It is `null` with a reason only when the
selected games have no position that could be placed. A layer lists only the cells with a count, ordered by `cell_x`
then `cell_y`.

### Filters

All filters are optional query parameters and combine. Repeated `round`, `player_id` and `show` values are counted
once. `filters` in the response echoes what was applied.

| Parameter | Meaning |
|---|---|
| `side` | `attacker` or `defender`. A team's side is read for each round, so one team has both sides across a game. |
| `part` | `before_plant` or `after_plant`, split at the plant Replay shows (the first `player-completed-plantBomb`). A moment at the plant time is after it. A round with no plant is all before the plant (DECISIONS D-033). |
| `round` | Round numbers, applied to every game asked for. Must be at least 1. |
| `team_id` | Only this team. |
| `player_id` | Only these players. A team's layers add up only the players asked for. |
| `show` | `positions`, `kills`, `deaths`. All three when empty. A layer that was not asked for is `null` with a reason in `missing`. |

An unknown game, team, player or round returns 404. A round is unknown only when none of the selected games has it.
A `player_id` who is in none of the selected games returns `Player not found.` A `player_id` of the other team, with
`team_id` set, returns 404 `Player not found in this team.` Games on different maps, or on an unknown map, return 422.
An unreadable feed returns 503.

### The response

- `teams` has one entry per team, then `players`. A team lists its whole roster across the selected games, so the
  player picker stays the same whatever the filter (`player_id` narrows it). Each team and player has `counted_over` (`games` with their
  `round_numbers`, and `round_count`) and the layers `positions`, `kills` and `deaths`.
- A layer has `unit` (`moments`, `kills` or `deaths`), `total`, `unplaced` and `cells`, each cell being
  `{cell_x, cell_y, count}`. `total` is the sum of `cells` and does not include `unplaced`. Each layer also has its
  own `counted_over`: the rounds that layer was counted over.
- **Thin results:** `round_count` on `counted_over` is how many rounds the result is built from, for the whole result,
  each team, each player and each layer. Rounds that counted nothing, because the player was not in them, are not in
  it. A team's or player's `counted_over` is every round any of its layers was counted over. A layer's can be fewer:
  a round with no barrier time counts for `kills` and `deaths` but not `positions`, so read a layer's numbers against
  the layer's own `counted_over`.
- **Missing is not zero:** a layer for a team or player with no round that could count it has `total: null`,
  `unplaced: null` and a reason for each. A round with no barrier time counts for kills and deaths but not for
  positions, so when it is the only round, `positions` is null while `kills` and `deaths` have numbers. A layer with
  counted rounds and nothing recorded has `total: 0` and `unplaced: 0`, which are real zeros.
- `excluded_rounds` lists rounds left out and why, with `team_id` when only one team was left out:
  `no_timeline` (no player or event records), `no_player_records` (the round has events, such as a kill, but no player
  of the game's teams was recorded in it, so nothing can be placed on a team or the map. Its kills and deaths are
  counted in `unassigned`), `no_barrier_time_positions_only` (the barrier drop was not recorded, so
  there is no counting window for positions. The round is left out of the positions layer only, and its kills and
  deaths still count, as they do not need the window), `no_barrier_time` (the same, when only `positions` was asked
  for, so the round counts for nothing), `no_plant` (only for `part=after_plant`) and `side_not_recorded` (only for
  `side`).
- `unassigned` counts kills and deaths left out because the player had no recorded team in that round, including every
  kill and death of a `no_player_records` round. It is counted
  only for the `kills` and `deaths` layers that are shown (`0` when neither is), and it is not split by team or side:
  a player with no team has neither, so `team_id` and `side` do not narrow it. `player_id` does.
- `unassigned_by_kind` splits `unassigned` by layer: one entry for each of `kills` and `deaths` that has any, with its
  `count` and the `rounds` (`games` with their `round_numbers`, and `round_count`) they happened in. It is narrowed the
  same way as `unassigned`. A screen uses it to say that a layer with nothing placed may still have some, never that
  it has none.
- `counted_over` at the top lists every requested game with the rounds that counted, so a game that contributed
  nothing is visible.

An invented example from the practice game (`side=attacker&player_id=kite`, shortened):

```json
{
  "game_ids": ["practice.1.ascent"],
  "map": "Ascent",
  "rule": {"unit": "moments", "cell_size": 400, "lead_seconds": 2, "summary": "A moment is one recorded position…"},
  "filters": {"side": "attacker", "part": null, "rounds": null, "team_id": null, "player_ids": ["kite"],
              "show": ["positions", "kills", "deaths"]},
  "grid": {"cell_size": 400, "bounds": {"min_x": 0, "max_x": 400, "min_y": 0, "max_y": 400}, "missing": {}},
  "counted_over": {"games": [{"game_id": "practice.1.ascent", "round_numbers": [1]}], "round_count": 1},
  "excluded_rounds": [],
  "unassigned": 0,
  "unassigned_by_kind": [],
  "teams": [
    {
      "team_id": "blue",
      "counted_over": {"games": [{"game_id": "practice.1.ascent", "round_numbers": [1]}], "round_count": 1},
      "positions": {"unit": "moments", "total": 2, "unplaced": 0, "cells": [{"cell_x": 0, "cell_y": 0, "count": 2}],
                    "counted_over": {"games": [{"game_id": "practice.1.ascent", "round_numbers": [1]}], "round_count": 1},
                    "missing": {}},
      "kills": {"unit": "kills", "total": 0, "unplaced": 0, "cells": [], "counted_over": {"…": "…"}, "missing": {}},
      "deaths": {"unit": "deaths", "total": 0, "unplaced": 0, "cells": [], "counted_over": {"…": "…"}, "missing": {}},
      "players": ["… one entry per player, with the same fields and name and agent …"],
      "missing": {}
    },
    {"team_id": "red", "players": [], "…": "…"}
  ]
}
```

## Coach work

The service saves the coach's work under `data/coach-work/` at the repository root. Set `SCOUTER_STORE_DIR` to
use another local folder. Use the same folder after a restart. Match routes and coach work use separate files.

| Request | Body or result |
|---|---|
| `GET` or `PUT /work/my-team` | `MyTeam` with the selected team's `team_id` |
| `GET` or `PUT /work/games/{game_id}/drawings` | `WorkDocument` for the map drawings and markers |
| `GET` or `PUT /work/games/{game_id}/questions` | `WorkDocument` for questions asked to little homie |
| `GET` or `PUT /work/games/{game_id}/evaluation` | `EvaluationDocument` for the write-up and its status |
| `GET /work/evaluation-statuses` | Object keyed by each readable card ID in `GET /games`, with its current evaluation status |
| `DELETE /work/games/{game_id}` | Remove this game's drawings, questions and evaluation after the coach confirms |

Each feature saves its own complete document as the coach edits. A `PUT` creates or replaces that document and
returns 204 once the service has written a temporary file and renamed it into place. Other features can save
independently. Send successive edits to the same document in order and wait for each response before sending the
next one. Unconditional saves use the last replacement. The service does not use timestamps to resolve competing edits.

A successful drawings `GET` includes an `ETag` based on the saved file bytes. For a drawings `PUT`, send that tag
as `If-Match` to replace the version you read, or send `If-None-Match: *` to create the first saved version.
The service checks the condition before replacing the file. If the condition fails, it returns 412 with a
`detail` message and leaves the file untouched. Read the current drawings before merging and retrying.
Drawings saves without either header are still accepted.

A document carries a positive integer `schema_version` chosen by the feature, an `updated_at` timestamp with a
UTC offset supplied by the client, and an opaque JSON `content` value. An evaluation also requires `status`
with one of the exact values `Not started`, `In progress` or `Done`. An invented evaluation request body follows.

```json
{
  "schema_version": 1,
  "updated_at": "2026-01-01T12:00:00Z",
  "content": [{"heading": "Practice review"}],
  "status": "In progress"
}
```

A first-time load of any unsaved document or team returns 404 with the `detail` `No saved work here yet.`. The web
app tells that answer from other 404s by its `detail`. A game with no evaluation has status `Not started`.
An invalid save returns 422. A damaged document or filesystem error returns 503. If an evaluation cannot be read,
the status request also returns 503 and the match list remains available. The web app should surface the error and
retry before starting an edit from an empty document.

Removing game work returns 204, including when the game has no saved work. The team selection is global.

## Bring a game into the Library

| Request | Response | What the coach can do |
|---|---|---|
| `POST /library/check` | `GameCheck` | Check a selection before adding it |
| `POST /library/imports` | HTTP 202 with an `ImportJob` | Start adding one game |
| `GET /library/imports/{job_id}` | `ImportJob` | Poll for progress or a failure message |
| `DELETE /library/games/{game_id}` | HTTP 204 | Remove the added copy from the Library |

Both POST calls accept a JSON object with a local `path` and an optional `game_id`. Pass the path to a folder
containing `meta/games.csv` and `val/series.csv`, or to a game feed referenced by those indexes in the same folder
tree. A standalone feed needs its indexes. Use an absolute path from the coach's machine.
The service labels a game as `invented` if it comes from the bundled sample, shares a game ID with the bundled
sample, or has `source` set to `invented` in `meta/games.csv`. Sample copies keep their label in the original
collection and the Library, even if their index predates the `source` column. Both calls refuse selections that
identify invented games or point to the bundled sample. The check returns no card, and an import job fails.

If an add request includes a `game_id` and an add for that game is still checking or copying, the service returns
HTTP 202 with the same job. Once that job finishes, a new request starts a new job. A request without a
`game_id` always starts a new job.

The check returns `readable`, `already_in_library`, the identified `game_id` if available, and a plain `message`.
When it identifies a single game, `game` contains its game card, even if it is already in the Library or its files
fail validation. When saved game details are readable, the card uses those details. The field is null when a
single game card could not be identified. A path with no games index, or with no game matching the selection,
returns the message "No games found here. Check the path and try again."
The service skips unreadable index rows when finding choices. A malformed row for another game does not block
checking or importing the selected game. When the selection covers several games, each item in `choices` contains
a game card and its `already_in_library` flag. The top-level result and each choice include
`library_copy_problem`, the reason an existing Library copy cannot be opened. This field is `null` when the
copy opens or the game is absent. If the copy opens with some records missing, `library_records_missing` contains
the same reason as `missing.rounds` in game detail for added copies. For an original game whose details open but
a timeline fails, Find games keeps the review link and puts the warning in `library_records_missing`. It names
the ability file only if the rounds replay without it. Review still uses the original files and reports a
failure when opening a broken round. As on `main`, an original game opens without a listed ability file that
can't be found or looked up. When an original game can't be opened, `library_copy_problem` names the ability
file the same way: only if the rounds and their timelines read without it. After a failed read from disk, it names the file
that failed, as for a picked game. Repeat the check with the chosen card's ID.
A check or failed job with `can_retry: false` needs a different selection or corrected game files before trying again.
That includes a picked game whose index row can't give a usable ID, a readable final score or its details, and
an index whose columns can't be read. When the game files can't be read, `can_retry` stays true only after an
error reading the disk.
A saved copy whose listed ability file is missing or can't be read still opens; its reason says which, for example
"The game's ability records could not be read.", or "This game is marked as unfinished." for a copy marked unfinished.
The service builds every saved round's timeline before Find games can link to Review, including in unfinished copies.
It also reads each round's start and the moment its barriers dropped as times, as the Heatmap and Utility do, so a
round whose times those tabs can't read counts as unreadable round records, for an original game too. A round's
times must all give a time zone or all leave it out, since the review compares them with one another, for example
its end with its start for the round's length. Its start, barrier drop and end must come in that order.
If the rounds and their timelines work without the listed ability file, Review opens those rounds without it. If the
round records still can't be read or replayed, Find games reports the problem and hides the review link. After a
failed read from disk, the service puts it on the file the error names. If the error names no file, it tries the
ability file on its own before deciding whether to try the rounds without it.
A complete game has a finished index entry, the listed feed and any listed ability file, and readable rounds
numbered from one with no gaps or repeats. A rolled-back round may reuse its round number. A map restart
discards the earlier attempt's rounds and results, so the new attempt can reuse its round numbers. Round
boundaries need a readable number, and a reversal needs a matching round from that attempt. Each round ID
names one round in an attempt, whichever event gives it, even after that round's start is undone.
An end must agree with the open round's number and its ID when both give one, and can't name a round of an
abandoned attempt without matching one in the latest attempt. An end with no start is accepted if a separate result
records that round in the latest attempt; after a restart, that result must come from the game end's full report.
The service ignores the unmatched end and its report, but the report must still pass the checks below. It ignores
an undo of a round's start or end after a later round has started in the same way, as Replay does.
Each available team score must match that team's round wins. Blank scores remain `null` with an explanation in the
team's `missing` map. The round checks apply even when both scores are blank. Adding a game requires readable
round results in every full report, even one whose results Replay doesn't use. Results that aren't a list, a
result or team entry that isn't an object, a result's team list that isn't a list, or a team entry without a
nonblank text ID fails the check; Replay skips them. Replay reads a
side or win type that isn't text, and credits or a loadout value that aren't a whole number, as not recorded, and
only a won flag of true names the winner. On an
event that opens or reopens a round, an actor or target that is given must be an object with a text ID if it has
one, even if another round is still open. Every report and change sent with the game's events must be an object,
with its list of maps a list of objects that each have a nonblank text map ID; Replay skips one that isn't. In
what they give for the game being added, the check also rejects null team or player observations and team
observations with missing, null or blank IDs, including outside a round and in a late report from an abandoned
attempt, which the service otherwise ignores. What they give for another map needs only that map's ID, so a fault
there doesn't stop this game from being added.

Poll the returned `job_id` while its `status` is `checking` or `copying`. The web app accepts a progress reply only
when it names the same job and, if it gives a game ID, the chosen game. Rechecks and saved-game details must also
be about the chosen game when they name one. The page rejects replies about another game or replies with missing
or invalid fields it needs to display a card or decide what to do next. A check reply without choices that names
a game, or says it is ready to add or already in the Library, must include that game's card. It shows the unreadable-reply message.
Every page that opens a game checks the full game details against the API schema. That includes all game fields,
the text values in each missing-data map, and every round summary and its team and score entries when rounds are
available. Recorded dates in game details must be readable as dates by Review. Invalid details count as an
unreadable reply, so Add a game only links to details Review can show.
On `done`, find the saved copy by the chosen game ID. Adding a game whose ID is already in the Library also
returns `done`, even if the selected path is gone. On `failed`, show the `message`.
The service keeps active jobs and the 128 most recently finished jobs until it restarts. Unknown or expired jobs
return 404. Recheck the selected path and game ID to see whether the copy was saved. If the recheck can't add the
game, whether or not it found it, show its message and use `can_retry` to decide whether to offer Try again.

The service copies the selected game's index rows and referenced files into a temporary folder, checks the stored
replay, records its ID separately from the indexes, then renames the folder into place. Each added copy persists across restarts in the coach's application
data folder. If `SCOUTER_LIBRARY_DIR` points inside the repository, listing games returns 503 and an import job
returns `failed`. The card's `added` flag is true only for a removable copy. Original games take precedence when the same ID appears in both collections.
Removing an original returns 409 with a plain `detail`. An unknown game returns 404. Successful removal affects
only the Library copy. The web app handles confirmation and the separate saved-work call.
