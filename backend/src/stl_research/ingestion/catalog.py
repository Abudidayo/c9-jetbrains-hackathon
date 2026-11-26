"""Series catalog: the index tables joined into one filterable frame.

Built only from ``{game}/series.csv`` and ``meta/games.csv`` so selecting series
never requires opening a feed. Supports filtering by game, event/tournament,
team, patch and date, and deterministic stratified sampling.
"""

from __future__ import annotations

from dataclasses import dataclass

import polars as pl

from stl_research.config import DATA_DIR


def load_series(game: str) -> pl.DataFrame:
    df = pl.read_csv(DATA_DIR / game / "series.csv", schema_overrides={"series_id": pl.Utf8})
    df = df.with_columns(
        pl.lit(game).alias("game"),
        pl.col("scheduled_start").str.to_datetime(time_zone="UTC").alias("scheduled_start"),
    )
    if "ability_supplement" not in df.columns:
        df = df.with_columns(pl.lit(None, dtype=pl.Utf8).alias("ability_supplement"))
    return df


def load_meta(name: str, game: str | None = None) -> pl.DataFrame:
    df = pl.read_csv(
        DATA_DIR / "meta" / f"{name}.csv",
        infer_schema_length=0,  # read everything as strings; IDs must stay strings
    )
    if game is not None:
        df = df.filter(pl.col("title") == game)
    return df


def series_frame(game: str) -> pl.DataFrame:
    """One row per series with aggregated game-level metadata from meta/games.csv."""
    s = load_series(game)
    g = load_meta("games", game)
    agg = (
        g.group_by("series_id")
        .agg(
            pl.len().alias("meta_game_rows"),
            pl.col("patch").unique().sort().str.join(";").alias("patches"),
            pl.col("map").unique().sort().str.join(";").alias("maps"),
            pl.col("team1_id").first().alias("team1_id"),
            pl.col("team2_id").first().alias("team2_id"),
            pl.col("session").unique().len().alias("sessions"),
            (pl.col("session_valid") == "False").any().alias("any_session_invalid"),
        )
    )
    return s.join(agg, on="series_id", how="left").with_columns(
        pl.col("event").str.extract(r"(\d{4})", 1).alias("season"),
        pl.col("scheduled_start").dt.strftime("%Y-%m").alias("month"),
    )


@dataclass
class SeriesFilter:
    events: list[str] | None = None  # substring match on event name
    team_ids: list[str] | None = None
    patches: list[str] | None = None
    date_from: str | None = None  # ISO date, inclusive
    date_to: str | None = None
    series_ids: list[str] | None = None

    def apply(self, df: pl.DataFrame) -> pl.DataFrame:
        if self.series_ids:
            df = df.filter(pl.col("series_id").is_in(self.series_ids))
        if self.events:
            cond = pl.lit(False)
            for ev in self.events:
                cond = cond | pl.col("event").str.contains(ev, literal=True)
            df = df.filter(cond)
        if self.team_ids:
            df = df.filter(pl.col("team1_id").is_in(self.team_ids) | pl.col("team2_id").is_in(self.team_ids))
        if self.patches:
            cond = pl.lit(False)
            for p in self.patches:
                cond = cond | pl.col("patches").str.contains(p, literal=True)
            df = df.filter(cond)
        if self.date_from:
            df = df.filter(pl.col("scheduled_start") >= pl.lit(self.date_from).str.to_datetime(time_zone="UTC"))
        if self.date_to:
            df = df.filter(pl.col("scheduled_start") <= pl.lit(self.date_to).str.to_datetime(time_zone="UTC"))
        return df


def stratified_sample(df: pl.DataFrame, per_stratum: int = 1, seed: int = 7) -> pl.DataFrame:
    """Deterministic stratified sample.

    Strata are event x (invalid-session flag). Within each stratum series are
    ordered by date and picked at evenly spaced quantiles, so early, middle and
    late matches of each event are represented. Invalid and multi-session series
    are always included because they are the most likely to break parsers.
    """
    picks = []
    df = df.with_columns(pl.col("any_session_invalid").fill_null(True))
    for _, grp in df.sort("scheduled_start").group_by(["event", "any_session_invalid"], maintain_order=True):
        n = grp.height
        k = min(per_stratum, n)
        idx = sorted({round(i * (n - 1) / max(k - 1, 1)) if k > 1 else n // 2 for i in range(k)})
        picks.append(grp[idx])
    sample = pl.concat(picks)
    edge = df.filter((pl.col("sessions").fill_null(0) != 1) | pl.col("meta_game_rows").is_null())
    return pl.concat([sample, edge]).unique("series_id", keep="first").sort("scheduled_start")
