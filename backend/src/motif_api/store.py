"""Read-only queries over the local VALORANT extracts (Parquet files written by ``stl run extract`` / ``supplement``).

Every figure a lens shows is counted in the browser from the rows served here, so this module does no statistics. It
selects, joins and labels:

- only valid series, and only the final attempt of a replayed round;
- a cast's position and facing come from the ability supplement when it has that cast (the feed's own position on a
  cast event trails the real one), otherwise from the feed, and ``position_source`` says which;
- positions are where the caster stood. Nothing here is a landing position.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from motif_api.abilities import CATEGORY_ORDER, ability_category, ability_name

SCHEMA_VERSION = "0.1.0"

# Round type from the team's total loadout value at the end of buy phase. A display definition for filtering, in
# credits; pistol rounds are the first round of each half and are named before the thresholds apply.
PISTOL_ROUNDS = (1, 13)
HALF_BUY_FROM = 10_000
FULL_BUY_FROM = 20_000

_SIDES = {"attacker": "attack", "defender": "defense"}
_TABLES = ("games", "rounds", "abilities", "player_games", "loadouts")


class DataUnavailable(RuntimeError):
    """The local extracts are missing: the API has nothing to serve."""


@dataclass(frozen=True)
class DataPaths:
    """Where the extracts live. ``derived`` is the folder that holds ``extract/`` and ``supplement/``."""

    derived: Path

    def table(self, name: str) -> Path:
        return self.derived / "extract" / "val" / name

    @property
    def supplement_casts(self) -> Path:
        return self.derived / "supplement" / "val" / "casts"


def round_type(round_number: int, team_loadout: int | None) -> str:
    """``pistol``, ``eco``, ``half_buy``, ``full_buy``, or ``unknown`` when the loadout was not recorded."""
    if round_number in PISTOL_ROUNDS:
        return "pistol"
    if team_loadout is None:
        return "unknown"
    if team_loadout >= FULL_BUY_FROM:
        return "full_buy"
    if team_loadout >= HALF_BUY_FROM:
        return "half_buy"
    return "eco"


class ScoutStore:
    """One DuckDB connection with a view per extract table. Safe to call from several threads."""

    def __init__(self, paths: DataPaths) -> None:
        self._paths = paths
        self._lock = threading.Lock()
        self._con: duckdb.DuckDBPyConnection | None = None

    def _connection(self) -> duckdb.DuckDBPyConnection:
        with self._lock:
            if self._con is None:
                self._con = self._open()
            return self._con

    def _open(self) -> duckdb.DuckDBPyConnection:
        missing = [name for name in _TABLES if not any(self._paths.table(name).glob("*.parquet"))]
        if missing:
            raise DataUnavailable(
                f"No local extracts for: {', '.join(missing)} under {self._paths.derived}. "
                "Run the extract step first (docs/DATA_LICENSING.md, backend/README.md)."
            )
        con = duckdb.connect(":memory:")
        for name in _TABLES:
            pattern = str(self._paths.table(name) / "*.parquet").replace("'", "''")
            con.execute(f"create view {name} as select * from read_parquet('{pattern}', union_by_name = true)")
        if any(self._paths.supplement_casts.glob("*.parquet")):
            pattern = str(self._paths.supplement_casts / "*.parquet").replace("'", "''")
            con.execute(
                "create view supplement as select series_id, grid_event_id, quality, interp_pos_x, interp_pos_y, "
                f"interp_view_x, interp_view_y from read_parquet('{pattern}', union_by_name = true) "
                "where in_grid and grid_event_id is not null"
            )
        else:
            # No supplement on this machine: casts keep the feed position and have no facing.
            con.execute(
                "create view supplement as select null::varchar series_id, null::varchar grid_event_id, "
                "null::varchar quality, null::double interp_pos_x, null::double interp_pos_y, "
                "null::double interp_view_x, null::double interp_view_y where false"
            )
        # One row per team per game, so a team's games read the same whichever slot the feed put it in.
        con.execute(
            """
            create view team_games as
            select series_id, game_id, lower(map) as map, patch, started_at,
                   team1_id as team_id, team1_name as team_name, team1_score as score, team1_won as won,
                   team2_id as opponent_id, team2_name as opponent_name, team2_score as opponent_score
            from games where series_valid
            union all
            select series_id, game_id, lower(map), patch, started_at,
                   team2_id, team2_name, team2_score, team2_won, team1_id, team1_name, team1_score
            from games where series_valid
            """
        )
        return con

    def _rows(self, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
        cursor = self._connection().cursor()
        try:
            result = cursor.execute(sql, params or [])
            names = [column[0] for column in result.description]
            return [dict(zip(names, row, strict=True)) for row in result.fetchall()]
        finally:
            cursor.close()

    def teams(self) -> list[dict[str, Any]]:
        """Every team with the maps it has games on, most games first."""
        rows = self._rows(
            """
            select team_id, any_value(team_name order by started_at desc) as name, map, count(*) as games
            from team_games group by team_id, map order by name, games desc, map
            """
        )
        teams: dict[str, dict[str, Any]] = {}
        for row in rows:
            team = teams.setdefault(row["team_id"], {"id": row["team_id"], "name": row["name"], "games": 0, "maps": []})
            team["maps"].append({"map": row["map"], "games": row["games"]})
            team["games"] += row["games"]
        return sorted(teams.values(), key=lambda team: (team["name"] or "").lower())

    def utility(self, team_id: str, map_name: str) -> dict[str, Any] | None:
        """Every cast by one team on one map, with the rounds and games they belong to. ``None`` if no such games."""
        map_name = map_name.lower()
        games = self._rows(
            """
            select game_id, series_id, started_at, patch, team_name, opponent_id, opponent_name,
                   score, opponent_score, won
            from team_games where team_id = ? and map = ? order by started_at, game_id
            """,
            [team_id, map_name],
        )
        if not games:
            return None

        rounds = self._rows(
            """
            with mine as (select series_id, game_id from team_games where team_id = ? and map = ?),
            team_loadout as (
              select series_id, game_id, round_seq, round_attempt, sum(value) as loadout
              from (
                select series_id, game_id, round_seq, round_attempt, player_id, max(loadout_value) as value
                from loadouts where team_id = ? group by all
              ) group by all
            )
            select r.game_id, r.round_seq as round,
                   case when r.team1_id = ? then r.team1_side else r.team2_side end as side,
                   case when r.team1_id = ? then r.team1_won else r.team2_won end as won,
                   l.loadout
            from rounds r
            join mine using (series_id, game_id)
            left join team_loadout l
              on l.series_id = r.series_id and l.game_id = r.game_id and l.round_seq = r.round_seq
             and l.round_attempt = r.final_attempt
            order by r.game_id, r.round_seq
            """,
            [team_id, map_name, team_id, team_id, team_id],
        )

        casts = self._rows(
            """
            with mine as (select series_id, game_id from team_games where team_id = ? and map = ?)
            select a.game_id, a.round_seq as round, a.player_id, p.player_name, p.character_name as agent,
                   a.ability_id as ability, a.phase, a.d_t_since_freeze_end as t_s,
                   coalesce(s.interp_pos_x, a.x) as x, coalesce(s.interp_pos_y, a.y) as y,
                   s.interp_view_x as view_x, s.interp_view_y as view_y,
                   s.interp_pos_x is not null as from_supplement
            from abilities a
            join mine using (series_id, game_id)
            join rounds r
              on r.series_id = a.series_id and r.game_id = a.game_id and r.round_seq = a.round_seq
             and r.final_attempt = a.round_attempt
            left join player_games p
              on p.series_id = a.series_id and p.game_id = a.game_id and p.player_id = a.player_id
            left join supplement s
              on s.series_id = a.series_id and s.grid_event_id = a.event_id and s.quality = 'ok'
            where a.team_id = ? and not a.reversed_event and a.x is not null and a.y is not null
            order by a.game_id, a.round_seq, a.t
            """,
            [team_id, map_name, team_id],
        )

        players: dict[str, dict[str, Any]] = {}
        abilities: dict[str, dict[str, Any]] = {}
        cast_rows = []
        for cast in casts:
            player = players.setdefault(
                cast["player_id"], {"id": cast["player_id"], "name": cast["player_name"], "agents": []}
            )
            if cast["agent"] and cast["agent"] not in player["agents"]:
                player["agents"].append(cast["agent"])
            ability = abilities.setdefault(
                cast["ability"],
                {
                    "id": cast["ability"],
                    "name": ability_name(cast["ability"]),
                    "category": ability_category(cast["ability"]),
                    "agents": [],
                },
            )
            if cast["agent"] and cast["agent"] not in ability["agents"]:
                ability["agents"].append(cast["agent"])
            has_view = cast["view_x"] is not None and cast["view_y"] is not None
            cast_rows.append(
                {
                    "game_id": cast["game_id"],
                    "round": cast["round"],
                    "player_id": cast["player_id"],
                    "agent": cast["agent"],
                    "ability": cast["ability"],
                    "phase": "buy" if cast["phase"] == "freeze" else "live",
                    # Milliseconds since the barriers dropped; null during buy phase.
                    "t_ms": None if cast["t_s"] is None else round(cast["t_s"] * 1000),
                    "x": round(cast["x"], 1),
                    "y": round(cast["y"], 1),
                    "view_x": round(cast["view_x"], 4) if has_view else None,
                    "view_y": round(cast["view_y"], 4) if has_view else None,
                    "position_source": "supplement" if cast["from_supplement"] else "feed",
                }
            )

        category_rank = {category: index for index, category in enumerate(CATEGORY_ORDER)}
        return {
            "schema_version": SCHEMA_VERSION,
            "team": {"id": team_id, "name": games[-1]["team_name"]},
            "map": map_name,
            "position_kind": "caster",
            "unavailable": ["landing_position"],
            "round_type_rule": {
                "pistol_rounds": list(PISTOL_ROUNDS),
                "half_buy_from": HALF_BUY_FROM,
                "full_buy_from": FULL_BUY_FROM,
                "basis": "team loadout value at the end of buy phase",
            },
            "games": [
                {
                    "id": game["game_id"],
                    "series_id": game["series_id"],
                    "started_at": game["started_at"],
                    "patch": game["patch"],
                    "opponent": {"id": game["opponent_id"], "name": game["opponent_name"]},
                    "score": game["score"],
                    "opponent_score": game["opponent_score"],
                    "won": game["won"],
                }
                for game in games
            ],
            "rounds": [
                {
                    "game_id": row["game_id"],
                    "round": row["round"],
                    "side": _SIDES.get(row["side"], row["side"]),
                    "won": row["won"],
                    "team_loadout": row["loadout"],
                    "round_type": round_type(row["round"], row["loadout"]),
                }
                for row in rounds
            ],
            "players": sorted(players.values(), key=lambda player: (player["name"] or "").lower()),
            "abilities": sorted(
                abilities.values(), key=lambda ability: (category_rank[ability["category"]], ability["name"])
            ),
            "casts": cast_rows,
        }
