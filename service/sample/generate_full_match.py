"""Write the invented full match: Cloud9 against Sentinels on Ascent, 22 rounds.

Every player handle, event, position, gun, credit, score and timestamp this script writes is invented. Nothing is read
from, sampled from or derived from GRID match data. The script builds the match from the shape the service's reader
accepts (the same shape as the invented practice drill next to it), the public map callouts in
`web/src/map/data/map-metadata.json` and a fixed random seed, so it writes the same files every time.

Run it from the repository root after changing it, then review the diff:

    uv run --locked --directory service python sample/generate_full_match.py

It writes its own collection in `full-match/`, beside the practice drill's: `val/showmatch.json` (the event feed),
`val/showmatch-casts.json` (the ability supplement) and the indexes `meta/games.csv` and `val/series.csv`. The service
reads both collections as the invented sample (`scouter/catalog.py`). The drill's files are left as they are.

How the match is made, in short:

- Players move along a hand-made route graph of Ascent (`NODES`, `EDGES`). Each edge is a polyline that was checked to
  stay on the floor of the public minimap picture, and each hold spot (`SPOTS`) is in plain sight of its node. A
  player's position is recorded at every corner of their route and whenever they hold or leave a spot, so the straight
  lines Replay draws between recorded places follow the corridors.
- Each round follows a plan from `ROUNDS`: who wins, how the round ends and where the attackers go. Fights happen
  between the closest opposing players in range, and only the outcome the plan asks for decides who falls.
- Credits follow the game's round rewards, a team buys a full, half or eco loadout from what it can afford, and
  survivors keep their guns. Abilities are bought, carried over by survivors and used at moments that suit them.
"""

from __future__ import annotations

import csv
import heapq
import json
import math
import random
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent / "full-match"
SEED = 20260824
SERIES_ID = "showmatch"
GAME_ID = "ascent"
FEED = "val/showmatch.json"
CASTS = "val/showmatch-casts.json"
EVENT = "Invented showmatch"
STAGE = "Full match"
START = datetime(2026, 8, 24, 18, 0, tzinfo=UTC)

BUY_SECONDS = 30
ROUND_SECONDS = 100
SPIKE_SECONDS = 45
PLANT_SECONDS = 4
DEFUSE_SECONDS = 7
BETWEEN_ROUNDS = 8
RUN = 520  # cm a second with a rifle out, a little under the game's knife run (675).
FIGHT_RANGE = 3000
FULL_HEALTH = 100  # Every player starts a round on full health, a rule of the game.
# How much health the winner of each fight loses, in turn. Invented, as the fights are.
FIGHT_DAMAGE = (34, 12, 61, 25, 48, 0, 77)

# --- Ascent route graph -------------------------------------------------------------------------------------------
# Game units (cm). Nodes sit at the public callouts. Edge points lie on the minimap floor (see the module docstring).
NODES = {
    "a_garden": (3750, -7530),
    "a_lobby": (4480, -3010),
    "a_main": (5320, -4740),
    "a_rafters": (6150, -8140),
    "a_site": (6150, -6630),
    "a_tree": (3980, -5960),
    "a_window": (4030, -8200),
    "a_wine": (7320, -4680),
    "attacker_spawn": (70, 60),
    "b_boathouse": (-4510, -7750),
    "b_lobby": (-1270, -1390),
    "b_main": (-1990, -5850),
    "b_site": (-2330, -7530),
    "defender_spawn": (2020, -9760),
    "mid_bottom": (1130, -5960),
    "mid_catwalk": (2300, -4120),
    "mid_courtyard": (1240, -4570),
    "mid_cubby": (3360, -5130),
    "mid_link": (-600, -4290),
    "mid_market": (1070, -7360),
    "mid_pizza": (1800, -7250),
    "mid_top": (2750, -2110),
}
EDGES = (
    ("a_garden", "a_tree", ((4090, -6970), (4140, -6240))),
    ("a_garden", "a_window", ((4030, -7640), (4090, -7690), (4140, -7750), (4140, -7970))),
    ("a_garden", "defender_spawn", ((3190, -7750), (3030, -9260))),
    ("a_lobby", "a_main", ((4420, -4460), (4760, -4680))),
    ("a_lobby", "attacker_spawn", ((3980, -2280), (3590, -2220), (3420, -1950), (3310, -770))),
    ("a_lobby", "mid_top", ((3980, -2280),)),
    ("a_main", "a_site", ((5930, -4850), (6100, -5130))),
    ("a_main", "a_wine", ((7160, -4740),)),
    ("a_rafters", "a_site", ()),
    ("a_rafters", "a_window", ()),
    ("a_rafters", "defender_spawn", ((4870, -8200), (4760, -8360), (4650, -9140), (4370, -9310), (2300, -9480))),
    ("a_site", "a_tree", ((4870, -5960),)),
    ("a_site", "a_wine", ((6210, -4900), (6380, -4790))),
    ("a_tree", "mid_cubby", ((3530, -5740), (3420, -5630), (3420, -5180))),
    ("attacker_spawn", "b_lobby", ()),
    ("attacker_spawn", "mid_top", ((3420, -880), (3310, -2000))),
    ("b_boathouse", "b_site", ((-4230, -7410), (-4120, -7300), (-3840, -7300))),
    ("b_lobby", "b_main", ((-1330, -3010), (-2610, -4620), (-2440, -5680), (-2160, -5850))),
    ("b_lobby", "mid_link", ((-1050, -4070), (-880, -4180))),
    ("b_main", "b_site", ((-1330, -6130), (-1210, -6300), (-1380, -6690))),
    ("b_main", "mid_market", ((-1330, -6130), (-1210, -6300), (-710, -7410), (-430, -7530), (1020, -7410))),
    ("b_site", "defender_spawn", ((-1210, -8640), (-1100, -8980), (-270, -9310), (1690, -9480))),
    ("b_site", "mid_market", ((70, -7530),)),
    ("defender_spawn", "mid_market", ((1910, -8640), (1190, -8080))),
    ("mid_bottom", "mid_courtyard", ((1190, -4620),)),
    ("mid_bottom", "mid_market", ()),
    ("mid_catwalk", "mid_courtyard", ()),
    ("mid_catwalk", "mid_cubby", ((2360, -5070),)),
    ("mid_catwalk", "mid_top", ((2360, -2280),)),
    ("mid_courtyard", "mid_cubby", ((2750, -5130),)),
    ("mid_courtyard", "mid_link", ((400, -4120), (-100, -4180))),
    ("mid_market", "mid_pizza", ()),
)
# Hold spots around each node, each in plain sight of its node.
SPOTS = {
    "a_garden": ((4200, -7530), (3310, -7530), (3980, -7190), (3980, -7580), (3530, -7580)),
    "a_lobby": ((4480, -3450), (4480, -2560), (4090, -3170), (4140, -2780), (4700, -3230)),
    "a_main": ((5760, -4740), (4870, -4740), (5540, -4570), (5090, -4570), (5540, -4790)),
    "a_rafters": ((6600, -8140), (6150, -7690), (5710, -8140), (6430, -7860), (5980, -7920)),
    "a_site": ((6600, -6630), (6150, -7080), (6150, -6190), (5710, -6630), (6430, -6910)),
    "a_tree": ((4420, -5960), (3530, -5960), (4200, -6190), (3750, -6190), (4200, -5800)),
    "a_window": ((4480, -8200), (4260, -8030), (3980, -8030), (4420, -8030), (4310, -8200)),
    "a_wine": ((6930, -4790), (7100, -4570), (7160, -4790)),
    "attacker_spawn": ((740, 60), (70, -610), (70, 730), (-600, 60), (520, -380)),
    "b_boathouse": ((-4510, -8200), (-4510, -7300), (-4280, -7970), (-4280, -7530), (-4670, -7970)),
    "b_lobby": ((-1270, -1830), (-1270, -940), (-930, -1110), (-1100, -1610), (-1160, -1160)),
    "b_main": ((-1550, -5850), (-2440, -5850), (-1770, -6070), (-2220, -6070), (-1770, -5800)),
    "b_site": ((-1880, -7530), (-2330, -7970), (-2330, -7080), (-2780, -7530), (-2050, -7800)),
    "defender_spawn": ((2020, -10430), (2020, -9090), (1350, -9760), (2580, -10090), (2580, -9420)),
    "mid_bottom": ((1580, -5960), (1130, -6410), (680, -5960), (1070, -5570), (1410, -5680)),
    "mid_catwalk": ((2300, -4570), (2300, -3680), (1860, -4120), (2020, -4400), (2020, -3840)),
    "mid_courtyard": ((1690, -4570), (1240, -5010), (1240, -4120), (800, -4570), (1520, -4850)),
    "mid_cubby": ((2920, -5130), (3590, -4790), (3190, -4790), (3590, -5180), (3140, -5180)),
    "mid_link": ((-150, -4290), (-990, -4180), (-320, -4010), (-380, -4460), (-380, -4230)),
    "mid_market": ((1520, -7360), (1070, -6910), (1190, -7750), (680, -7470), (1350, -7080)),
    "mid_pizza": ((1350, -7250), (1580, -7080), (1580, -7360), (1410, -7410), (1800, -7080)),
    "mid_top": ((3190, -2110), (2300, -2110), (2970, -2280), (2530, -2280), (2970, -2000)),
}

type Point = tuple[int, int]


def distance(a: Point, b: Point) -> float:
    return math.hypot(b[0] - a[0], b[1] - a[1])


def _adjacency() -> dict[str, list[tuple[str, list[Point], float]]]:
    graph: dict[str, list[tuple[str, list[Point], float]]] = {name: [] for name in NODES}
    for a, b, via in EDGES:
        forward = [*via, NODES[b]]
        backward = [*reversed(via), NODES[a]]
        length = sum(distance(p, q) for p, q in zip([NODES[a], *via], forward, strict=True))
        graph[a].append((b, forward, length))
        graph[b].append((a, backward, length))
    return graph


GRAPH = _adjacency()


def route(start: str, goal: str) -> list[Point]:
    """The points along the shortest way from one node to another, without the start node."""
    if start == goal:
        return []
    queue = [(0.0, start, [])]
    seen = set()
    while queue:
        cost, node, points = heapq.heappop(queue)
        if node == goal:
            return points
        if node in seen:
            continue
        seen.add(node)
        for other, line, length in GRAPH[node]:
            if other not in seen:
                heapq.heappush(queue, (cost + length, other, points + line))
    raise ValueError(f"No way from {start} to {goal}")


def route_length(start: str, goal: str) -> float:
    points = [NODES[start], *route(start, goal)]
    return sum(distance(p, q) for p, q in zip(points, points[1:], strict=False))


# --- Teams, agents and the shop ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class AbilitySpec:
    id: str
    slot: str  # "C", "Q", "E" (signature, one free charge a round) or "X" (ultimate)
    most: int  # charges a player can hold, or the ultimate points it needs
    cost: int = 0


AGENTS = {
    "Jett": (
        AbilitySpec("cloudburst", "C", 2, 200),
        AbilitySpec("updraft", "Q", 1, 150),
        AbilitySpec("tailwind", "E", 1),
        AbilitySpec("blade-storm", "X", 8),
    ),
    "Omen": (
        AbilitySpec("shrouded-step", "C", 1, 100),
        AbilitySpec("paranoia", "Q", 1, 300),
        AbilitySpec("dark-cover", "E", 2, 150),
        AbilitySpec("from-the-shadows", "X", 7),
    ),
    "Sova": (
        AbilitySpec("owl-drone", "C", 1, 400),
        AbilitySpec("shock-bolt", "Q", 2, 150),
        AbilitySpec("recon-bolt", "E", 1),
        AbilitySpec("hunters-fury", "X", 8),
    ),
    "Killjoy": (
        AbilitySpec("nanoswarm", "C", 2, 200),
        AbilitySpec("alarmbot", "Q", 1, 200),
        AbilitySpec("turret", "E", 1),
        AbilitySpec("lockdown", "X", 9),
    ),
    "KAY/O": (
        AbilitySpec("frag-ment", "C", 1, 200),
        AbilitySpec("flash-drive", "Q", 2, 250),
        AbilitySpec("zero-point", "E", 1),
        AbilitySpec("null-cmd", "X", 8),
    ),
    "Cypher": (
        AbilitySpec("trapwire", "C", 2, 200),
        AbilitySpec("cyber-cage", "Q", 2, 100),
        AbilitySpec("spycam", "E", 1),
        AbilitySpec("neural-theft", "X", 6),
    ),
    "Viper": (
        AbilitySpec("snake-bite", "C", 2, 300),
        AbilitySpec("poison-cloud", "Q", 1, 200),
        AbilitySpec("toxic-screen", "E", 1),
        AbilitySpec("vipers-pit", "X", 9),
    ),
    "Fade": (
        AbilitySpec("prowler", "C", 2, 250),
        AbilitySpec("seize", "Q", 1, 200),
        AbilitySpec("haunt", "E", 1),
        AbilitySpec("nightfall", "X", 8),
    ),
    "Breach": (
        AbilitySpec("aftershock", "C", 1, 200),
        AbilitySpec("flashpoint", "Q", 2, 250),
        AbilitySpec("fault-line", "E", 1),
        AbilitySpec("rolling-thunder", "X", 8),
    ),
    "Raze": (
        AbilitySpec("boom-bot", "C", 1, 300),
        AbilitySpec("blast-pack", "Q", 2, 200),
        AbilitySpec("paint-shells", "E", 1),
        AbilitySpec("showstopper", "X", 8),
    ),
}

GUNS = {
    "classic": ("Classic", 0),
    "frenzy": ("Frenzy", 450),
    "ghost": ("Ghost", 500),
    "sheriff": ("Sheriff", 800),
    "spectre": ("Spectre", 1600),
    "bulldog": ("Bulldog", 2050),
    "marshal": ("Marshal", 950),
    "vandal": ("Vandal", 2900),
    "phantom": ("Phantom", 2900),
    "operator": ("Operator", 4700),
}
SIDEARMS = {"classic", "frenzy", "ghost", "sheriff"}
ARMOR = {0: 0, 25: 400, 50: 1000}

# Team ids and names are as on the drill: Cloud9 is the same team, so its games line up in My team. Handles are
# invented. The agents are the two compositions on the prototype's boards. Each player's defense post (by their place
# in the list) and rifle are part of how the invented team plays.
TEAMS = (
    (
        "blue",
        "Cloud9",
        (
            ("tamsin", "Tamsin", "Cypher", "phantom"),
            ("quill", "Quill", "Fade", "vandal"),
            ("marlo", "Marlo", "Viper", "phantom"),
            ("kite", "Kite", "Raze", "vandal"),
            ("orrin", "Orrin", "Breach", "vandal"),
        ),
    ),
    (
        "sentinels",
        "Sentinels",
        (
            ("baxley", "Baxley", "Sova", "vandal"),
            ("pell", "Pell", "Jett", "vandal"),
            ("wrenna", "Wrenna", "Omen", "phantom"),
            ("juno", "Juno", "Killjoy", "phantom"),
            ("solace", "Solace", "KAY/O", "vandal"),
        ),
    ),
)
# Who buys the Operator on a full buy when they can afford it.
SNIPERS = {"tamsin", "pell"}
# Defense posts in team order: A anchor, A second, mid, B anchor, B second.
DEFENSE_POSTS = {
    "blue": ("a_site", "a_rafters", "mid_market", "b_site", "b_boathouse"),
    "sentinels": ("a_site", "a_tree", "mid_bottom", "b_site", "b_boathouse"),
}
WATCHES = {
    "a_site": "a_main",
    "a_rafters": "a_main",
    "a_tree": "mid_cubby",
    "a_garden": "a_tree",
    "mid_market": "mid_courtyard",
    "mid_bottom": "mid_courtyard",
    "mid_pizza": "mid_bottom",
    "b_site": "b_main",
    "b_boathouse": "b_main",
}

# --- The rounds --------------------------------------------------------------------------------------------------
# (winning team, how it ended, the attackers' plan). Cloud9 attacks in rounds 1 to 12 and defends in 13 to 22.
# Plans: "A" and "B" hit a site through its main, "A split" and "B split" send two players through mid, "default"
# spreads out and never commits to a site.
ROUNDS = (
    ("sentinels", "elimination", "B"),
    ("sentinels", "elimination", "A"),
    ("blue", "explosion", "A"),
    ("blue", "elimination", "B split"),
    ("sentinels", "defuse", "A"),
    ("blue", "explosion", "B"),
    ("sentinels", "elimination", "A split"),
    ("blue", "elimination", "B split"),
    ("sentinels", "defuse", "B"),
    ("sentinels", "timeExpired", "default"),
    ("blue", "explosion", "A"),
    ("sentinels", "elimination", "B"),
    ("blue", "elimination", "A"),
    ("blue", "elimination", "B"),
    ("blue", "defuse", "A split"),
    ("sentinels", "explosion", "B"),
    ("blue", "elimination", "A"),
    ("blue", "timeExpired", "default"),
    ("sentinels", "elimination", "B split"),
    ("blue", "defuse", "B"),
    ("blue", "elimination", "A"),
    ("blue", "elimination", "B"),
)
HALF = 12

SITES = {
    "A": {"site": "a_site", "stage": "a_lobby", "entry": "a_main", "split": ("mid_top", "mid_catwalk", "a_tree")},
    "B": {"site": "b_site", "stage": "b_lobby", "entry": "b_main", "split": ("mid_top", "mid_courtyard", "mid_market")},
}


@dataclass
class Player:
    id: str
    name: str
    agent: str
    team: str
    rifle: str
    money: int = 800
    main: str | None = None
    sidearm: str = "classic"
    armor: int = 0
    charges: dict[str, int] = field(default_factory=dict)
    ult_points: int = 0
    health: int = FULL_HEALTH

    @property
    def abilities(self) -> tuple[AbilitySpec, ...]:
        return AGENTS[self.agent]

    @property
    def ult(self) -> AbilitySpec:
        return self.abilities[-1]

    def gain_ult_point(self) -> None:
        """One ultimate point, up to what the ultimate needs: points stop there until it is used, as in the game."""
        self.ult_points = min(self.ult_points + 1, self.ult.most)

    def loadout_value(self) -> int:
        value = GUNS[self.sidearm][1] + ARMOR[self.armor]
        return value + (GUNS[self.main][1] if self.main else 0)

    def items(self) -> list[dict]:
        guns = [self.main, self.sidearm] if self.main else [self.sidearm]
        return [{"id": gun, "name": GUNS[gun][0]} for gun in guns]

    def ability_list(self) -> list[dict]:
        listed = []
        for spec in self.abilities:
            if spec.slot == "X":
                ready = self.ult_points >= spec.most
                listed.append({"id": spec.id, "charges": 1 if ready else 0, "ready": ready})
            else:
                listed.append({"id": spec.id, "charges": self.charges.get(spec.id, 0)})
        return listed

    def report(self, position: Point, *, full: bool) -> dict:
        report = {"id": self.id, "position": {"x": position[0], "y": position[1]}}
        if full:
            report |= {
                "name": self.name,
                "character": {"name": self.agent},
                "alive": True,
                "money": self.money,
                "loadoutValue": self.loadout_value(),
                "currentArmor": self.armor,
                "ultimatePoints": self.ult_points,
                "currentHealth": self.health,
                "abilities": self.ability_list(),
                "inventory": {"items": self.items()},
            }
        return report


def off_line(point: Point, a: Point, b: Point) -> float:
    """How far a point is from the straight line between two others."""
    length = distance(a, b)
    if length < 1:
        return distance(point, a)
    return abs((b[0] - a[0]) * (a[1] - point[1]) - (a[0] - point[0]) * (b[1] - a[1])) / length


def straightened(start: Point, points: list[Point]) -> list[Point]:
    """Leave out a corner that is all but on the straight line past it, so fewer places are recorded."""
    kept: list[Point] = []
    previous = start
    for index, point in enumerate(points):
        following = points[index + 1] if index + 1 < len(points) else None
        if following is not None and point != previous and off_line(point, previous, following) < 40:
            continue
        kept.append(point)
        previous = point
    return kept


def second_up(seconds: float) -> float:
    """Up to the next whole second, so a recorded move is never faster than the speed it was planned at."""
    return float(math.ceil(seconds - 1e-9))


class Track:
    """Where a player is over a round: the places recorded for them, joined by straight lines."""

    def __init__(self, at: float, position: Point, node: str):
        self.keys: list[tuple[float, Point]] = [(at, position)]
        self.node = node
        self.died: float | None = None

    @property
    def last(self) -> tuple[float, Point]:
        return self.keys[-1]

    def at(self, moment: float) -> Point:
        keys = self.keys
        if moment <= keys[0][0]:
            return keys[0][1]
        for (t0, p0), (t1, p1) in zip(keys, keys[1:], strict=False):
            if t0 <= moment <= t1:
                if t1 == t0:
                    return p1
                share = (moment - t0) / (t1 - t0)
                return (round(p0[0] + (p1[0] - p0[0]) * share), round(p0[1] + (p1[1] - p0[1]) * share))
        return keys[-1][1]

    def hold_until(self, moment: float) -> None:
        last_time, last_place = self.last
        if moment > last_time:
            self.keys.append((moment, last_place))

    def walk(self, points: list[Point], start: float, speed: float = RUN) -> float:
        self.hold_until(start)
        moment, place = self.last
        for point in straightened(place, points):
            if point == place:
                continue
            moment = second_up(moment + distance(place, point) / speed)
            self.keys.append((moment, point))
            place = point
        return moment

    def go(self, node: str, start: float, spot: Point | None = None, speed: float = RUN) -> float:
        """Walk to a node, and on to one of its spots, from the node or spot where the player is."""
        # A spot is in plain sight of its node, not always of the node's other spots, so every way goes by the node.
        points = [NODES[self.node]] if self.last[1] != NODES[self.node] else []
        points += route(self.node, node)
        if spot is not None:
            points.append(spot)
        self.node = node
        return self.walk(points, start, speed)

    def die(self, moment: float) -> Point:
        place = self.at(moment)
        self.keys = [key for key in self.keys if key[0] < moment] + [(moment, place)]
        self.died = moment
        return place

    def alive(self, moment: float) -> bool:
        return self.died is None or moment < self.died


# --- Writing events ----------------------------------------------------------------------------------------------


def iso(seconds: float) -> str:
    moment = START + timedelta(seconds=seconds)
    text = moment.strftime("%Y-%m-%dT%H:%M:%S")
    millis = round((seconds - math.floor(seconds)) * 1000)
    return f"{text}.{millis:03d}Z" if millis else f"{text}Z"


class Feed:
    def __init__(self):
        self.events: list[tuple[float, int, int, dict]] = []
        self.casts: list[dict] = []
        self.count = 0

    def add(self, moment: float, order: int, kind: str, actor: dict, target: dict, **extra) -> str:
        self.count += 1
        event_id = f"{SERIES_ID}-{self.count}"
        event = {"id": event_id, "type": kind, "actor": actor, "target": target, "includesFullState": False}
        event |= extra
        self.events.append((moment, order, self.count, event))
        return event_id

    def envelopes(self) -> list[dict]:
        grouped: dict[float, list[dict]] = {}
        for moment, _, _, event in sorted(self.events, key=lambda item: item[:3]):
            grouped.setdefault(moment, []).append(event)
        return [{"occurredAt": iso(moment), "events": events} for moment, events in grouped.items()]


def game_state(teams: list[dict], **extra) -> dict:
    return {"games": [{"id": GAME_ID, "teams": teams, **extra}]}


def player_ref(player: Player, position: Point | None = None) -> dict:
    if position is None:
        return {"type": "player", "id": player.id}
    return {"type": "player", "id": player.id, "state": {"game": {"position": {"x": position[0], "y": position[1]}}}}


SPIKE = {"type": "item", "id": "spike", "state": {}}


def spike_holder(player: Player, position: Point | None = None, *, holds: bool) -> dict:
    """A player picking up or dropping the spike. As in the real feed, the record lists only the spike, not their
    guns."""
    record = player_ref(player, position)
    game = record.setdefault("state", {}).setdefault("game", {})
    game["inventory"] = {"items": [{"id": "spike", "name": "Spike"}] if holds else []}
    return record


def changes(players: list[tuple[Player, dict]]) -> dict:
    """A report of the players that changed, by team."""
    teams: dict[str, list[dict]] = {}
    for player, report in players:
        teams.setdefault(player.team, []).append({"id": player.id} | report)
    return game_state([{"id": team, "players": reports} for team, reports in teams.items()])


def position(point: Point) -> dict:
    return {"x": point[0], "y": point[1]}


# --- Buying ------------------------------------------------------------------------------------------------------


def buy_abilities(player: Player, budget: int) -> None:
    for spec in sorted(player.abilities, key=lambda spec: spec.cost):
        if spec.slot in ("E", "X") and spec.cost == 0:
            continue
        while player.charges.get(spec.id, 0) < spec.most and spec.cost <= min(budget, player.money):
            player.charges[spec.id] = player.charges.get(spec.id, 0) + 1
            player.money -= spec.cost
            budget -= spec.cost


def buy(team: list[Player], number: int, rng: random.Random) -> None:
    for player in team:
        signature = next(spec for spec in player.abilities if spec.slot == "E")
        player.charges[signature.id] = max(player.charges.get(signature.id, 0), 1)
    if number in (1, HALF + 1):
        for player in team:
            choice = rng.choice(("ghost", "sheriff", "armor", "frenzy"))
            if choice == "armor":
                player.armor, player.money = 25, player.money - ARMOR[25]
            else:
                player.sidearm, player.money = choice, player.money - GUNS[choice][1]
            buy_abilities(player, player.money)
        return

    def full_cost(player: Player) -> int:
        gun = 0 if player.main in ("vandal", "phantom", "operator") else GUNS[player.rifle][1]
        return gun + (0 if player.armor == 50 else ARMOR[50])

    needs = {player.id: full_cost(player) for player in team}
    if sum(player.money for player in team) >= sum(needs.values()):
        # A full buy. Players with credits to spare buy for teammates who are short, as teams do.
        for player in sorted(team, key=lambda player: player.money):
            while player.money < needs[player.id]:
                donor = max((other for other in team if other is not player), key=lambda o: o.money - needs[o.id])
                spare = donor.money - needs[donor.id]
                if spare <= 0:
                    break
                given = min(spare, needs[player.id] - player.money)
                donor.money -= given
                player.money += given
        for player in team:
            if player.main not in ("vandal", "phantom", "operator"):
                spare = player.money - needs[player.id]
                gun = "operator" if player.id in SNIPERS and spare >= 1800 else player.rifle
                player.main, player.money = gun, player.money - GUNS[gun][1]
            if player.armor < 50:
                player.armor, player.money = 50, player.money - ARMOR[50]
            buy_abilities(player, player.money)
    elif sum(player.money for player in team) >= 5 * 2400:
        for player in team:
            if player.main is None and player.money >= 1600:
                gun = rng.choice(("spectre", "spectre", "bulldog", "marshal"))
                if GUNS[gun][1] <= player.money:
                    player.main, player.money = gun, player.money - GUNS[gun][1]
            if player.armor < 25 and player.money >= ARMOR[25]:
                player.armor, player.money = 25, player.money - ARMOR[25]
            buy_abilities(player, player.money // 2)
    else:
        # An eco: save for the next round, with a pistol for the richest.
        for player in sorted(team, key=lambda player: -player.money)[:2]:
            if player.main is None and player.sidearm == "classic" and player.money >= 2400:
                player.sidearm, player.money = "sheriff", player.money - GUNS["sheriff"][1]
        for player in team:
            buy_abilities(player, 200)


# --- One round ---------------------------------------------------------------------------------------------------


@dataclass
class RoundPlan:
    number: int
    winner: str
    ending: str
    plan: str
    attack: str
    defense: str


def death_order(rng: random.Random, plan: RoundPlan) -> tuple[list[str], int]:
    """Which team loses a player at each kill, and how many of those kills come before the plant."""
    attack, defense, ending = plan.attack, plan.defense, plan.ending
    if ending == "elimination" and plan.winner == attack:
        others = [attack] * rng.randint(0, 3)
        losers = [defense] * 5
    elif ending == "elimination":
        others = [defense] * rng.randint(0, 3)
        losers = [attack] * 5
    elif ending == "explosion":
        others = [attack] * rng.randint(1, 3)
        losers = [defense] * rng.randint(2, 4)
    elif ending == "defuse":
        others = [defense] * rng.randint(1, 3)
        losers = [attack] * 5
    else:
        others = [defense] * rng.randint(0, 2)
        losers = [attack] * rng.randint(1, 3)
    order = others + losers[:-1]
    rng.shuffle(order)
    order.append(losers[-1])
    planted = ending in ("explosion", "defuse") or (
        ending == "elimination" and plan.winner == attack and rng.random() < 0.5
    )
    before_plant = rng.randint(1, min(3, len(order) - 1)) if planted else len(order)
    if ending == "defuse":
        # The attackers who fall before the plant leave the planter standing.
        while order[:before_plant].count(attack) > 3:
            before_plant -= 1
    return order, before_plant


def play_round(feed: Feed, rng: random.Random, plan: RoundPlan, players: dict[str, Player], start: float):
    attackers = [p for p in players.values() if p.team == plan.attack]
    defenders = [p for p in players.values() if p.team == plan.defense]
    side = {plan.attack: "attacker", plan.defense: "defender"}
    round_ref = {"type": "round", "id": f"round-{plan.number}", "state": {"sequenceNumber": plan.number}}
    game_ref = {"type": "game", "id": GAME_ID}
    for player in players.values():
        player.health = FULL_HEALTH

    # Spawn spots.
    tracks: dict[str, Track] = {}
    for spawn, team in (("attacker_spawn", attackers), ("defender_spawn", defenders)):
        for player, spot in zip(team, rng.sample(SPOTS[spawn], 5), strict=True):
            tracks[player.id] = Track(start, spot, spawn)

    def full_report(*, buy_done: bool) -> dict:
        teams = []
        for team_id in (plan.attack, plan.defense):
            team = [p for p in players.values() if p.team == team_id]
            report = {"id": team_id, "side": side[team_id], "players": [], "money": sum(p.money for p in team)}
            if buy_done:
                report["loadoutValue"] = sum(p.loadout_value() for p in team)
            report["players"] = [p.report(tracks[p.id].at(start), full=True) for p in team]
            teams.append(report)
        return game_state(teams)

    feed.add(
        start,
        0,
        "game-started-round",
        game_ref,
        round_ref,
        includesFullState=True,
        seriesState=full_report(buy_done=False),
    )
    carrier = rng.choice(attackers)
    feed.add(start + 1, 1, "player-pickedUp-item", spike_holder(carrier, holds=True), SPIKE)
    buy(attackers, plan.number, rng)
    buy(defenders, plan.number, rng)
    drop = start + BUY_SECONDS
    feed.add(
        drop,
        0,
        "round-ended-freezetime",
        {"type": "round", "id": f"round-{plan.number}", "state": {"sequenceNumber": plan.number}},
        {"type": "freezetime", "id": "buy", "state": {}},
        includesFullState=True,
        seriesState=full_report(buy_done=True),
    )

    # Defenders take their posts. The mid player sometimes plays a little deeper.
    posts: dict[str, str] = {}
    settled: dict[str, float] = {}
    for player, post in zip(defenders, DEFENSE_POSTS[plan.defense], strict=True):
        if post.startswith("mid") and rng.random() < 0.35:
            post = "mid_pizza"
        posts[player.id] = post
        settled[player.id] = tracks[player.id].go(post, drop + rng.choice((0, 0.5, 1, 1.5)), rng.choice(SPOTS[post]))

    # Attackers stage.
    site_key = plan.plan[0] if plan.plan != "default" else rng.choice("AB")
    site = SITES[site_key]
    split = plan.plan.endswith("split")
    groups: dict[str, list[Player]] = {"main": [], "mid": []}
    order = attackers[:]
    rng.shuffle(order)
    if plan.plan == "default":
        stages = ["a_lobby", "a_lobby", "mid_top", "b_lobby", "b_lobby"]
    else:
        stages = [site["stage"]] * 5
        if split:
            stages[3:] = ["mid_top", "mid_top"]
    if carrier in order and order.index(carrier) >= (3 if split else 5):
        order.remove(carrier)
        order.insert(0, carrier)
    stage_spots = {}
    used: dict[str, list[Point]] = {}
    for player, stage in zip(order, stages, strict=True):
        free = [spot for spot in SPOTS[stage] if spot not in used.setdefault(stage, [])]
        spot = rng.choice(free)
        used[stage].append(spot)
        stage_spots[player.id] = stage
        groups["mid" if stage == "mid_top" and plan.plan != "default" else "main"].append(player)
        settled[player.id] = tracks[player.id].go(stage, drop + rng.choice((0, 0.5, 1, 1.5, 2)), spot)

    # The attack.
    execute = drop + rng.randint(32, 48)
    contact = None
    site_spots = list(SPOTS[site["site"]])
    rng.shuffle(site_spots)
    # Attackers take the spots no defender holds first, so two players stand on one spot only when the site is full.
    held = {tracks[player.id].last[1] for player in defenders}
    site_spots.sort(key=lambda spot: spot in held)
    arrivals: dict[str, float] = {}
    if plan.plan == "default":
        # Lurk, then lean on mid and B main late without committing.
        for player in order:
            stage = stage_spots[player.id]
            if stage == "mid_top":
                end = tracks[player.id].go("mid_courtyard", drop + 52, rng.choice(SPOTS["mid_courtyard"]), 300)
            elif stage == "b_lobby":
                end = tracks[player.id].go("b_main", drop + rng.choice((58, 59, 60)), rng.choice(SPOTS["b_main"]), 300)
            else:
                end = tracks[player.id].go("a_main", drop + rng.choice((60, 61, 62)), rng.choice(SPOTS["a_main"]), 300)
            arrivals[player.id] = end
        contact = drop + 56
    else:
        entered = []
        for index, player in enumerate(groups["main"]):
            entered.append(tracks[player.id].go(site["entry"], execute + index * 0.5))
            arrivals[player.id] = tracks[player.id].go(site["site"], tracks[player.id].last[0] + 1, site_spots[index])
        contact = min(entered)
        for index, player in enumerate(groups["mid"]):
            _, second, last = site["split"]
            tracks[player.id].go(second, execute - 6 + index)
            tracks[player.id].go(last, tracks[player.id].last[0] + 2)
            arrivals[player.id] = tracks[player.id].go(site["site"], contact + 2, site_spots[3 + index])

    # Defenders away from the hit site rotate towards it and wait one step short of it.
    hit = site["site"]
    for player in defenders:
        post = posts[player.id]
        if post == hit or route_length(post, hit) < 1600:
            continue
        way = route(post, hit)
        stops = sorted((way.index(NODES[name]), name) for name in NODES if NODES[name] in way and name != hit)
        stops = [name for _, name in stops]
        wait_at = stops[-1] if stops else post
        if wait_at != post and plan.plan != "default":
            tracks[player.id].go(wait_at, execute + rng.choice((2, 2.5, 3, 4)), rng.choice(SPOTS[wait_at]))

    deaths, before_plant = death_order(rng, plan)
    planter = carrier
    kills: list[tuple[float, Player, Player]] = []

    def alive(team: list[Player], moment: float) -> list[Player]:
        return [p for p in team if tracks[p.id].alive(moment)]

    def fight(moment: float, losing: str, protected: set[str]) -> tuple[float, Player, Player]:
        losers = attackers if losing == plan.attack else defenders
        winners = defenders if losing == plan.attack else attackers
        hunted = False
        for _ in range(80):
            pairs = [
                (distance(tracks[a.id].at(moment), tracks[b.id].at(moment)), a.id, b.id, a, b)
                for a in alive(losers, moment)
                if a.id not in protected
                for b in alive(winners, moment)
            ]
            if not pairs:
                raise ValueError(f"Round {plan.number}: nobody is left to fight")
            near = sorted(pair[:3] + pair[3:] for pair in pairs if pair[0] <= FIGHT_RANGE)
            if near:
                # A fight is across some distance. Two players on one spot fight only when nobody else is in reach.
                apart = [pair for pair in near if pair[0] >= 400] or near
                _, _, _, victim, killer = rng.choice(apart[:2])
                return moment, victim, killer
            if not hunted:
                # Nobody is in reach: the closest player who stands still goes to find the closest opponent who does.
                resting = [
                    (route_length(tracks[b.id].node, tracks[a.id].node), a.id, b.id, a, b)
                    for _, _, _, a, b in pairs
                    if tracks[a.id].last[0] <= moment and tracks[b.id].last[0] <= moment
                ]
                if resting:
                    _, _, _, target, hunter = min(resting, key=lambda pair: pair[:3])
                    tracks[hunter.id].go(tracks[target.id].node, moment)
                    hunted = True
            moment += 0.5
        _, _, _, victim, killer = min(pairs, key=lambda pair: pair[:3])
        return moment, victim, killer

    def kill(moment: float, victim: Player, killer: Player) -> None:
        place = tracks[victim.id].die(moment)
        kills.append((moment, victim, killer))
        killer.money += 200
        killer.gain_ult_point()
        victim.gain_ult_point()
        # The winner of a fight is hurt too, by an invented amount that never kills them.
        killer.health = max(1, killer.health - FIGHT_DAMAGE[len(kills) % len(FIGHT_DAMAGE)])
        victim.health = 0
        killer_place = tracks[killer.id].at(moment)
        feed.add(
            moment,
            4,
            "player-killed-player",
            player_ref(killer) | {"stateDelta": {"round": {"weaponKills": {killer.main or killer.sidearm: 1}}}},
            player_ref(victim),
            seriesState=changes(
                [
                    (victim, {"position": position(place), "alive": False, "currentHealth": 0}),
                    (killer, {"position": position(killer_place), "currentHealth": killer.health}),
                ]
            ),
        )
        if victim is carrier and planted_at is None:
            feed.add(moment, 5, "player-dropped-item", spike_holder(victim, place, holds=False), SPIKE)

    planted_at = None
    plant_place = None
    moment = contact + rng.choice((0.5, 1, 1.5))
    if plan.plan == "default":
        moment = drop + rng.randint(44, 60)
    for losing in deaths[:before_plant]:
        protected = {planter.id} if before_plant < len(deaths) else set()
        moment, victim, killer = fight(moment, losing, protected)
        kill(moment, victim, killer)
        moment += rng.choice((1, 1.5, 2, 2.5, 3, 4))
        if plan.plan == "default":
            moment += rng.choice((4, 6, 8))

    if before_plant < len(deaths):
        planted_at = max(arrivals[planter.id] + PLANT_SECONDS, moment)
        tracks[planter.id].hold_until(planted_at)
        plant_place = tracks[planter.id].at(planted_at)
        feed.add(
            planted_at,
            5,
            "player-completed-plantBomb",
            player_ref(planter, plant_place),
            {"type": "plantBomb", "id": "plant", "state": {}},
        )
        planter.gain_ult_point()
        # Attackers spread out to hold the planted spike, and the rotating defenders come back for it.
        spots = [spot for spot in SPOTS[hit] if spot != plant_place]
        for player in alive(attackers, planted_at):
            if player is not planter and tracks[player.id].node == hit:
                tracks[player.id].go(hit, max(planted_at, tracks[player.id].last[0]) + 0.5, rng.choice(spots), 300)
        retake = planted_at + rng.choice((6, 8, 10))
        for player in alive(defenders, planted_at):
            if tracks[player.id].node != hit:
                start_retake = max(retake, tracks[player.id].last[0]) + rng.choice((0, 0.5, 1))
                tracks[player.id].go(hit, start_retake, rng.choice(SPOTS[hit]))
        moment = retake + 2
    else:
        retake = None
        if plan.plan != "default":
            push = moment + rng.choice((2, 4, 6))
            for player in alive(defenders, moment):
                if tracks[player.id].node != hit:
                    tracks[player.id].go(hit, max(push, tracks[player.id].last[0]), rng.choice(SPOTS[hit]))

    for losing in deaths[before_plant:]:
        moment, victim, killer = fight(moment, losing, set())
        kill(moment, victim, killer)
        moment += rng.choice((1, 1.5, 2, 3, 4))

    # How the round ends.
    last_kill = kills[-1][0] if kills else drop
    if plan.ending == "explosion":
        end = planted_at + SPIKE_SECONDS
        feed.add(
            end,
            6,
            "player-completed-explodeBomb",
            player_ref(planter, plant_place),
            {"type": "explodeBomb", "id": "explode", "state": {}},
        )
    elif plan.ending == "defuse":
        standing = alive(defenders, last_kill)
        defuser = min(standing, key=lambda p: distance(tracks[p.id].at(last_kill), plant_place))
        track = tracks[defuser.id]
        track.go(hit, max(last_kill, track.last[0]) + 0.5, plant_place)
        end = track.last[0] + DEFUSE_SECONDS
        if end > planted_at + SPIKE_SECONDS:
            raise ValueError(f"Round {plan.number}: the defuse would finish after the spike goes off")
        track.hold_until(end)
        feed.add(
            end,
            6,
            "player-completed-defuseBomb",
            player_ref(defuser, plant_place),
            {"type": "defuseBomb", "id": "defuse", "state": {}},
        )
        defuser.gain_ult_point()
    elif plan.ending == "timeExpired":
        end = drop + ROUND_SECONDS
        if last_kill >= end:
            raise ValueError(f"Round {plan.number}: a kill comes after the time ran out")
    else:
        end = last_kill + 1

    # Every recorded place before the end, apart from the spawn, as a report of the players who moved at that moment.
    moved: dict[float, list[tuple[Player, dict]]] = {}
    for player in players.values():
        for moment_, place in tracks[player.id].keys[1:]:
            if drop < moment_ < end and moment_ != tracks[player.id].died:
                moved.setdefault(moment_, []).append((player, {"position": position(place)}))
    for moment_, reports in moved.items():
        feed.add(
            moment_,
            2,
            "game-updated-players",
            game_ref,
            {"type": "players", "id": "positions"},
            seriesStateDelta=changes(reports),
        )

    if kills and kills[-1][0] > end:
        raise ValueError(f"Round {plan.number}: a kill comes after the round ended")
    if planted_at is None and end > drop + ROUND_SECONDS:
        raise ValueError(f"Round {plan.number}: the round runs past its time without a plant")
    moments = {"execute": execute, "contact": contact, "plant": planted_at, "retake": retake}
    use_abilities(feed, rng, plan, players, tracks, posts, settled, moments, hit, drop, end)
    return kills, planted_at, end


# --- Abilities ---------------------------------------------------------------------------------------------------
# When each agent uses what, as (ability, moment name, offset in seconds). Moments: "arrive" (reached the post or
# stage), "execute", "contact", "plant", "retake". A use only happens while the player is alive and has a charge.
ATTACK_USES = {
    "Sova": (("recon-bolt", "execute", -4), ("owl-drone", "execute", 2), ("shock-bolt", "plant", 5)),
    "Omen": (("dark-cover", "execute", -2), ("dark-cover", "execute", -1), ("paranoia", "contact", -1)),
    "KAY/O": (("zero-point", "execute", -6), ("flash-drive", "contact", -1), ("flash-drive", "contact", 3)),
    "Jett": (("cloudburst", "contact", 0), ("updraft", "contact", 1), ("tailwind", "contact", 3)),
    "Killjoy": (("alarmbot", "arrive", 2), ("turret", "arrive", 3), ("nanoswarm", "plant", 2)),
    "Cypher": (("trapwire", "arrive", 2), ("spycam", "arrive", 4), ("cyber-cage", "contact", -1)),
    "Viper": (("toxic-screen", "execute", -3), ("poison-cloud", "execute", -3), ("snake-bite", "plant", 6)),
    "Fade": (("haunt", "execute", -3), ("prowler", "contact", -1), ("seize", "contact", 1)),
    "Breach": (("fault-line", "contact", -2), ("flashpoint", "contact", -1), ("aftershock", "contact", 4)),
    "Raze": (("boom-bot", "contact", -2), ("blast-pack", "contact", 1), ("paint-shells", "contact", 3)),
}
DEFENSE_USES = {
    "Sova": (("recon-bolt", "arrive", 12), ("owl-drone", "retake", -3), ("shock-bolt", "retake", -1)),
    "Omen": (("dark-cover", "contact", 0), ("paranoia", "contact", 1), ("shrouded-step", "execute", 3)),
    "KAY/O": (("zero-point", "arrive", 6), ("frag-ment", "contact", 1), ("flash-drive", "retake", -1)),
    "Jett": (("cloudburst", "contact", 0), ("updraft", "contact", 1), ("tailwind", "contact", 3)),
    "Killjoy": (("turret", "arrive", 2), ("alarmbot", "arrive", 3), ("nanoswarm", "arrive", 5)),
    "Cypher": (
        ("trapwire", "arrive", 2),
        ("trapwire", "arrive", 4),
        ("spycam", "arrive", 6),
        ("cyber-cage", "contact", 1),
    ),
    "Viper": (("toxic-screen", "arrive", 3), ("poison-cloud", "arrive", 4), ("snake-bite", "contact", 1)),
    "Fade": (("haunt", "contact", -1), ("prowler", "retake", -2), ("seize", "contact", 2)),
    "Breach": (("aftershock", "contact", 3), ("fault-line", "retake", -2), ("flashpoint", "retake", -1)),
    "Raze": (("boom-bot", "contact", 0), ("paint-shells", "contact", 2), ("blast-pack", "retake", 0)),
}


# Abilities turned on again later in the round, after their first use (ability, moment name, offset). They use no
# charge. Viper's Poison Cloud goes back on for the retake, so Replay's fuel estimate has a second use to show.
REACTIVATIONS = {"Viper": (("poison-cloud", "retake", 1),)}
# Abilities whose charge comes back a while after it was used, in seconds, as on the rules file's patch for this match
# (`scouter/ability_rules.json`). The feed records each charge coming back, so Replay can show the record catching up.
COOLDOWNS = {"dark-cover": 40}


def unit(origin: Point, toward: Point) -> dict | None:
    length = distance(origin, toward)
    if length < 1:
        return None
    return {"x": round((toward[0] - origin[0]) / length, 4), "y": round((toward[1] - origin[1]) / length, 4)}


def use_abilities(feed, rng, plan, players, tracks, posts, settled, moments, hit, drop, end):
    uses = []
    retake, contact, planted_at = moments["retake"], moments["contact"], moments["plant"]
    for player in players.values():
        attacking = player.team == plan.attack
        when = moments | {"arrive": settled[player.id]}
        for ability, name, offset in (ATTACK_USES if attacking else DEFENSE_USES)[player.agent]:
            base = when[name]
            if base is None:
                continue
            uses.append((base + offset, player, ability, False))
        for ability, name, offset in REACTIVATIONS.get(player.agent, ()) if not attacking else ():
            if when[name] is not None:
                uses.append((when[name] + offset, player, ability, True))
        ult = player.ult
        if player.ult_points >= ult.most and rng.random() < 0.7:
            base = (retake or contact) if not attacking else (planted_at or contact)
            uses.append((base + 1.5, player, ult.id, False))
    game_ref = {"type": "game", "id": GAME_ID}
    first_used: set[tuple[str, str]] = set()
    # Charges coming back, as (moment, player id, ability). The next round starts with the charges the player would
    # have had without them, so the rest of the invented match, from its buys on, stays as it was before.
    returns: list[tuple[float, str, str]] = []
    came_back: dict[tuple[str, str], int] = {}

    def come_back(until: float) -> None:
        while returns and min(returns)[0] < until:
            back = min(returns)
            returns.remove(back)
            moment, player_id, ability = back
            player = players[player_id]
            if moment >= end or not tracks[player_id].alive(moment):
                continue
            player.charges[ability] += 1
            came_back[player_id, ability] = came_back.get((player_id, ability), 0) + 1
            feed.add(
                moment,
                2,
                "game-updated-players",
                game_ref,
                {"type": "players", "id": "abilities"},
                seriesStateDelta=changes([(player, {"abilities": [{"id": ability, "charges": 1}]})]),
            )

    for moment, player, ability, again in sorted(uses, key=lambda use: (use[0], use[1].id, use[3])):
        track = tracks[player.id]
        if not (drop - 5 < moment < end) or not track.alive(moment):
            continue
        come_back(moment)
        spec = next(spec for spec in player.abilities if spec.id == ability)
        ult_points = {}
        if spec.slot == "X":
            if player.ult_points < spec.most:
                continue
            player.ult_points = 0
            left = 0
            ult_points = {"ultimatePoints": 0}
        elif again:
            if (player.id, ability) not in first_used:
                continue  # Nothing to turn on again.
            left = player.charges.get(ability, 0)
        else:
            if player.charges.get(ability, 0) < 1:
                continue
            player.charges[ability] -= 1
            left = player.charges[ability]
            if ability in COOLDOWNS:
                # One charge comes back at a time, counted from when the one before it came back.
                waiting = [back for back, pid, name in returns if (pid, name) == (player.id, ability)]
                returns.append((max([moment, *waiting]) + COOLDOWNS[ability], player.id, ability))
        first_used.add((player.id, ability))
        place = track.at(moment)
        if player.team == plan.attack:
            aim_at = NODES[hit]
        else:
            post = posts[player.id]
            aim_at = NODES[hit] if track.node == hit and moment >= (retake or end) else NODES[WATCHES.get(post, hit)]
        event_id = feed.add(
            moment,
            3,
            "player-used-ability",
            player_ref(player, place),
            {"type": "ability", "id": ability, "state": {"charges": left}},
            # The caster's own report places them where they used it, as Replay shows every report at its moment.
            seriesState=changes(
                [(player, {"position": position(place), "abilities": [{"id": ability, "charges": left}]} | ult_points)]
            ),
        )
        sample = {"position": {"x": float(place[0]), "y": float(place[1])}}
        if view := unit(place, aim_at):
            sample["view"] = view
        feed.casts.append(
            {"game_id": GAME_ID, "grid_event_id": event_id, "in_grid": True, "quality": "ok", "interpolated": sample}
        )
    come_back(end)
    for (player_id, ability), count in came_back.items():
        players[player_id].charges[ability] -= count


# --- The match ---------------------------------------------------------------------------------------------------


def play_match():
    rng = random.Random(SEED)
    feed = Feed()
    players: dict[str, Player] = {}
    for team_id, _, roster in TEAMS:
        for player_id, name, agent, rifle in roster:
            players[player_id] = Player(player_id, name, agent, team_id, rifle)
    team_ids = [team[0] for team in TEAMS]
    feed.add(
        0,
        0,
        "grid-started-feed",
        {"type": "grid", "id": "grid", "state": {}},
        {"type": "feed", "id": SERIES_ID, "state": {}},
    )
    feed.add(
        1,
        0,
        "series-started-game",
        {"type": "series", "id": SERIES_ID, "state": {}},
        {"type": "game", "id": GAME_ID, "state": {}},
    )
    start = 60.0
    segments = []
    losses = {team: 0 for team in team_ids}
    tally = {player_id: [0, 0] for player_id in players}
    score = {team: 0 for team in team_ids}
    for number, (winner, ending, plan_name) in enumerate(ROUNDS, start=1):
        attack = team_ids[0] if number <= HALF else team_ids[1]
        defense = team_ids[1] if attack == team_ids[0] else team_ids[0]
        if number == HALF + 1:
            for player in players.values():
                player.money, player.main, player.sidearm, player.armor = 800, None, "classic", 0
                player.charges = {}
        plan = RoundPlan(number, winner, ending, plan_name, attack, defense)
        kills, planted_at, end = play_round(feed, rng, plan, players, start)

        # Who kept what, and the credits for the next round.
        dead = {victim.id for _, victim, _ in kills}
        for _, victim, killer in kills:
            tally[killer.id][0] += 1
            tally[victim.id][1] += 1
        loser = defense if winner == attack else attack
        for player in players.values():
            if player.id in dead:
                player.main, player.sidearm, player.armor = None, "classic", 0
                player.charges = {}
            if player.team == winner:
                player.money += 3000
            else:
                player.money += (1900, 2400, 2900)[min(losses[loser], 2)]
                if player.team == attack and planted_at is not None:
                    player.money += 300
            player.money = min(player.money, 9000)
        losses[loser] += 1
        losses[winner] = 0
        score[winner] += 1
        segments.append(
            {
                "type": "round",
                "sequenceNumber": number,
                "teams": [
                    {
                        "id": team,
                        "side": "attacker" if team == attack else "defender",
                        "won": team == winner,
                        "winType": ending if team == winner else None,
                    }
                    for team in team_ids
                ],
            }
        )
        feed.add(
            end,
            9,
            "game-ended-round",
            {"type": "game", "id": GAME_ID, "state": {}},
            {"type": "round", "id": f"round-{number}", "state": {"sequenceNumber": number}},
            includesFullState=True,
            seriesState={"games": [{"id": GAME_ID, "segments": [dict(segment) for segment in segments]}]},
        )
        start = end + BETWEEN_ROUNDS
    feed.add(
        start,
        9,
        "series-ended-game",
        {"type": "series", "id": SERIES_ID, "state": {}},
        {"type": "game", "id": GAME_ID, "state": {}},
        # The final report gives each player's kills and deaths over the game, the totals My team reads for K/D.
        includesFullState=True,
        seriesState=game_state(
            [
                {
                    "id": team_id,
                    "players": [
                        {"id": p.id, "kills": tally[p.id][0], "deaths": tally[p.id][1]}
                        for p in players.values()
                        if p.team == team_id
                    ],
                }
                for team_id in team_ids
            ]
        ),
    )
    return feed, score


def write_index(path: Path, row: dict) -> None:
    """An index of one row, with the same columns as the drill's."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, list(row), lineterminator="\n")
        writer.writeheader()
        writer.writerow(row)


def dump(items: list) -> str:
    """One record per line, so a change to the generator reads as a line diff."""
    return "[\n" + ",\n".join(json.dumps(item, separators=(",", ":")) for item in items) + "\n]\n"


def main() -> None:
    feed, score = play_match()
    (OUT / "val").mkdir(parents=True, exist_ok=True)
    (OUT / FEED).write_text(dump(feed.envelopes()), encoding="utf-8")
    (OUT / CASTS).write_text(dump(feed.casts), encoding="utf-8")
    (team1, name1, _), (team2, name2, _) = TEAMS
    write_index(
        OUT / "meta/games.csv",
        {
            "title": "val",
            "series_id": SERIES_ID,
            "game_id": GAME_ID,
            "session": "1",
            "session_valid": "true",
            "finished": "true",
            "map": "Ascent",
            # An invented patch inside the ability rules file's range, so Replay's ability timers have rules to use.
            "patch": "13.04",
            "started_at": iso(0),
            "team1_id": team1,
            "team1_name": name1,
            "team1_score": str(score[team1]),
            "team2_id": team2,
            "team2_name": name2,
            "team2_score": str(score[team2]),
            "source": "invented",
        },
    )
    write_index(
        OUT / "val/series.csv",
        {"series_id": SERIES_ID, "event": EVENT, "stage": STAGE, "file": FEED, "ability_supplement": CASTS},
    )
    sizes = {name: (OUT / name).stat().st_size for name in (FEED, CASTS)}
    print(
        f"Wrote {len(ROUNDS)} rounds, {score[team1]}-{score[team2]}: "
        + ", ".join(f"{k} {v:,} bytes" for k, v in sizes.items())
    )


if __name__ == "__main__":
    main()
