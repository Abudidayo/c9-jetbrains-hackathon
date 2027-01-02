# Local match API

The service listens on `127.0.0.1:8000`. Match routes are read-only. The Pydantic models define the API types. The web app generates
TypeScript from [the exported OpenAPI schema](../service/openapi.json). Run `uv run --directory service python export_openapi.py`
from the repo root when the models change. The schema export reads no match data.

## Sign in

Every route outside the public sign-in, create-account, forgot-password and session-check routes requires a valid
local session. Without it the service returns HTTP 401 with `{"detail":"Sign in to use Team Scouter."}`, including
for game, Library, saved-work and OpenAPI requests. The Vite proxy adds the `/api` prefix on the browser side.
The hosted sample site (`SCOUTER_HOSTED=1`) opens without signing in (DECISIONS D-030). Only
[asking little homie](#on-the-hosted-sample-site) and [working on a game together](#working-on-a-game-together) there
need a session. With the Auth0 settings it has every `/auth` route, account creation and password reset included
(D-068), and without them none. Account creation there is limited to 10 tries in 10 minutes and 30 a day for each
computer, under 50 in 10 minutes and 300 a day for the whole site; password resets to 10 in 10 minutes and 30 a day for
each computer, under 50 and 500 for the site (429). On Render a computer is told by Cloudflare's `CF-Connecting-IP`,
which a caller can't set; elsewhere by the connection's own address. No account is made there for an email in
`SCOUTER_ASK_EMAILS` (403), as sign-up doesn't confirm an email. `POST /invites/open` needs no session anywhere.

Emails must be ASCII: one with other letters is refused as not valid (422), and emails are compared in ASCII lower
case, so no look-alike letter passes as another.

| Request | Body | Success |
|---|---|---|
| `POST /auth/sign-in` | `email`, `password` | 200 with `name`, `email` and `guest`. Sets the session cookie. |
| `POST /auth/create-account` | `email`, `password` (at least 8 characters), `team` or `name` (1-80 characters, one of them) | 200 with the signed-in coach and session cookie. |
| `POST /auth/forgot-password` | `email` | 200 with a `message` that says to check for a reset link if an account exists. |
| `GET /auth/session` | None | 200 with `name`, `email` and `guest`, or 401 when signed out. |
| `POST /auth/sign-out` | None | 204. Deletes the local session and clears its cookie. |

A coach gives their team, and someone who came by an invite gives their name, which the others in the game see.
`guest` is true for someone invited to a game on the coach's own computer, who reaches only the games shared with them;
the web app then shows no My team and no adding games. It is always false on the hosted site.

Sign-in errors carry a plain `detail` string. Wrong credentials return 401, too many attempts return 429,
invalid fields return 422, and unavailable sign-in or missing settings return 503. The browser's
`scouter_session` cookie is HttpOnly, SameSite=Strict, valid on `/` for 30 days over local HTTP.
Only its SHA-256 hash is stored locally. Auth0 tokens are discarded after the service retrieves the coach's profile.
On the hosted site with `SCOUTER_SECRET` the cookie is a signed session instead, so it outlives a restart; signing out
ends it at once in the running service. Without the secret, hosted sessions are kept in memory and end with the service.

## Match routes

| Request | Response | Scope |
|---|---|---|
| `GET /games` | `GameList` with `games` and `unreadable` | Game cards and index entries that could not be read across both collections |
| `GET /games/{game_id}` | `GameDetail` with `game` and `rounds` | One game, with rounds ordered by round number |
| `GET /games/{game_id}/rounds/{round_number}` | `Timeline` with `game_id`, `round_number`, `players`, `events`, `alive`, `star_uses` and `abilities` | One round of that game |
| `GET /games/{game_id}/stats/duels` | `DuelStats` | All opposing roster pairs in one game |
| `GET /stats/duels?game_id=…&game_id=…` | `DuelStats` | Opposing roster pairs across the selected games |
| `GET /games/{game_id}/stats/economy` | `Economy` with `game_id`, `counted_over`, `rule` and `buys` | What each team took into each round of that game, and the kind of round |
| `GET /games/{game_id}/stats/utility` | `UtilityStats` | Each use of each ability in one game, and counts by side and part of the round |
| `GET /stats/utility?game_id=…&game_id=…` | `UtilityStats` | The same, across the selected games |
| `GET /games/{game_id}/stats/heatmap` | `HeatStats` | Where players were in that game, counted over a grid of the map |
| `GET /stats/heatmap?game_id=…&game_id=…` | `HeatStats` | The same across the selected games |
| `POST /games/{game_id}/ask` | `Answer` | Little homie's checked answer about the open game (on the hosted site, for judges only) |
| `POST /games/{game_id}/snapshot-note` | `SnapshotNote` | Little homie's checked note on a snapshot of the open game (local service only) |
| `GET /openapi.json` | OpenAPI document | Types and routes only |

Use the opaque game ID returned by the list. Round numbers start at one. Dates and event timestamps are ISO 8601
with a UTC offset. The service and the web app both read a game time recorded without one as UTC.
Every nullable match observation has a reason in the same object's `missing` map, keyed by field name.
For example, an unknown team balance gives `credits: null` and a `missing.credits` explanation. Zero is a recorded
value. Counts belong to the enclosing game, round, team or player as described below.

## Game cards and round results

`GET /games` returns an object. Read the cards from `games`. Each entry in `unreadable` has a plain-language
`reason`, an `added` flag and the game `id` when known. An unusable ID is `null` with an explanation in `missing.id`.
A malformed row can appear alongside readable cards. If all eligible rows are unreadable, the request still
returns 200 with an empty `games` array and the reasons. A failure to read an original collection index file returns 503.
`GET /games` and `GET /games/{game_id}` return 503 with a reason when the added-games folder cannot be listed.
Listing games refreshes the added copies. An unreadable added copy with a known ID can be removed by that ID.

- A `Game` has `id`, `added`, `source` (`invented` or `local`), `map`, `started_at`, `event`, `stage`, `teams` and
  `score_scope`. Each team has a stable `id`, a `name`, and its `rounds_won`. The score covers all rounds in
  this game. An unfinished game has an unknown final score. A score below zero can't be read, so its game is
  listed under `unreadable`.
- A `Round` has `number`, `started_at`, `ended_at`, `winner_team_id`, `end_reason`, `teams` and `score_after`. The
  winner and win type come from the round result. Each team's `team_id` links to the card and its `side` applies to
  this round. `credits` and `loadout_value` are the team's recorded totals at the end of this round's buy phase.
- A round's `clock` says what the in-game clock showed through the round, so a moment can be told by its time left.
  `round_seconds` (100) and `spike_seconds` (45) are rules of the game, kept in `service/scouter/round_clock.py`.
  `stretches` are in order, each with `starts` in seconds from the round's start (the Replay's round clock); a moment
  is in the last one that starts at or before it. `shows` is `buy_phase` (counting down to the barrier drop), `round`
  (from the barrier drop), `spike` (from the plant), or what came after: `spike_defused`, `spike_detonated` or
  `round_over`. `zero_at` is when that stretch's clock reaches 0:00, null after the spike or round ended and when
  `unknown` says in words why the time left can't be told: the barrier drop or the plant time was not recorded, or
  the round's times were borrowed or moved (`times_unusable`). `clock` is null with a reason in `missing` when the
  round's start was not recorded. `barriers_drop` is when the barriers dropped (the feed's `round-ended-freezetime`,
  the end of the buy phase), in seconds from the round's start, and the Replay names it on the round's bar. It is null
  when the drop was not recorded or the round's times were borrowed or moved, and the bar then has no mark for it.
- `score_after` lists each team's `team_id` and the `rounds_won` from round 1 up to and including this round, in the
  order of the game's teams. It is `null` with a reason in `missing` when it cannot be counted: a round between 1 and
  this one is not in the list, or this round or an earlier one has no winner from this game. Once a round's score is
  `null`, every later round's score is `null` too.
- A missing round list is null. A known round with no recoverable timeline still has a round summary.
  If an added copy no longer passes the add checks, game detail returns the rounds it can read with the
  reason in `missing.rounds`, including when the list still has rounds.

## Economy

`GET /games/{game_id}/stats/economy` returns one entry in `buys` for each team in each round, in round order. An
entry has `round_number`, `team_id`, `side`, `credits`, `loadout_value`, `players` and `kind`. `credits` and `loadout_value` are
the team's totals at the end of that round's buy phase, which is what `counted_over` says. They are team totals, not
per-player buys. A total that was not recorded is `null` with a reason in the entry's `missing` map. It is never zero.

- `players` lists each player's loadout from the same full report at barrier drop. It includes `player_id`, `name`,
  `agent`, `guns` (recognised main gun and sidearm), `armor` (points), `abilities` (ID and charges), `loadout_value`
  and `credits` remaining. This includes saved and gifted items. It does not say who paid for them.
  Ambiguous player IDs are omitted. Missing loadouts and missing fields are null with a reason in `missing`. An empty
  `abilities` list was recorded empty, and the app shows it as none. A complete `guns` list contains at least one
  recognised gun. If no gun is listed or a held item cannot be identified, `guns` is null and `missing.guns` explains
  why. Weapon counts still include recognised guns and flag incomplete coverage. Item IDs are never gun names.
  Zero armor points means none. Missing armor points mean unknown.
- Each player also has `ultimate_points` (held at barrier drop) and `ultimate_ready` (the feed's own flag on the
  agent's ultimate). The feed has no field for the points an ultimate needs, so `ultimate_points_needed` is read from
  the same game: the points the player held whenever their ultimate was ready at barrier drop, on the same agent. When
  the ultimate was never ready at barrier drop in the game, when those readings disagree, or when the player held as
  many points while it was not ready, the points come from the ability rules for the game's patch (DECISIONS D-057,
  D-061). Without a rule either, it is null with a reason. Unknown points are null, never 0.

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

`POST /library/games` takes a JSON `LibraryQuery` with a required `source` (`local` or `invented`). Optional `search`
matches every whitespace-separated word, ignoring case and accents, across both team names, the map, event and stage.
A stage is found as recorded and as the game card shows it, such as `Playoffs` for `Play-Offs`. `team_id` matches
either side. `team_name` matches a team recorded by that name without an ID; such a team is a choice of its own in
`teams`, with an empty `id`, apart from any team with an ID and the same name. `map_name` and `evaluation` match the
recorded map and evaluation status. Blank team IDs and names, and the letter case of map names and the spaces around
them, are read as in My team (below). Omit a filter or send null to include all values. `order` is `newest` by
default or `oldest`. Games without a recorded date appear last in either order. `offset` (zero-based) and `limit`
(1-100) return one page of the matching games after sorting and filtering, as on the My team games route (below). An
offset past the last match returns no games. Omitting them lists every match. The Library page asks for 24 games at a
time and the next page as the coach scrolls, sending the same query, and on the hosted site the same `statuses`, with
each page.

The read-only response contains `games` (each with `game` and its evaluation `status`), `matching_games`, and
`total_games`. The counts, `teams`, `maps` and `unreadable` always cover the whole source, never only the page. `teams` and `maps` are the choices from all readable games in the selected source, A-Z. Each team
has a count of the distinct games it played in that source. `unreadable` and `unreadable_games` report unreadable
index entries across the catalog, as in `GET /games`.

The local service reads status from saved coach work and ignores any supplied `statuses`. On the hosted sample site
the browser sends an optional `statuses` object keyed by game ID from its tab. The hosted service uses it for that
request only. A game without a saved status is `Not started`. It also sends an optional `shared` list, one `{room,
game_id, status}` for each game someone shared with the coach, with the status of that shared copy (null when it
couldn't be read). Each is one more card of that game, with its `room`, searched, filtered, sorted, paged and counted
in `total_games`, `matching_games` and `teams` like the coach's own. An unreadable local evaluation has a null status with
a reason in `missing.status` and is excluded when a specific evaluation status is selected.

| Request | Response |
|---|---|
| `GET /teams?source=local` | `TeamDirectory` with the distinct team IDs and recorded names from readable Library cards |
| `GET /teams/overview?team_id={team_id}&source=local` | `TeamOverview` with the team, its record, recent form, players, filter options and unfiltered game cards |
| `GET /teams/games?team_id={team_id}&source=local` | `TeamGames` with matching cards, outcomes and both the matching and total game counts |
| `GET /teams/lineups?team_id={team_id}&source=local&map_name={map}` | Agent names by game ID for that exact map, only when five distinct agents are known for five players. For someone invited, only the games shared with them |

The overview accepts `limit` (0-100) for cards and `include_players=false` to skip replay reads. In that case ignore
the player fields. My Team requests the first 12 cards this way and fetches the roster separately with `limit=0`.
One roster answer reads players for a few seconds at most, newest games first, and `games_checked` says how many of
the team's newest games it covers. While that is fewer than the team's games, ask again: the games already read are
kept, so each answer reads on. The games route accepts `offset` (zero-based) and `limit` (1-100) after sorting and filtering.
Counts cover all matching games. Omitting these options preserves the complete listing.

Use the same `source` as the Library display (`local` or `invented`). Each request reads the added games again, as
`GET /games` does. An old saved team ID can still be requested when it has no games. The overview then returns an
unnamed team and an empty list. A blank team ID on a game card counts as absent: it has no team picker entry, and a
request for a blank team ID matches no games. A team ID can hold any text, such as a slash or `..`, so these routes
take it as the `team_id` query parameter. In the path, an encoded slash would be read as a slash and a dot segment
would be dropped. Hosted mode serves these same read-only routes over the bundled, invented game. The browser's
hosted team choice lives in tab memory.

- The record counts wins and losses over games with two different final scores. Equal or missing scores leave the
  result unknown and the game out of the record. `scored_games` counts the decided games. With no decided games,
  both counts are null.
  Recent form includes up to ten dated games, oldest
  shown first, including games with unknown results. Undated games are excluded from form. `shown_games`,
  `dated_games`, `undated_games` and `total_games` say what the form covers out of all of the team's games.
- Players, their names and their agents come from the rounds as Replay reads them. A blank name or agent counts as
  absent. As in Duels and Utility, a player reported on two teams in a game's rounds counts for neither in that game.
  Agent counts are distinct games in which an agent was seen for that player. An agent recorded by Riot's agent ID and
  the same agent recorded by name count as one agent, under its name. An agent that isn't on the service's list counts
  as one agent in any letter case. The main agent has the largest such count, with ties broken alphabetically.
  `games_with_agent` and `observed_games` give the scope for each player. A game can count for more than one agent if
  the feed records more than one.
- K/D divides the sum of a player's kills by the sum of their deaths. Both are the totals the feed itself gives the
  player, one pair per game, in the last full report that lists them at or after the game's end. That can be a report
  from a later map of the series. The totals are never counted from kill events, so a kill missing from the feed
  doesn't change them. When a start, or the undo of a start or an end, follows the game's end, the game went on, so K/D
  waits for its next end. An event of this game that Replay ignores, such as an undo of an earlier round, changes
  nothing here either, and the report it carries doesn't count. The report must list the player once, on the team they
  played for, with both totals as whole numbers of 0 or more. What it says about other players, or a part of it that
  can't be read, doesn't matter. A game without such totals is left out of that player's K/D, never counted as zero.
  `kills` and `deaths` are the sums and `games` counts the games used. A player with no such game has a null K/D
  object. If the counted games have zero deaths, the ratio is null and the kills still count.
- Players and K/D come from the match feed alone, so a missing or unreadable ability file leaves them in. A game
  whose feed or rounds can't be read still supplies its index result and card, without its players, so
  `games_with_players` can be lower than the team's Library game count. The service keeps what it read of each game's
  players, including that its feed couldn't be read, until the game's summary or feed changes or the game leaves the
  Library. It retries I/O failures on the next visit.
- A final score counts when the other team's ID is missing or blank. That opponent is grouped by its recorded name in
  recent form and the opponent counts, with an empty `id`. An opponent with neither an ID nor a name has no opponent
  entry. A name alone cannot link those games to an opponent with a recorded ID. An opponent with an ID goes by its
  latest recorded name in recent form and the opponent counts, as in the team picker, even in a game that recorded
  another name for it or none.
- Filter with `opponent` (team ID) or `opponent_name` (the recorded name of an opponent without an ID), `map_name`,
  and `result` (`all`, `win`, or `loss`). `order` is `newest` by default or `oldest`. Games without a date
  appear after the dated games in both orders. Each entry wraps the same `Game` used in the Library with the
  selected team's outcome. My team matches map names in any letter case and without the spaces around them, as the
  map pictures do, and treats a blank name as absent. `maps` lists each map once, spelled as in its newest game.
  Opponent counts cover all of that team's cards before filtering.

## One round over time

- `roster` lists every player identified in the game, including players without a sample in this round. Each entry
  has `player_id`, the last known `name` and `team_id`, with a missing value reported as null. Replay uses this list
  to fill gaps in players' names, kill labels and team colours. When a kill names its killer or a spike action its
  player before their first sample, Replay shows them from that event onward if their team is known. Their status,
  position and equipment are unavailable until their own samples begin.
- `alive` lists each change in how many of a team's players were alive, in time order, as `scouter/alive.py` counts
  them from this round's `players`, `events` and `roster`. Each entry has `at`, `team_id`, `players` and `alive`, and
  holds until that team's next entry; before a team's first entry the Replay shows none of its players. `players` is
  how many of the team's players the Replay shows from `at` (`counted_over`): those with a sample at or before it, in
  that sample's team, and those shown early from a kill or spike action as above. A player's state is their last
  sample at or before `at`, so at a time with several samples the last decides. `alive` is null, with the reason in
  `missing`, while any of those players has no recorded status, including a player shown early. It is never counted
  as zero then. The Replay roster shows it as "3 alive" in the team's heading.
- `star_uses` lists each change in what a player did with Astra's stars this round, in time order, as
  `scouter/stars.py` counts them from this round's `players` and `events` (DECISIONS D-056). A player has an entry
  once a sample lists the `stars` ability or a recorded use is of it. Each entry has `at`, `player_id` and four counts
  of the recorded uses from the round's start to `at` (`counted_over`): `placed` (uses of `stars`), `gravity_well`,
  `nova_pulse` and `nebula_or_dissipate` (the match data gives Nebula and Dissipate one ID). It holds until that
  player's next entry. A count is null, with the reason in `missing`, from the moment that ability's charges drop by
  more than the uses recorded since the sample before, and all four are null when the round's `events` are. It is never
  counted as zero then. An untimed use leaves its count unknown from the preceding timestamp until the next
  distinct timestamp in the timeline. If there is no later timestamp, it stays unknown for the rest of the round.
  The match data has no event for a star coming back, so that isn't counted, and never says
  where a star sits. The stars she has left are the `stars` ability's `charges` in `players`. The Replay roster shows
  both on her stars item: the count left on the icon and "3 placed" beside it, with the rest in its tooltip.
- `players` contains timestamped player state changes in chronological order. Each includes `at`, `player_id`,
  `team_id`, `name`, `agent`, `position`, `alive`, `weapon`, `abilities` and `health`. Positions are world-space x/y
  in centimetres.
  A sample carries the last recorded state for that player in the round. For events reported together at their own
  time, `previous_event_at` is the last earlier event time in the round, even if that event changed nothing. It is
  null when there was no earlier event. If Replay moves an event earlier or later, or gives it a borrowed time, its
  samples and all subsequent samples at that instant have `previous_event_at` equal to `at`, so that place's time is
  not exact. How the map moves players between samples is the coach's choice of movement style
  (`web/src/map/movement.ts`). Smooth moves a player in a straight line from one recorded place to the next over the
  whole time between them, and marks the way unknown when no run gets there in time, when the next place's time is not
  exact, or when it is known only from their death. A stretch with a known way is never faster than a run. A stretch
  with an unknown way is crossed at an even pace over the whole time, which can be faster than a run, and the player's
  icon is drawn with a dashed outline while on it. It moves a player only while every sample
  from one place to the next shows them alive with a position, and the next one says whether they are alive. Recorded
  spots and Routes show each player only on the last place recorded for them.
  `players` holds only changes, so a player who stays in one place has no new sample there. `still` has an entry, with
  `at` and `player_id`, for each time an event found a living player in the place they were already in. Smooth moves
  them on from the last such time, so an ability or a kill from that place shows them there, and Recorded spots counts
  the time since. A report can carry a player's earlier place on, so only three kinds count: the event is about that
  player (its actor or target), its list of changes names their place, or it is the barrier drop, when the feed reports
  where everyone is. An event whose time Replay had to give doesn't count. `there` is true. It is null with a reason
  when one of these events didn't record where the player was: they may have stayed longer than Smooth shows.
  The observations are discrete. Each ability entry gives an `id` and the player's remaining `charges` at that time.
  A kill leaves its victim dead and a respawn brings its player back, even when no report gives that player's status.
  When the player's own report with that event gives another status, the report decides. A player whom only kills,
  respawns, casts or an event's own list with their gun name gets samples too, with the team from `roster`, or none
  when that team is unknown. Only this route adds them. The stats read players whose team the round's own records give.
  `weapon` is the gun the player carries: their main gun, or their sidearm when they have no main gun. It is a name
  from Riot's list of guns. Only a list of everything the player carries gives it. A full report of the player can
  hold that list, and so can an event's own record of its actor or target. When an event gives more than one list for
  the same player, the full report's decides, then the target's, then the actor's. If that report lists the player
  twice, their last list in it counts. Items that aren't a list count as no list, and an item with a `quantity` of 0
  isn't carried. When an item or its quantity is unreadable, a known main gun still counts. A sidearm alone
  cannot rule out a main gun in that incomplete list, so the weapon is unknown. A partial report names only
  the items that changed, so the gun stays as it was. `weapon` is null,
  with the reason in `missing`, before the first such list, when the list names no gun, when a full report covers the
  player but neither it nor the event's own record holds such a list, and after the player buys, picks up or drops
  something without a new one. Undoing one of those follows the same rule, so without a new list the gun is unknown.
  Picking up or dropping the spike changes no gun, and the event's own record then lists only the spike, so `weapon`
  stays as it was.
  From a player's death until they are alive again, `weapon` is the gun they had when they died. A dead player can't
  pick anything up, so a list from their death or later can still name it: `weapon` becomes the main gun in that list.
  A list with only a sidearm counts only when the gun known before it was a sidearm too, because the player can have
  dropped their main gun when they died. Otherwise `weapon` stays as it was, known or not. Once they are alive again,
  it follows the rules above, also for what was reported in between.
  `health` is the player's `currentHealth` as the report after an event gives it. A list of changes gives how much it
  changed, which adds to a known health only. The feed reports health only when it changes, so between two reports it
  stays at the last reported value and is never estimated. It is null with the reason in `missing` before the first
  report, when a full report of the player leaves it out, and when it can't be read; it is never 0 then. The Replay
  roster shows it beside a living player's agent as "72 HP".
  An explicit empty inventory in post-event state or a player delta clears the recorded abilities. After one in the
  delta, only the counts the post-event state gives are left, not the one a cast's target gives. Undoing that cast
  doesn't bring its ability back.
  A partial update can report player changes in either the post-event state or the delta. An absolute charge count
  takes precedence. A charge increment without a known starting count leaves the count unknown.
  A full report covers only the players it lists and is read without their changes. A player it leaves out is read by
  their changes, as in a partial update.
  The target of a cast or its undo can also supply the count left after that action, when the player's own report
  gives no count. A charge increment from a known count takes precedence over it. From an unknown count, the target's
  count is used, and any other change the report lists is added to it. For a player in a full report, it is used only
  when the report lists no change of that ability or when the changes listed add up to the action's own.
  What the action changed itself is the change given with it, on the target or in the cast supplement. Without one, a
  cast's is the difference between the known count before it and the count its target gives, and an undo's is the cost
  of its cast. If that isn't known either, the player's report decides: when it lists just one change of that ability,
  down for a cast or up for an undo, that change is the action's own. When it lists none, or one that can't be read,
  but gives a count below the known one before the cast, the difference is the cast's own. Otherwise it is unknown, and
  so is a count that depends on it.
  A charge count that isn't a whole number of 0 or more, or a charge change that isn't a whole number, can't be
  read. That count is unknown, wherever it arrives: a player report, a cast or undo target, or the cast supplement.
  A count worked out from changes that would fall below 0 is unknown too, until a new count is reported. That
  includes a cast's own count worked out without the cast once the cast is undone. A count the feed reports sets
  the balance again, even when Replay can't work out the one before it, and even when it matched the balance when
  it was reported.
- `events` contains recorded casts, kills and spike actions, ordered by `at`. A `cast` has `player_id`, `ability_id`,
  `charges_left`, `cast_position` and `position_source`. The point is where the caster stood. A matching ability
  supplement supplies the interpolated position when available, otherwise the service uses the feed's caster position,
  or returns null when the feed has none or it can't be read. A cast whose own event ID isn't text matches no
  supplement. Only casts linked to round events are included. There is no landing field.
  `screen_deploy` marks a Toxic Screen deployment inferred by the service, with the same rule as Utility below.
  Earlier reports in the same instant count, even in the same feed envelope. The cast's own report and later
  reports do not count as prior inventory. An undone cast does not take the first use.
  `cast_direction` is the horizontal x/y component of the supplement's interpolated aim vector at the cast. It
  requires a matching position and a usable view with quality `ok`. Otherwise it is null. It gives an estimated
  direction only, never a distance or a landing point. Player movement is not a substitute for aim.
- A `kill` has `killer_id` and `victim_id`. Its optional `label` marks a `teamkill` or `selfkill` and is omitted for an
  ordinary `kill`. Matching nonblank player IDs always mean `selfkill`. The event still records a death, but the
  Economy map leaves it out of the kills.
- A `spike` has the feed's `action` and `player_id` when known. The
  feed records the spike being picked up or dropped as it does any other item (`player-pickedUp-item`,
  `player-dropped-item`), and only those of the item with the id `spike` are spike actions.
  `actor_position` is the player's position at the action, never an inferred landing spot for a dropped Spike.
  On a completed plant, `site` names the nearest Site callout if it is within 30 m of the planter and every other
  site's Site callout is at least 1.5 times as far. `site_status` is `named` when there is a site. Otherwise
  `site` is null and `missing.site` gives the reason. The other statuses are `no_position` (no planter position),
  `no_named_places` (unknown map or no Site callouts), `far_from_a_site` (nearest Site callout is over 30 m away),
  `between_sites` (another site's Site callout is less than 1.5 times as far), and `not_a_plant` (any other spike action).
  A reversed kill removes the death. The replay rebuilds affected players from their ordered observations,
  skipping the reversed action's own effect. Independent spends, gains and positions remain in feed order. An action
  that isn't a kill, respawn, cast or spike action can change the status and charges of its actor and target. What it
  changed is what its own record of that player lists (`stateDelta.game`), or what the player's report lists when that
  record has neither a status nor a charge. A name, agent, position or gun reported with it stays when it is undone.
  A charge that only the action's own record gives, with no report listing it, isn't counted until a report includes
  it. An undo then leaves that count as it is until the next one.
  A charge count reported with an action, or between it and its undo, includes that action, so it is corrected by what
  the action changed. If the feed doesn't say how much that was, the count is unknown until a new one is reported.
  A cast that left no count is skipped when it is undone, so the count before it comes back. If the player's report
  with that cast also lists a change of the ability, the count stays unknown, because that change can hold more than
  the cast. A report after the cast that gives the count as null, or a full report that lists the ability without a
  count, also keeps it unknown from then on.
  An event with a missing or unreadable time, including a date without a clock time, takes the latest time already
  read, like an event that arrives with an earlier timestamp. Its player updates, charge changes and reversals
  apply in feed order.
  On casts, kills and spike events, `at` is the replay time. `time_recorded` is false when the source time was
  missing or unreadable, so the slider places the mark at `at` and labels its time "Time not recorded".
  A readable time keeps `time_recorded: true` even when Replay moves the event to keep feed order.
  Duels, Utility and the Heatmap count a round only when every event is placed at its own recorded time.
  A borrowed time, an event skipped before the first readable time, or an event moved earlier or later excludes
  the whole round with `times_unusable`. This includes player updates, round boundaries, the barrier drop and
  their undos. Two timestamps for the same instant count as equal. Replay and Economy keep the round.
  One kind of event doesn't exclude the round, however many it has: an ultimate orb
  (`player-completed-captureUltimateOrb`) stamped up to 5 seconds before the event ahead of it (D-052). Replay still
  places it at that event's time.
  Round start, round end and barrier-drop times stay null when their own timestamp is missing or unreadable.
  Each event belongs to the map its own record names (a map or round start or end, or an undo of one), else to
  the last map in its changes, else to the only map in its report, else to the map in progress. The first named
  map sets the map in progress. After that, only a game start that names its own map or a round start with a
  readable number switches it. A round number is a whole number above 0, from the round's sequence number or else
  the digits at the end of its text ID. Round results are numbered the same way, and one without a readable number
  is left out.
  Rounds are played in order, so an undo can only touch the latest round. Undoing its start cancels it and restores
  the last feed time before that start, and undoing its end reopens it. An undo for an earlier round, for a round
  that never started or for a round whose number can't be read changes nothing, not even the clock, and Replay
  places every other event as if it weren't there: the round in progress keeps its events, their times and its own
  end. The same goes for an end that names an earlier round. Any other end closes the round in progress. Undoing a
  round's start or end also takes back its result until the feed reports the results again. Add a game is stricter:
  there, a round start, end, undo or result whose number can't be read stops the game, and so does a second end for
  a round.
  When a round end is undone, its changes apply first, then the undo's changes. Each keeps its own time when it
  fits. Neither can precede the last time before the end, and the undo cannot pass the next readable event after
  it. The end cannot pass its undo. An unreadable time uses the last time before the end. If there is no earlier
  time, there is no lower bound. If there is no later readable event, there is no upper bound on the undo.
  Events between the end and its undo belong to the reopened round. Replay places them in feed order between
  those two records. A missing time takes the preceding time, and a time outside that interval moves to fit.
  The usual `times_unusable` rule applies. If the next round starts, or the game starts again or ends, before the
  undo, those events are discarded.
  Playback continues from the undo's placement.
  Before the first readable time, Replay skips the event. Everything it shows was reported later and already
  includes that event, so an undo of it applies like any other report, changes included.
  A charge change on the target describes the refund and is accounted for once. When Replay has no cast to match and
  the undo gives neither a count nor a change for the ability, that count is unknown until a new one is reported. An
  undo whose caster, ability or ability readings can't be read supplies no balance, and Replay goes on.
  An undo pairs with the latest action of its kind by the same actor on the same target. Replay reads an event's
  actor and target, and their states and changes, only as objects, and their IDs only as text. A team ID in their
  state counts only as nonblank text, so a caster keeps the team already known for them. Anything else can't
  be read and counts as missing. Only a cast or a kill can't do without its IDs (see the 503 answer below).
  The undo's reported state and independent changes to any player are kept.
  A cast's charge cost comes from the matched supplement or the cast target's charge delta when available.
  When only balances are available, two known readings establish the net change. The reader pairs the observed
  spend with the refund on reversal and retains any excess movement as independent. That split is an inference
  when the feed supplies only net amounts. If the cast amount cannot be determined, the corrected count is null.
  Rolled-back round attempts are excluded. An empty event list means the observed round stream contained no matching
  action. The list is null when the round's start time is missing or can't be read.

Unknown games and rounds return HTTP 404. Invalid round-number syntax returns 422. An unreadable local index or
feed returns 503 with "The local match feed could not be read.", on every game route and for every failure that Find
games reports as records that could not be read. As on `main`, these values make a feed unreadable when they have the
wrong type:

- a value in a player's or a team's report, such as a name that isn't text, an ability without a text ID, a position
  that isn't a finite number (such as `"NaN"`) or a loadout value that isn't a whole number
- a value in a round's results, such as a side or an end reason that isn't text
- an event's `type`
- the ID of a cast's player or ability, or of a kill's killer or victim

A charge count or change that can't be read is only an unknown count, and a caster's position that can't be read is
only missing. A time that can't be read or is out of order is no failure either: Replay keeps the round, and the
Heatmap, Utility and Duels leave it out with `times_unusable`.

The round timeline checks the round it returns, and the Heatmap, Utility and Duels routes check every round they read,
including when counting across games, for an original game as for an added copy. An original game's details and Economy
still open when its round summaries can be read, as on `main`. After changing the contract, update this document, export
the schema and regenerate existing web types in the same pull request.

### Ability timers

`abilities` (`AbilityStates`) gives each player's ability state over the round for Replay (D-061). Only this route
fills it; the counts never read it. The feed gives charges, ultimate points and whether the ultimate is ready, but no
cooldown, kill count or fuel, so the service works those out from the game's `patch` (the games index's `patch`
column) and the rules file `service/scouter/ability_rules.json`. `patch` is null when the index doesn't give it, and
`rules_cover` names the patches the file covers. Every value worked out is marked `estimated`, and each timer's `rule`
gives the patch, the entry's patch range, its name and its sources. A null is unknown, never 0, with its reason in
`missing` or `unknown_reason`.

- `charges`: one `ChargeTimer` per player and ability the rules have, by `ability_id` as the feed names it. `kind` is
  `cooldown`, `kills`, `none` or `unknown` (the rules have the ability, but not on this patch). Each `ChargeSpan`
  holds from `from_at` until the next one. `charges` is the recorded count. `recharging` gives `used_at`, the use or
  recorded return it counts from, and `back_at` for a cooldown or `kills_needed`, the player's own kills still
  needed. A charge comes back one at a time and only up to the most the player held this round. A recorded rise in
  charges wins and restarts the count. `due` is how many the rule says are back that the records don't show yet.
  `active` lists uses still out, from the rule's duration. A recorded count above the rule's most, an unknown count,
  or kills in a round without events, is `unknown`.
- `fuel`: one `FuelTimer` per ability of a fuel pool, with the same spans for each ability of the `pool`. Fuel is full
  at the start of the round. The records show when an ability was turned on, never when it was turned off, so each
  use counts as on until the fuel runs out, and `fuel_at_least` is the least fuel the player can have had at
  `from_at`, changing by `per_second` until the next span. Turning one on shows the fuel was at least the rule's
  minimum. With more than one ability of the pool on, the fuel drains at the rules' rate for all of them on, which
  isn't the sum of their own rates; without that rate the fuel is `unknown` from then on. Fuel comes back
  (`refilling`) only when the rules give both its rate and its delay; otherwise the span is `holding`.
- `ultimates`: one `UltimateTimer` per player whose ultimate the records show. Each span gives the recorded `points`
  and `ready`. `points_needed` is read as the Economy route reads it: from this game (`points_needed_from` is
  `this game`), else from the rules for the patch (`rules`), else null.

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
  event stream. `times_unusable` means some event times were missing or out of order, so the entire round is left
  out. `no_opposing_players` means the service found no pair of opponents from observations or corrected kills. A game with no round records has an empty `round_numbers` list and no excluded round entries.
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
  same `cast_direction` and `position_source` as in the round timeline. The feed records no landing point, so the
  response has none and no field may be read as one. A cast with no recorded position has `cast_position: null` and
  `position_source: null` with a reason in the use's `missing`. It is never `0, 0`.
- `screen_deploy` marks the inferred origin of Viper's Toxic Screen. Only the player's first Toxic Screen use of
  the round qualifies, and only with a recorded time and position. If the last player report before the use shows
  the screen already spent, no use qualifies. Filtering by round part or place cannot change that choice.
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
  missing from a count: `no_timeline` (the round has no event stream), `times_unusable` (some event times were
  missing or out of order, so the whole round is left out), and `no_side` (the round was read, but a team that
  played in it has no recorded side, so that team's players have no `rounds_played` row for
  it and their casts there have `side: null`; the entry has that `team_id`). `excluded_uses` lists casts whose team
  could not be verified, with the reason `ambiguous_team` (the player was seen on both teams anywhere in the game,
  including one observation that lists them on both, the same rule as Duels, so every one of their casts in that
  game is left out) or `unknown_team` (the player has no known team in that game), so a missing use is explained
  and never dropped. `excluded_use_rounds` lists the rounds those uses were in, each once, so a screen can say
  "3 uses left out (rounds 4, 7)" without counting. As in Duels, the team is decided per
  game: a player with one known team in the game played a round when they were observed in it or took an action in
  it (a cast, a kill, being killed, or a spike action such as a pickup, plant or defuse), even with no observation of
  them there. Such a round has no inventory recorded. When a round's observations do not name a player's agent or
  name, the one they were seen with in that game is used, if it is the only one.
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
are on different maps, the request returns 422 with `Selected games are on different maps`. When the map of one of them
is not recorded, it returns 422 with `Map not recorded`. A filter value that cannot be read (such as `round=0`) also returns 422, with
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
- `death_details` contains only placed deaths admitted by the query. Each identifies the game, round, team,
  victim, killer, agents, kill label, side and round part, with elapsed whole seconds from barrier drop when known.
  Its `position` is the last recorded point used for `cell_x` and `cell_y`, which can predate the death.
- **Thin results:** `round_count` on `counted_over` is how many rounds the result is built from, for the whole result,
  each team, each player and each layer. Rounds that counted nothing, because the player was not in them, are not in
  it. A team's or player's `counted_over` is every round any of its layers was counted over. A layer's can be fewer:
  a round with no barrier time counts for `kills` and `deaths` but not `positions`, so read a layer's numbers against
  the layer's own `counted_over`.
- **Missing is not zero:** a layer for a team or player with no round that could count it has `total: null`,
  `unplaced: null` and a reason for each. A round with no barrier time counts for kills and deaths but not for
  positions, so when it is the only round, `positions` has the nulls while `kills` and `deaths` have numbers. A layer with
  counted rounds and nothing recorded has `total: 0` and `unplaced: 0`, which are real zeros.
- `excluded_rounds` lists rounds left out and why, with `team_id` when only one team was left out:
  `times_unusable` (some event times were missing or out of order, so all layers leave out the round),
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

## Little homie

`POST /games/{game_id}/ask` asks about the open game. Send a JSON body with:

- `question` - the coach's question, 1 to 500 characters once spaces at either end are removed.
- `team_id` - the coach's team ID in this game.
- `highlighted` - the names of places highlighted on the map. Defaults to an empty list. Names that aren't places on
  the open game's map are ignored.
- `view` - the coach's current view in the snapshot shape described below. Optional.
- `look` - how far to look: `this_game`, `same_map` or `other_maps`. Optional: without it, the question's words decide.
- `leave_out` - the ids of other games the coach took out of the answer, at most 50. Defaults to an empty list.

The response is `Answer`. Its `status` is `answered`, `not_in_data`, `no_answer` or `ran_out`. Each
claim includes the checked text, what it was counted over and the rounds to open. The answer can also give
options, notes or a question to ask instead. A `ran_out` answer can still carry the checked claims found before the
time or steps ran out, and its `message` says it ran out. `left_out` is true when parts of the last draft failed the
checks and only the parts that passed are shown.

On the hosted site, the same request again gets the same `answered` answer without asking the model, unless a part of it
was left out. It doesn't count towards the day's limit (DECISIONS D-060).

A question only about first kills or opening duels gets `no_answer` with "I don't count first kills or opening duels."
Beside another question, that sentence is one of the `notes`.

A `no_answer` can have `notes` too. When a count the model ran had no round to count, a note says what was counted, over
which rounds, and why they were left out, such as "Plants at B Site - Cloud9 on attack: no round could be counted. Left
out round 1: the player who planted was at a similar distance from more than one site." Counts with the same reason
share one note. A count that had rounds and found nothing in them gives no note, and neither does one on rounds that the
records show there were none of.

A question that asks for a briefing or a summary of one team, such as "Give me a briefing on Sentinels" or "Write a
short briefing card for B Site", gets a briefing card. Plain code picks its counts, so the model isn't asked. The card is
an `answered` answer with a `title`, such as "Briefing on Sentinels at B Site - this game only", and at most 5 `claims`
like any other's. It is about the other team unless the question asks about the coach's, and about the place the question
or the highlight names. For each side it gives where the team was recorded before the plant and the ability it used in
most rounds from there, then where it planted. A count that found nothing is left out, and a card with no facts is a
`no_answer`. `title` is null on every other answer. A card is only for a question that says nothing more than a team, one
place and a side. Anything else, such as a summary of a team's buys, a player, two places or what we should do, is an
ordinary question for the model.

A question that plain code understands word for word is counted and answered without the model too (DECISIONS D-070):
how many rounds a team won, and the kills and deaths of one player or of the top players, over the whole open game, a
side or a kind of buy. The answer looks the same as the model's. Any other word, a highlighted place beside a question
about kills, or a total that isn't known makes it an ordinary question for the model.

An answer that read other games lists each one in `looked_at`, with how many of its rounds were the ones asked about,
and each claim has a `scope` naming the games and the opponent it was counted over. Claims from other maps are marked
`weaker`. `not_looked_at` names the games left out, with the `look` to ask again with when they can be included.

Each claim also says how to show it (DECISIONS D-059). Plain code fills this in from the counted records, never the
model:

- `ticks` - one entry for each round counted, in order, with `found` for whether what the claim says happened in that
  round and `seconds` for a recorded moment of it to open the round at, from the round's start. It is the earliest one
  recorded, not a claim that nothing came before it. `seconds` is null when no time was recorded, or when the claim has
  no moment of its own, such as a team's buy.
- `view` - the panel that shows the claim, with its filters set, in the snapshot shape described below. Null when no
  panel shows it, so it is only in the chat. A panel can show other rounds than the claim counts: Utility shows every
  round of the side, Duels and Economy show the whole game, and a claim over both sides opens the Heatmap or Utility on
  one of them. A claim whose `scope` holds other games has no `view`.
- `marks` - what little homie draws on the map for it, in game coordinates. `shows` is `place` for a ring around a
  named place, or `cast` for where a player stood and the way they faced when using an ability. Abilities are never
  drawn where they landed: the match data doesn't have that. At most 5 uses in the open game are drawn. The list is
  empty when there is nothing to draw.

Each option has a `plan`: marks with `shows` set to `plan`, an idea for the coach's team rather than something from the
match data. It is empty when the answer names no place to plan for, or the map gives no place to start from.

At most one option uses an agent that the coach's team didn't play in the open game, but that one of its players of this
game played in another of the team's games in the library ("If we played another agent"). Such an option names the
player in `player_id` and `player_name`, and that game in `game_id`, to open it, and `game_name`, to show it, such as
"North vs South - Ascent, 1 Jan 2030". All four are null on an option with an agent from the open game. Plain code finds
the player and the game, and the checker checks both. It is an option, not a prediction: nothing says the agent would do
better. The service looks only when an option may be asked for, in at most 3 other games and for at most 10 seconds,
games on the same map first and then the newest. Without such a game, the option isn't offered.

The coach's own service runs the model on this machine only, whatever OpenAI settings it has. It answers
one question at a time. The model starts only when a question needs it: an answer that plain code gives on its own,
such as for a question the match data can't answer, never waits for it. The first question that needs the model after
it stopped for being idle waits for it to load, and the load does not count toward the question's time.

A body that doesn't fit, such as an empty question, one of only spaces or one over 500 characters, returns 422 with a
list of field errors. The other errors carry a plain `detail` sentence. An unknown game or team returns 404, and so
does a game the Library lists under `unreadable`, as `GET /games/{game_id}` does. A question that arrives while
another is in progress returns 409 immediately. The service doesn't notice when the browser leaves, so a question sent
after a reload gets 409 until the earlier one finishes: up to the question's 60 seconds, plus the model's load if it
was loading. If the model cannot start or stops during a question, the service returns 503 with the reason, and if
the Library folders can't be read it returns 503 as the other routes do. A match file that can't be read is not an
error: the counts leave out what couldn't be read and say so, and an open game that can't be read at all gets
`no_answer` with "I couldn't read the open game."

### On the hosted sample site

The route is there only when the service has both `OPENAI_API_KEY` and `SCOUTER_ASK_EMAILS` (DECISIONS D-060). The body
and the answer are the same. The model runs at OpenAI and sees only the invented sample. Each error has a `detail`
sentence that can be shown as it is:

| Status | When |
|---|---|
| 401 | Signed out: "Sign in to use Team Scouter." |
| 403 | Signed in with an email that isn't in `SCOUTER_ASK_EMAILS` |
| 409 | This login's last question is still being answered. Other logins can ask meanwhile. |
| 429 | This login has reached its questions for the day (`SCOUTER_ASK_DAILY_LIMIT`, 200 by default). The sentence says when it can ask again. |
| 503 | The model can't answer: it is busy, out of budget, out of reach or not set up |

404 and 422 are as above. A question counts toward the day's limit once its game and team are found, even if the model
then can't answer. The counts are kept in memory, so they start again when the service restarts, or stops on Render's free
plan for having no visitors. Sign-ins last through that while `SCOUTER_SECRET` is set; without it they are in
memory too, so the judge then gets 401 and signs in again.

### Snapshot notes

`POST /games/{game_id}/snapshot-note` writes the note for a snapshot the coach has just taken, when they click "Let
little homie write it". Send `team_id`, the coach's team ID in this game, and `view`, the snapshot's view in the shape
described below. **Nothing is saved by it.** The web app puts the text in the note box, where the coach can change it,
and it is saved only when the coach clicks "Save to Evaluation".

The response is `SnapshotNote`: `text` holds the note, or is null with a plain-words `reason` when no checked note can
be written. One of the two is always null.

Plain code first runs the counts that match what the snapshot shows, with its filters: a heat map's side, part, player,
layer and picked rounds, a Utility snapshot's ability, player and kept place, a Duels pair, both ends of the kills on
the Economy map, or what a team bought. A box on the map is counted at up to two named places: the ones that the most
marks drawn in the box belong to. A player on the way between two recorded places counts once. An ability of no known
team is no one's: it is left out and the note says so, or gives that as the reason when the box holds nothing else. One
round says nothing about how a team plays, so a snapshot of the Replay is counted over all the rounds with the same
side: the opponent's for the map, or the coach's own team's when a box shows only its players, and the team's own for
its block of the round roster.
Code writes a sentence for each row and the checker checks it, as in an answer. The model reads those rows and the
snapshot's game state and picks from them. It can't run a count of its own or name another row. A row that found
nothing is left out when another found something, and so is a spawn unless the box shows only that. When the model
picks nothing, the note is the first of the snapshot's own rows.

A note has at most three of those sentences. After them it names the rounds counted when only some were (picked rounds,
or the one round an Economy snapshot shows), the rounds left out with the reason, and a small sample. There is no note,
only a reason, for a heat map with other games added (little homie only counts the open game so far), a box with nothing
in it, a box on the fights of a Duels pair (no count is of one pair in one place), a kept place with no name
("Elsewhere" or no position), and "After the plant" in rounds with no plant.

The limits and errors are those of `ask`: one at a time together with questions (409 while either is in progress), 60
seconds, 404 for an unknown game or team, 422 for a body that doesn't fit, 503 when the model can't start or stops, and
not on the hosted sample site. A snapshot with nothing to count never starts the model.

## Coach work

The service saves the coach's work under `data/coach-work/` at the repository root. Set `SCOUTER_STORE_DIR` to
use another local folder. Use the same folder after a restart. Match routes and coach work use separate files.

| Request | Body or result |
|---|---|
| `GET` or `PUT /work/my-team` | `MyTeam` with the selected team's `team_id` |
| `GET` or `PUT /work/games/{game_id}/drawings` | `WorkDocument` for the map drawings and markers |
| `GET` or `PUT /work/games/{game_id}/questions` | `WorkDocument` for questions asked to little homie |
| `GET` or `PUT /work/games/{game_id}/evaluation` | `EvaluationDocument` for the write-up and its status |
| `GET /work/evaluation-statuses` | Object keyed by each readable card ID in `GET /games`, with its current evaluation status, or `null` when that game's saved evaluation can't be read |
| `DELETE /work/games/{game_id}` | Remove this game's drawings, questions and evaluation after the coach confirms |

Each feature saves its own complete document as the coach edits. A `PUT` creates or replaces that document and
returns 204 once the service has written a temporary file and renamed it into place. Other features can save
independently. Send successive edits to the same document in order and wait for each response before sending the
next one. Unconditional saves use the last replacement. The service does not use timestamps to resolve competing edits.

A successful drawings or evaluation `GET` includes an `ETag` based on the saved file bytes. For a `PUT` of either,
send that tag as `If-Match` to replace the version you read, or send `If-None-Match: *` to create the first saved
version. The service checks the condition before replacing the file. If the condition fails, it returns 412 with a
`detail` message and leaves the file untouched. Read the current document before merging and retrying. A
successful evaluation `PUT` returns the new version's `ETag`. Saves without either header are still accepted.

A document carries a positive integer `schema_version` chosen by the feature, an `updated_at` timestamp with a
UTC offset supplied by the client, and a JSON `content` value. Drawings and questions keep their `content` opaque.
An evaluation also requires `status` with one of the exact values `Not started`, `In progress` or `Done`.

An evaluation's `content` is `EvaluationContent`: a `title` and its `blocks` in the order the coach set (DECISIONS
D-036). Each block has an `id` of its own (1 to 64 characters, unique in the document) and a `kind`:

| `kind` | Fields | Added by |
|---|---|---|
| `heading` | `text` | the coach |
| `text` | `text`, body text; `moment`, the `round_number` and `seconds` the coach was watching, only when written in the note bar | the coach |
| `snapshot` | `title`, `note`, `note_by_little_homie`, `view` | the camera (C9-54) |
| `little_homie` | `text` that little homie wrote and the coach kept | little homie, after C9-46 |

A snapshot's `view` says where it came from, never what it showed (DECISIONS D-037). The web app draws the picture
again from the match data each time. Its `kind` is one of:

| `kind` | Fields | Where it came from |
|---|---|---|
| `replay_map` | `round_number`, `seconds`, `region`, `drawings` | the Replay's map at a moment |
| `utility_map` | `utility`, `region`, `drawings`, `moment` | the Utility tab's map |
| `heat_map` | `heatmap`, `region`, `drawings`, `moment` | the Heatmap tab's map |
| `heat_player` | `heatmap`, with its `player_id`, `moment` | a player's small heat map |
| `duel` | `row_player_id`, `col_player_id`, `moment` | a pair in Duels |
| `economy_team` | `team_id`, `round_number`, `moment` | one team's loadouts in a round |
| `stats_map` | `stats`, `pair`, `region`, `drawings`, `moment` | the map beside the Stats tab |
| `utility_choice` | `utility`, `moment` | the Utility panel's team, side, part, player and ability choice |
| `utility_places` | `utility`, `moment` | the Utility panel's ability with its places and uses |
| `duels_table` | `moment` | the whole Duels table |
| `economy_chart` | `moment` | the whole Economy chart, with the round bar's round chosen |
| `economy_player` | `team_id`, `player_id`, `round_number`, `moment` | one player's loadout row in a team's buy |
| `heat_players` | `heatmap`, `moment` | the Heatmap panel's Each player list |
| `heat_notes` | `heatmap`, `moment` | the Heatmap's key, legend and notes |
| `round_team` | `team_id`, `round_number`, `seconds` | one team's block of the Replay's round roster at a moment |

`region` is a box in game units (`x_min`, `y_min`, `x_max`, `y_max`), or null for the whole map. `drawings` are the
coach's drawings in the box when the snapshot was taken, as the drawings document keeps them. `utility` holds the
Utility tab's side, part, team, player, agent, ability and kept place; `heatmap` holds the Heatmap tab's team, player
(null for the whole team), side, part, layer, picked rounds (null for all) and other games. `moment` is where the
round bar was (`round_number`, `seconds`), or null when the game has no rounds, so Open in review goes back to it.
A `stats_map` view's `stats` is `duels` or `economy`. On Duels, `pair` (`row_player_id`, `col_player_id`) is the cell
whose fights the map showed, and is required. On Economy the map showed every kill in the round the bar was on, so
`pair` is null and `moment` is required. A panel taken whole (`utility_choice` to `round_team`) keeps the same
choices as the tab it is on, never what the panel counted: its picture is the panel drawn again by the same code.

`view` is null for a snapshot saved before the camera kept where it came from (the API before C9-54 had no `view`),
or for a saved view this version can't read. The evaluation still opens: that snapshot shows its title and note with
no picture, and saving it back keeps `view` null. A save with any other `view` is still checked. A `utility_map`,
`heat_map`, `heat_player`, `duel` or `economy_team` view saved by the first camera, before it kept `moment`, reads
with `moment` null and keeps its picture and choices; saving it back writes that null.

A snapshot's `drawings` hold up to 200,000 characters written as compact JSON, and 100,000 values. A snapshot saved
before these limits is saved again as it is, so the rest of the evaluation stays editable; new drawings over either
limit, or more added to that snapshot, are refused with 422 (D-037).

A block of another kind, a missing field, an extra field or a repeated ID is refused with 422 and the saved
evaluation is left as it was. Each text (the title, a block's `text`, a snapshot's `title` and `note`) holds up to
20,000 characters, and an evaluation up to 500 blocks. A saved evaluation over these limits, such as one saved
before them, still opens as it is, so the coach can shorten it; it can't be saved again until it fits. The title is
the coach's: a new evaluation's is empty, and the
web app shows the match in its place without saving it.

An evaluation saved before this shape, with a list as its `content` (such as `[{"heading": "Practice review"}]`), is
still read: each item becomes a block with an ID of `earlier-1`, `earlier-2` and so on. `{"heading": ...}` becomes a
heading, `{"text": ...}` or a string becomes body text, and any other item is kept as body text in its JSON form. The
title is empty. The next save writes the new shape. A saved evaluation that can't be read answers 503 for that game,
and its status is `null` in `GET /work/evaluation-statuses`; the other games' statuses are unaffected.

An invented evaluation request body follows.

```json
{
  "schema_version": 1,
  "updated_at": "2026-01-01T12:00:00Z",
  "content": {
    "title": "Invented practice review",
    "blocks": [
      {"id": "b1", "kind": "heading", "text": "Practice review"},
      {"id": "b2", "kind": "text", "text": "Invented notes on the practice round."},
      {"id": "b3", "kind": "snapshot", "title": "Duels - North One vs South One", "note": "Invented note.",
       "note_by_little_homie": false, "view": {"kind": "duel", "row_player_id": "p-north-1", "col_player_id": "p-south-1",
       "moment": {"round_number": 12, "seconds": 0}}}
    ]
  },
  "status": "In progress"
}
```

A first-time load of any unsaved document or team returns 404 with the `detail` `No saved work here yet.`. The web
app tells that answer from other 404s by its `detail`. A game with no evaluation has status `Not started`.
An invalid save returns 422. A damaged document or filesystem error returns 503. If an evaluation cannot be read,
the status request still answers, with `null` for that game only, and the match list remains available. The web
app should surface the error and retry before starting an edit from an empty document.

Removing game work returns 204, including when the game has no saved work. The team selection is global.

A successful drawings `PUT` also returns the new version's `ETag`. Once a game is shared, its drawings and evaluation
here are the shared game's work: the same files and ETags as `/rooms/{room_id}/...`, and a save on either tells the
people in it. Whoever signed in without an invite is the coach, as before. Someone invited is a guest: an account that
came in through an invite, or whose email has one, also one not accepted yet, unless it is the owner of a shared game.
What a guest reaches is in [LIVE_SHARING.md](LIVE_SHARING.md#what-someone-invited-reaches-on-the-coachs-computer);
every other route answers them 403. Their questions to little homie are their own: `GET` and `PUT
/work/games/{game_id}/questions` read and write a list kept for their account, and the coach's list stays where it was.

## Working on a game together

The routes, roles and live messages are in [LIVE_SHARING.md](LIVE_SHARING.md), and the shapes in
`service/scouter/sharing.py`. Errors carry a plain `detail`:

| Status | When |
|---|---|
| 401 | Signed out. On the hosted site too. |
| 403 | A role that can't do this: a viewer saving, anyone but the owner inviting, changing or removing people, a grant that no longer opens the room, an invite accepted with another email, or someone invited trying to share a game on the coach's service |
| 404 | A room the person isn't in looks the same as one that isn't there. An invite link that doesn't work. An unknown game. |
| 412 | Someone else saved first |
| 413 | On the hosted site, a document over 2 MB, a body over 4.5 MB on the room routes, or over 256 KB on any other |
| 422 | Inviting your own email, a 21st person, an email that isn't ASCII, a document with more than 300,000 values, or a body that doesn't fit. A token is never repeated in the answer. |
| 429 | Limits: 20 invite emails a day for each person, one a minute to the same address, 40 a day from one computer and 250 a day for the hosted site, 30 tickets a minute, and on the hosted site 300 shared games, 10 for each owner, 60 from one computer, and 12 MB of work for each owner, 40 MB from one computer and 150 MB in all |
| 408, 503 | On the hosted site, a body over 64 KB that took more than a minute to arrive, or that came while 12 others, or 4 from the same computer, were on their way |

`POST /rooms/restore` answers a `RestoredRoom`: the `Room`, and `not_taken`, the kinds of work the tab sent that the room
kept its own copy of, because it is newer or someone saved it since the restart. The tab reads that kind again and
merges its own into it.

Invite emails are counted only when mail is set up. The invite's link starts with `SCOUTER_PUBLIC_URL`, or else with
the page's own address when the request's `Origin` is `localhost`, `127.0.0.1` or `[::1]`, or else with
`http://localhost:5173`. Whether an email has an account is never looked up.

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
A round with a time that can't be read or is out of order doesn't stop the game from being added or opened.
If the rounds and their timelines work without the listed ability file, Review opens those rounds without it. If the
round records still can't be read or replayed, Find games reports the problem and hides the review link. After a
failed read from disk, the service puts it on the file the error names. If the error names no file, it tries the
ability file on its own before deciding whether to try the rounds without it.
A complete game has a finished index entry, the listed feed and any listed ability file, and readable rounds
numbered from one with no gaps or repeats. A rolled-back attempt may reuse its round number. Each available team score must match
that team's round wins. Blank scores remain `null` with an explanation in the team's `missing` map. The round
checks apply even when both scores are blank. Each round needs a winner or a recorded end, even one whose time can't
be read.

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
