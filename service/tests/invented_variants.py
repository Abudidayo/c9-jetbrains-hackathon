"""Variants of the invented practice game, and every public read of one, for the missing- and bad-input checks.

Nothing here comes from GRID data: every variant starts from `service/sample`, which is invented (its README says so).
"""

import csv
import io
import json
import shutil
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from auth_helpers import signed_in_client

from scouter.catalog import SAMPLE, catalog
from scouter.harness.runner import ToolRunner
from scouter.harness.source import CatalogGameSource

GAME = "practice.1.ascent"
FEED = "val/practice.json"
CASTS = "val/casts.json"
GAMES_INDEX = "meta/games.csv"
SERIES_INDEX = "val/series.csv"

# Every public read of one game. A path with {game} is asked for the variant's game.
READS: tuple[tuple[str, str, dict | None], ...] = (
    ("GET", "/games", None),
    ("POST", "/library/games", {"source": "invented"}),
    ("GET", "/games/{game}", None),
    ("GET", "/games/{game}/rounds/1", None),
    ("GET", "/games/{game}/rounds/2", None),
    ("GET", "/games/{game}/stats/economy", None),
    ("GET", "/games/{game}/stats/duels", None),
    ("GET", "/stats/duels?game_id={game}&player_id=kite&player_id=fern", None),
    ("GET", "/games/{game}/stats/heatmap", None),
    ("GET", "/games/{game}/stats/heatmap?team_id=blue&side=attacker", None),
    ("GET", "/games/{game}/stats/utility", None),
    ("GET", "/games/{game}/stats/utility?team_id=blue&part=before_plant", None),
    ("GET", "/teams?source=invented", None),
    ("GET", "/teams/overview?team_id=blue&source=invented", None),
    ("GET", "/teams/overview?team_id=red&source=invented", None),
    ("GET", "/teams/games?team_id=blue&source=invented", None),
    ("GET", "/teams/lineups?team_id=blue&source=invented&map_name=Ascent", None),
)

# Little homie's counting tools, which no route serves. Each step is (tool, arguments); a string argument that names an
# earlier step ("G", "R") is replaced with that step's result name.
HARNESS: tuple[tuple[str, str, dict], ...] = (
    ("V", "check_coverage", {"team": "blue"}),
    ("G", "find_games", {"team": "blue"}),
    ("R", "find_rounds", {"game_set": "G", "team": "blue"}),
    ("economy", "economy", {"round_set": "R"}),
    ("duels", "duels", {"round_set": "R"}),
    ("kills", "count_kills", {"round_set": "R", "kind": "kills"}),
    ("deaths", "count_kills", {"round_set": "R", "kind": "deaths"}),
    ("heat", "position_heat", {"round_set": "R"}),
    ("abilities", "ability_use", {"round_set": "R"}),
    ("ability places", "ability_use", {"round_set": "R", "split_by": "area"}),
    ("ability facing", "ability_use", {"round_set": "R", "ability": "Cloudburst", "split_by": "facing"}),
    ("ability order", "ability_order", {"round_set": "R"}),
    ("requested pair", "ability_order", {"round_set": "R", "ability": "Cloudburst", "with_ability": "Updraft"}),
    ("attack", "find_rounds", {"game_set": "G", "team": "blue", "side": "attack"}),
    ("defense", "find_rounds", {"game_set": "G", "team": "blue", "side": "defense"}),
    ("plants", "spike", {"round_set": "attack", "action": "plant"}),
    ("plant places", "spike", {"round_set": "attack", "action": "plant", "split_by": "area"}),
    ("defuses", "spike", {"round_set": "defense", "action": "defuse"}),
    ("guns at buy end", "weapon_use", {"round_set": "R", "action": "had", "gun": "Vandal"}),
    ("gun kills", "weapon_use", {"round_set": "R", "action": "kill", "team": "red", "gun": "Vandal"}),
    ("every gun at buy end", "weapon_use", {"round_set": "R", "action": "had", "split_by": "player"}),
    ("every gun kill", "weapon_use", {"round_set": "R", "action": "kill", "team": "red"}),
    ("compare buys", "compare", {"tool": "economy", "first": "R", "second": "attack"}),
    ("compare abilities", "compare", {"tool": "ability_use", "first": "R", "second": "attack"}),
)


@dataclass(frozen=True)
class Outcome:
    """What one read answered: a status and its JSON body, or the refusal or crash of a harness tool."""

    status: int
    body: object


def read_json(root: Path, name: str):
    return json.loads((root / name).read_bytes())


def write_json(root: Path, name: str, value) -> None:
    (root / name).write_text(json.dumps(value, indent=1))


def read_rows(root: Path, name: str) -> list[dict[str, str]]:
    with (root / name).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def write_rows(root: Path, name: str, rows: list[dict[str, str]], fields: list[str] | None = None) -> None:
    fields = fields or list(rows[0])
    stream = io.StringIO()
    writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (root / name).write_text(stream.getvalue(), encoding="utf-8")


def copy_sample(root: Path) -> Path:
    return shutil.copytree(SAMPLE, root)


# The ultimate of each agent the invented practice game's players play.
ULTIMATES = {"Jett": "blade-storm", "Omen": "from-the-shadows", "Sage": "resurrection", "Sova": "hunters-fury"}


def invented_records() -> dict[str, object]:
    """The invented practice game's JSON files, with the feed fields the hand-written sample leaves out added in
    invented values: the feed's own kill and death totals after the game ends, armor, health, item quantities,
    ultimate points,
    the ultimate with whether it is ready, an action's own record of its change and team, a list of changes, and the
    ability file's aim sample. Every value is invented."""
    feed = read_json(SAMPLE, FEED)
    for envelope in feed:
        (event,) = envelope["events"]
        kind = event["type"]
        # Every full report lists the agent's ultimate with whether it is ready, as a recording does.
        for game in (event.get("seriesState") or {}).get("games", []):
            for team in game.get("teams", []):
                for player in team.get("players", []):
                    if "abilities" in player and "character" in player:
                        ultimate = ULTIMATES[player["character"]["name"]]
                        player["abilities"].append({"id": ultimate, "charges": 0, "ready": False})
        if kind == "game-started-round":
            # Every full report gives each player's health, as the feed's do.
            for team in event["seriesState"]["games"][0]["teams"]:
                for player in team["players"]:
                    player["currentHealth"] = 100
        elif kind == "round-ended-freezetime":
            for team in event["seriesState"]["games"][0]["teams"]:
                # No count is 0 in the full game, so a missing one that turns into 0 shows as a change.
                team["money"] = team["money"] or 50
                for player in team["players"]:
                    player["currentArmor"] = 25
                    player["currentHealth"] = 100
                    for item in player["inventory"]["items"]:
                        item["quantity"] = 1
                    # Invented ultimate points at barrier drop.
                    player["ultimatePoints"] = 4
        elif kind == "player-used-ability":
            event["actor"]["state"]["teamId"] = "blue"
            event["target"]["stateDelta"] = {"charges": -1}
        elif kind == "player-killed-player":
            event["actor"]["stateDelta"] = {"round": {"weaponKills": {"vandal": 1}}}
            event["target"]["stateDelta"] = {"game": {"alive": False}}
            event["seriesStateDelta"] = event.pop("seriesState")
    totals = [("blue", "kite", "Kite", 0, 1), ("red", "fern", "Fern", 1, 0)]
    end_report = {
        "games": [
            {
                "id": "ascent",
                "teams": [
                    {"id": team, "players": [{"id": player, "name": name, "kills": kills, "deaths": deaths}]}
                    for team, player, name, kills, deaths in totals
                ],
            }
        ]
    }
    series = {"type": "series", "id": "practice", "state": {}}
    game_ended = {
        "id": "practice-13",
        "type": "series-ended-game",
        "actor": series,
        "target": {"type": "game", "id": "ascent", "state": {}},
        "includesFullState": True,
        "seriesState": end_report,
    }
    feed.append({"occurredAt": "2026-01-01T12:01:50Z", "events": [game_ended]})
    casts = read_json(SAMPLE, CASTS)
    casts[0] |= {"charges_consumed": 1, "quality": "ok"}
    casts[0]["interpolated"]["view"] = {"x": 0.6, "y": 0.8}
    return {FEED: feed, CASTS: casts}


def invented_game(root: Path) -> Path:
    """A folder holding the invented game of `invented_records`, laid out as the local data folder is."""
    copy_sample(root)
    for name, value in invented_records().items():
        write_json(root, name, value)
    return root


def read_everything(root: Path, game: str = GAME) -> Iterator[tuple[str, Outcome]]:
    """Ask every route and every counting tool about the invented game in `root`."""
    library, work = root.parent / f"{root.name}-library", root.parent / f"{root.name}-work"
    # One client session for every read: a client outside `with` starts its event loop again for each request.
    with signed_in_client(root, library_dir=library, store_dir=work) as client:
        for method, path, body in READS:
            url = path.format(game=game)
            try:
                response = client.request(method, url, json=body)
            except Exception as error:  # A crash is an answer the coach never gets. Report it as one.
                yield f"{method} {url}", Outcome(500, f"{type(error).__name__}: {error}")
                continue
            try:
                payload = response.json()
            except ValueError:
                payload = response.text
            yield f"{method} {url}", Outcome(response.status_code, payload)
    yield from harness_reads(root, game)


def harness_reads(root: Path, game: str) -> Iterator[tuple[str, Outcome]]:
    try:
        source = CatalogGameSource(catalog(root))
    except Exception as error:
        yield "harness", Outcome(500, f"{type(error).__name__}: {error}")
        return
    pairs = tuple(step for step in HARNESS if step[1] == "ability_order")
    weapons = tuple(step for step in HARNESS if step[1] == "weapon_use")
    spikes = tuple(step for step in HARNESS if step[0] in {"attack", "defense"} or step[1] == "spike")
    comparisons = tuple(step for step in HARNESS if step[1] == "compare")
    yield from harness_question(
        source, game, tuple(step for step in HARNESS if step not in (*pairs, *weapons, *spikes, *comparisons))
    )
    # A fresh question keeps all the tools under the production tool-call limit.
    yield from harness_question(source, game, (*HARNESS[1:3], *pairs, *weapons), dependencies={"G", "R"})
    yield from harness_question(source, game, (HARNESS[1], *spikes), dependencies={"G", "attack", "defense"})
    attack = next(step for step in spikes if step[0] == "attack")
    yield from harness_question(source, game, (*HARNESS[1:3], attack, *comparisons), dependencies={"G", "R", "attack"})


def harness_question(source, game, steps, *, dependencies=()):
    runner = ToolRunner(source, game, "blue")
    step_names = {step for step, _, _ in steps}
    names: dict[str, str] = {}
    answers: dict[str, object] = {}
    for step, tool, arguments in steps:
        label = f"harness {tool} {step}"
        resolved = {
            key: names.get(value, value) if isinstance(value, str) else value for key, value in arguments.items()
        }
        if any(resolved.get(key) in step_names for key in ("game_set", "round_set", "first", "second")):
            if step not in dependencies:
                yield label, Outcome(424, "An earlier step it needs was refused.")
            continue
        try:
            result = runner.run(tool, **resolved)
        except ValueError as refusal:  # A tool refuses a request it can't answer, in words.
            if step not in dependencies:
                yield label, Outcome(422, str(refusal))
            continue
        except Exception as error:
            if step not in dependencies:
                yield label, Outcome(500, f"{type(error).__name__}: {error}")
            continue
        names[step] = result.name
        answers[step] = result.model_dump(mode="json")
        if step in dependencies:
            continue
        # A count is read with the round set and game set it names, so what they mark unknown counts for it too.
        sources = {
            source: answers[source]
            for source in ("G", arguments.get("round_set", "R"), arguments.get("first"), arguments.get("second"))
            if source != step and source in answers
        }
        yield label, Outcome(200, {"result": answers[step], **sources})
