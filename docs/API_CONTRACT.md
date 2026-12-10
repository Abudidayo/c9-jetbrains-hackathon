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
Listing games refreshes the added copies. An unreadable added copy with a known ID can be removed by that ID.

- A `Game` has `id`, `added`, `source` (`invented` or `local`), `map`, `started_at`, `event`, `stage`, `teams` and
  `score_scope`. Each team has a stable `id`, a `name`, and its `rounds_won`. The score covers all rounds in
  this game. An unfinished game has an unknown final score.
- A `Round` has `number`, `started_at`, `ended_at`, `winner_team_id`, `end_reason` and `teams`. The winner
  and win type come from the round result. Each team's `team_id` links to the card and its `side` applies to this
  round. `credits` and `loadout_value` are the team's recorded totals at the end of this round's buy phase.
- A missing round list is null. A known round with no recoverable timeline still has a round summary.

## Library teams and My team

`POST /library/games` takes a JSON `LibraryQuery` with a required `source` (`local` or `invented`). Optional
`search` matches every whitespace-separated word, ignoring case, across both team names, the map, event and stage.
`team_id` matches either side. `team_name` matches a team recorded by that name without an ID; such a team is a
choice of its own in `teams`, with an empty `id`, apart from any team with an ID and the same name. `map_name` and
`evaluation` match the recorded map and evaluation status exactly.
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
| `GET /teams/{team_id}?source=local` | `TeamOverview` with the team, its record, recent form, players, filter options and unfiltered game cards |
| `GET /teams/{team_id}/games?source=local` | `TeamGames` with matching cards, outcomes and both the matching and total game counts |

Use the same `source` as the Library display (`local` or `invented`). An old saved team ID can still be requested
when it has no games. The overview then returns an unnamed team and an empty list. Hosted mode serves these same
read-only routes over the bundled, invented game. The browser's hosted team choice lives in tab memory.

- The record counts wins, losses and draws over cards with both final scores. A tie has outcome `draw` and counts
  only as a draw. With no scored games, all three values are null. Recent form includes up to ten dated games, oldest
  shown first, including games with unknown results. Undated games are excluded from form. `shown_games`,
  `dated_games`, `undated_games` and `total_games` say what the form covers out of all of the team's games.
- Player IDs, names and agents come from the observed round timelines. Agent counts are distinct games in which an
  agent was seen for that player. An agent recorded by Riot's agent ID and the same agent recorded by name count as
  one agent, under its name. The main agent has the largest such count, with ties broken alphabetically.
  `games_with_agent` and `observed_games` give the scope for each player. A game can count for more than one agent if
  the feed records more than one. Player data coverage can be lower than the team's Library game count.
- K/D counts recorded enemy kills divided by recorded deaths (including team kills and self-kills) over observed
  rounds with both start and end records, identifiable participants for every kill, and a kill event for every death
  seen in the player states. A player only ever seen dead in a round counts as one death there, because the feed may
  have missed them dying. Reversed events are excluded. `rounds` and `games` give the K/D scope. Zero recorded
  deaths means the ratio is undefined. A player with no usable rounds has a null K/D object. A game whose feed or
  rounds can't be read still supplies its index result and card, without its players.
- A final score counts even when the other team's ID was not recorded. That opponent keeps its recorded name in
  recent form and the opponent counts, with an empty `id` like the game card's team. Its games stay a separate
  opponent from any team with an ID, even one with the same name, because a name alone doesn't prove it is that team.
- Filter with `opponent` (team ID) or `opponent_name` (the recorded name of an opponent without an ID), `map_name`,
  and `result` (`all`, `win`, `loss`, or `draw`). `order` is `newest` by default or `oldest`. Games without a date appear after the dated games in both orders. Each entry wraps the same `Game`
  used in the Library with the selected team's outcome. Opponent counts cover all of that team's cards before filtering.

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
feed returns 503. After changing the contract, update this document, export the schema and regenerate existing
web types in the same pull request.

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
next one. The last replacement wins. The service does not use the timestamp to resolve competing edits.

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

A first-time load of any unsaved document or team returns 404. A game with no evaluation has status `Not started`.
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

The check returns `readable`, `already_in_library`, the identified `game_id` if available, and a plain `message`.
The service skips unreadable index rows when finding choices. A malformed row for another game does not block
checking or importing the selected game. When the selection covers several games, each item in `choices` contains
a game card and its `already_in_library` flag. Repeat the check with the chosen card's ID. A complete game
has a finished index entry, the listed feed and any listed ability file, and readable rounds numbered from one
with no gaps or repeats. A rolled-back attempt may reuse its round number. Each available team score must match
that team's round wins. Blank scores remain `null` with an explanation in the team's `missing` map. The round
checks apply even when both scores are blank.

Poll the returned `job_id` while its `status` is `checking` or `copying`. On `done`, refresh `GET /games` and
use the returned `game_id` to open the game. Adding an existing ID also returns `done`. On `failed`, show the
`message`. Job IDs last until the local service restarts. An unknown job returns 404.

The service copies the selected game's index rows and referenced files into a temporary folder, checks the stored
replay, records its ID separately from the indexes, then renames the folder into place. Each added copy persists across restarts in the coach's application
data folder. If `SCOUTER_LIBRARY_DIR` points inside the repository, listing games returns 503 and an import job
returns `failed`. The card's `added` flag is true only for a removable copy. Original games take precedence when the same ID appears in both collections.
Removing an original returns 409 with a plain `detail`. An unknown game returns 404. Successful removal affects
only the Library copy. The web app handles confirmation and the separate saved-work call.
