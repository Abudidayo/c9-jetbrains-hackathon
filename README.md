# Team Scouter

A scouting tool for VALORANT coaches and analysts. Entry for the Cloud9 x JetBrains "Sky's The Limit" hackathon
(VALORANT category).

The coach adds an opponent's games, reviews each one - Replay, Utility, Stats, Heatmap - writes up an evaluation with
snapshots, and can ask little homie, an assistant that answers only from the match data and names the rounds behind
every answer.

**Try it:** <https://c9-team-scouter-demo.onrender.com> opens on an invented full match, so there is nothing to install.
The first visit can take up to a minute while the free server wakes up. Every screen opens without signing in. Sharing a
game with someone needs an account, which anyone can create there; asking little homie needs the judges' sign-in, which
comes with our entry.

What works today:

- **My team** and **Library**: every game as a card, with search and filters, and a way to add a game.
- **Game review**: Replay with drawing tools, Utility, Stats (Duels and Economy), Heatmap and Evaluations.
- **Little homie**: answers about the open game, a team's other games, and how teams play against a setup. On a
  coach's own machine it runs on a local model, so match data never leaves it.

More:

- What we are building: `PRODUCT.md`
- What it looks like: the clickable prototype (private link, held by the team)
- The plan and who is doing what: Linear, project "Team Scouter - web app"
- How it fits together: `docs/ARCHITECTURE.md`

## Repository

| Path | Contents |
|---|---|
| `PRODUCT.md` | Who it is for, what it does, the principles |
| `web/` | Team Scouter web app |
| `docs/` | Architecture, API contract, data licensing, decisions, testing, the little homie design, the build log |
| `service/` | Local match service: reads the games, does all the counting, runs little homie, and has two invented games |
| `scripts/` | The restricted-data check, the check for missing data shown as zero, and the Junie review script |
| `render.yaml` | The hosted sample site |
| `fixtures/synthetic/` | Rules for hand-made test data (none is there yet) |
| `data/` | Local only, git-ignored: everything built from the licensed data |

## Getting started

```sh
git config core.hooksPath .githooks          # restricted-data guard on every commit
```

Use Node.js 24 LTS and npm. From the repository root, run `npm --prefix web ci` once to install dependencies,
then run `npm --prefix web run dev` to start the app. Open the URL Vite prints. See [the web app README](web/README.md)
for routes and checks.

Run `npm --prefix web run fetch:assets` once too. It downloads the public map, agent and ability pictures and the team
logos. Without it the app still works, with area names and initials instead of pictures.

With uv installed, start the service from the repository root:

```sh
uv run --locked --directory service python server.py
```

Open the web app and sign in to see the game list. Signing in needs an Auth0 application of your own, set up once as
in [Sign in setup](#sign-in-setup). To look around without one, start the service and the web app as the sample site
does instead, each in its own terminal:

```sh
SCOUTER_HOSTED=1 uv run --locked --directory service python server.py
VITE_SCOUTER_HOSTED=1 VITE_SCOUTER_DEMO=1 npm --prefix web run dev
```

The sample site shows two invented games: a short practice drill and a full match. Signed in, the Library shows only
the games on this computer, so it is empty until you add one. Little homie needs a local model of about 12 GB; the
[service README](service/README.md#little-homies-model) says how to get it.
See [service setup and tests](service/README.md) and the [API contract](docs/API_CONTRACT.md).

Working with real match data needs the licensed GRID starter repository cloned **next to** this repo
(`../stl-hackathon-2026-grid-starter`, or set `STL_DATA_DIR`). Git worktrees find it beside the main checkout. See `docs/DATA_LICENSING.md` and `docs/TESTING.md`.

## Sign in setup

1. Create an Auth0 tenant. In **Applications > Applications**, create a **Native** application.
   This public client uses the Domain and Client ID. No client secret is used.
2. Open the application's **Settings > Advanced Settings > Grant Types**. Enable **Password** and save.
3. In the application's **URLs** tab, add `http://localhost:5173` and `http://127.0.0.1:5173` to **Allowed Callback
   URLs** and **Allowed Logout URLs**, then save. In its **Connections** tab, keep only
   **Username-Password-Authentication** turned on (email and password only, DECISIONS D-030).
4. In **Authentication > Database**, open **Username-Password-Authentication**. Leave **Disable Sign Ups** off.
   Under **Authentication Methods > Password > Configure**, set the minimum length to **8** and save.
   [Auth0 password settings](https://auth0.com/docs/authenticate/database-connections/password-options)
5. From the repository root, run `cp .env.example .env`. Set `AUTH0_DOMAIN` to the application's Domain (hostname
   only) and `AUTH0_CLIENT_ID` to its Client ID. Leave `AUTH0_CONNECTION` empty for the default database connection.
   Environment variables take precedence over the file. Restart the local service after changing either.
6. Open `http://localhost:5173` with Vite and the service running. Choose **Create account** the first time.
   After signing in, the coach lands on **My team**.

The local service sends Auth0 only the coach's email, password and, when creating an account, team name (or, for
someone who came to join a game, the name they type) as personal data. Match data and saved work stay on the
machine. Signing in needs internet access. An existing local session works offline for up to 30 days and can be
signed out offline.

## Data

This repository contains no GRID data and nothing derived from it. The data is proprietary to Cloud9 / GRID / Riot
Games and licensed only for the hackathon; it is loaded from a local clone at run time.

## Licence

Code: MIT (`LICENSE`). The licence does not extend to the hackathon data.

## Sharing an evaluation

In Evaluations select the **Copy link** icon. It copies a fixed, read-only version at once, and a small notice says
so. A title or note that names the match is left out, and the notice says how many notes were. Keep private text and
text based on restricted match data out of the evaluation before copying. Anyone who gets the URL can read it without
an account. A copied link cannot be revoked or updated. Shorten the text if the link is too long.

Only the selected title, headings and body text are carried in the URL fragment. Snapshots, captions,
assistant replies and game records remain local. The reader runs entirely in the recipient's browser.
Its two static files are in `web/public/evaluation/`. The default reader is hosted at
https://team-scouter-notes.vercel.app/. To use a different host, set `VITE_EVALUATION_READER_URL` to its
full HTTPS URL in `web/.env.local` and restart Vite.
