# Synthetic fixtures

Hand-written data for UI and API development and for tests. **Nothing here may be copied, sampled or perturbed from
GRID data**: no real series IDs, player IDs, coordinates, timings or pattern definitions. Team and player names must be
obviously fictional (for example "Team Alpha", "player_a1"). Every fixture file states `"synthetic": true` at the top
level so the public payload validator can tell it apart from a real build.

Fixtures follow the schemas in `docs/API_CONTRACT.md` and `contract/`.

| File | What it is |
|---|---|
| `match-timeline.sample.json` | A three-round invented match on Ascent. Written by `scripts/make_synthetic_match.py`; edit the script, not the file. |
| `board-doc.sample.json` | A hand-written board with one of each item kind. |
| `utility-dataset.sample.json` | Four invented games of Team Alpha on Ascent as a `UtilityDataset`, with a few habits written in on purpose. Written by `scripts/make_synthetic_utility.py`; edit the script, not the file. |
| `scout-teams.sample.json` | The matching team list (`ScoutTeams`), from the same script. |

The only real-world inputs are public game metadata from valorant-api.com: map and agent ids, callout coordinates and
ability names (retrieved 2026-11-27).
