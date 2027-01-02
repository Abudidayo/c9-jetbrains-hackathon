# Team Scouter local match service

From the repository root, start the local FastAPI service with uv:

```sh
uv run --locked --directory service python server.py
```

uv installs the locked dependencies and selects Python 3.14. The service binds to `127.0.0.1:8000`. Sign in through the web app to read
`GET /games`. Use the returned game ID to open its rounds and a round timeline.
The [API contract](../docs/API_CONTRACT.md) describes the responses. A local web development server can proxy these
routes to the service on the same machine.

The default data source is `../stl-hackathon-2026-grid-starter`, relative to the repository root. In a git worktree
that is missing, the service also looks beside the main checkout, so every worktree reads the same games. Set
`STL_DATA_DIR` to use another local starter clone. When the directory is absent or empty, the service uses the
[invented sample games](sample/README.md): a two-round practice drill and a full 22-round match. Setting
`STL_DATA_DIR` to the absolute path to `service/sample` selects the drill alone. A partial starter produces an error
when its missing index or feed is requested.

Game cards come from the VALORANT series index and game metadata. Opening a game streams its local compressed feed
and joins caster positions by event ID. The process keeps the index and most recently requested game in memory.
Restart it after replacing the local dataset. Access logging is disabled. Never proxy the service to a public host
or share payloads from a licensed starter clone.

The coach's team, map work, evaluations and questions are saved under `data/coach-work/` at the repo root.
Set `SCOUTER_STORE_DIR` to change this location. See the [coach work endpoints](../docs/API_CONTRACT.md#coach-work).

## Sign in

Follow [Sign in setup](../README.md#sign-in-setup) before starting the service. The service checks the local
session before reading games or coach work, including in demo mode. It sends the browser an HttpOnly,
SameSite=Strict `scouter_session` cookie for 30 days. Session hashes, expiry times and coach identities live
in `sessions.json` under `SCOUTER_STORE_DIR` (default `data/coach-work/`). Sign out removes just that session.
Tests inject a fake Auth0 provider and sign their test clients in through the same local route.
With `SCOUTER_HOSTED=1` the service reads only the invented sample and opens without sign-in (DECISIONS D-030). Signing
in there is for sharing a game, which keeps the shared work in memory only (D-068), and for
[asking little homie](#little-homie-on-the-hosted-site).

## Add a game

Pass a local indexed game folder or its feed file to `POST /library/check`, then start the copy with
`POST /library/imports`. The [Library contract](../docs/API_CONTRACT.md#bring-a-game-into-the-library) describes
progress, duplicates and removal. The original collection is read-only. Added copies use the coach's application data folder:

- macOS: `~/Library/Application Support/Team Scouter/library`
- Windows: `%LOCALAPPDATA%/Team Scouter/library`
- Linux: `$XDG_DATA_HOME/Team Scouter/library`, defaulting to `~/.local/share/Team Scouter/library`

Set `SCOUTER_LIBRARY_DIR` to use another private folder outside the repository and separate from the original
collection. Run one service process for the Library.

## Development

From `service/`:

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest
uv run --locked python ../scripts/check_zero_fallbacks.py
uv run --locked python export_openapi.py
```

Tests use the invented games, including temporary compressed copies of the drill to exercise the starter reader. The
full run includes about 1,150 missing-input variants (two minutes); `pytest -m "not variants"` leaves them out. The
checks for missing and bad data are described in [docs/TESTING.md](../docs/TESTING.md#service-checks-for-missing-and-bad-data). A test compares
the committed schema with the live API schema. The export command writes only the type definitions and route
metadata to `openapi.json`.

## Little homie's model

Install the model server with `brew install llama.cpp`. Download
[gpt-oss-20b-MXFP4.gguf](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF/resolve/main/gpt-oss-20b-MXFP4.gguf)
(12,109,566,624 bytes) into `~/Library/Application Support/Team Scouter/models/`. Run
`shasum -a 256 "$HOME/Library/Application Support/Team Scouter/models/gpt-oss-20b-MXFP4.gguf"` and check that
it prints `27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901` beside the file name.

Set `SCOUTER_LLAMA_SERVER` to use a different server executable or `SCOUTER_MODEL_FILE` to point to the file
in another folder. The model uses about 14 GB of memory while it runs. It starts at the first question, which waits for
it to load (3 to 12 seconds on a 24 GB MacBook Pro), and stops after 5 minutes without a question or when the service
stops. It runs only on `127.0.0.1` and works offline. If the service and its guard process are both force-quit, the
server keeps running: `pkill -x llama-server` stops it.

From the repository root, time it on the invented sample with:

```sh
uv run --locked --directory service python time_little_homie.py
uv run --locked --directory service python time_little_homie.py --all
uv run --locked --directory service python time_little_homie.py --extra
```

The first asks one question twice, `--all` also asks the 24 invented questions with a known answer, and `--extra` asks
those, 201 more questions and 18 snapshots to write a note on. Everything they ask about is invented. `--extra` should
take about 25 minutes on a 36 GB Mac. It prints each step as it comes and saves the same text in
`service/little-homie-<date and time>.txt`, so a run that is stopped halfway keeps what it had. A question that fails
says why and the next one is asked, unless the model has failed three times in a row. The last lines count the ones that
failed or weren't asked.

## Little homie on the hosted site

The hosted sample site lets judges ask little homie through the team's OpenAI key (DECISIONS D-060). The coach's own
service never uses that key. To run the hosted service with the ask route on your own machine, finish
[Sign in setup](../README.md#sign-in-setup), put the key in `OPENAI_API_KEY` in your shell without writing it to a file
in the repository, then from the repository root:

```sh
SCOUTER_HOSTED=1 SCOUTER_ASK_EMAILS=judge@example.com \
  uv run --locked --directory service python server.py
```

Without `OPENAI_API_KEY` or `SCOUTER_ASK_EMAILS` the site has no ask route and no sign-in. On Render, set the values in
the service's **Environment** page. Render [ignores new `sync: false` entries](https://render.com/docs/blueprint-spec)
in `render.yaml` for a site that already exists, so add them there by hand.

| Setting | What it is |
|---|---|
| `OPENAI_API_KEY` | The team's key. Give its OpenAI project a monthly spend limit with **Enforce a hard limit** turned on. |
| `SCOUTER_ASK_EMAILS` | The judges' emails, separated by commas. Create each login in Auth0 before adding its email. |
| `SCOUTER_ASK_DAILY_LIMIT` | Questions a day for each login. 200 by default. |
| `SCOUTER_OPENAI_MODEL` | `gpt-6-luna` by default. |
| `SCOUTER_OPENAI_REASONING` | `low` by default. |
| `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CONNECTION` | The same as for the coach's own sign-in. |

To compare OpenAI models on the invented questions, with `OPENAI_API_KEY` set (each run uses paid tokens):

```sh
uv run --locked --directory service python time_little_homie.py --openai gpt-6-luna --all
```
