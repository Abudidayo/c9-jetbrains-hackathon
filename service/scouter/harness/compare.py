"""Put two counts of the same measure side by side."""

from collections.abc import Hashable
from typing import Literal

from pydantic import BaseModel, Field, SerializeAsAny

from ..agents import name_key
from ..models import Observation, RoundRef
from .ability_count import AbilityRow
from .ability_order import AbilityOrderCount, AbilityPairRow, PairAbility
from .count import DuelRow, EconomyRow, HeatRow
from .match_counts import KillTotalRow, RoundWinRow
from .results import CountResult, CountRow, RoundSet
from .spike_count import SpikeRow
from .weapon_count import WeaponRow


class ComparedCount(Observation):
    count: int | None = Field(description="No round was available to count.")
    out_of: int
    games: int


NO_ROW = "This count has no such row. Ask for it by name in the count's filters to get its count."


class ComparedRow(Observation):
    label: str
    first: ComparedCount | None = Field(description=NO_ROW)
    second: ComparedCount | None = Field(description=NO_ROW)


class Comparison(BaseModel):
    name: str
    tool: Literal["compare"] = "compare"
    measure: str
    filters: dict[str, object]
    first: SerializeAsAny[CountResult]
    second: SerializeAsAny[CountResult]
    rows: list[ComparedRow] = Field(
        description="Every row of either count, except those of an ability the records give no readable name."
    )
    shared_rounds: list[RoundRef] = Field(description="The rounds both counts were taken over.")
    opens_in: Literal["chat"] = "chat"


def _economy_key(row: EconomyRow):
    return row.buy_level


def _heat_key(row: HeatRow):
    return row.player_id, row.area


def _ability_key(row: AbilityRow):
    return row.agent, row.player_id, name_key(row.ability) if row.ability is not None else None, row.area, row.facing


def _pair_side(side: PairAbility):
    return side.agent, side.player_id, name_key(side.ability) if side.ability is not None else None


def _pair_key(row: AbilityPairRow):
    sides = (_pair_side(row.first), _pair_side(row.second))
    return row.order, frozenset(sides) if row.order == "either" else sides


def _spike_key(row: SpikeRow):
    return row.player_id, row.area


def _weapon_key(row: WeaponRow):
    return row.player_id, row.gun


def _duel_key(row: DuelRow):
    return frozenset(row.player_ids)


ROW_KEYS = {
    RoundWinRow: lambda row: row.team_id,
    KillTotalRow: lambda row: (row.team_id, row.player_id, row.kind),
    EconomyRow: _economy_key,
    HeatRow: _heat_key,
    AbilityRow: _ability_key,
    AbilityPairRow: _pair_key,
    SpikeRow: _spike_key,
    WeaponRow: _weapon_key,
    DuelRow: _duel_key,
}


def _has_unreadable_ability(row: CountRow) -> bool:
    if isinstance(row, AbilityRow):
        return row.ability is None
    return isinstance(row, AbilityPairRow) and None in (row.first.ability, row.second.ability)


def _by_key(result: CountResult) -> dict[Hashable, CountRow]:
    rows = {}
    for row in result.rows:
        # Nothing says whether a row with no readable ability name is the other count's too.
        if _has_unreadable_ability(row):
            continue
        key = ROW_KEYS[type(row)](row)
        if key in rows:
            raise ValueError(
                f"In {result.round_set}: two rows count {row.label!r}, so they can't be matched. "
                "Count each round set on its own."
            )
        rows[key] = row
    return rows


def _label(row: CountRow, result: CountResult, different_teams: bool) -> str:
    if different_teams:
        if isinstance(row, EconomyRow):
            return row.buy_level
        if isinstance(row, HeatRow) and result.filters.get("player") is None:
            return row.area
        if isinstance(row, (SpikeRow, WeaponRow)) and row.player_id is None and result.filters.get("player") is None:
            return row.label.removeprefix(f"{row.subject} ")
        if isinstance(row, AbilityPairRow) and isinstance(result, AbilityOrderCount):
            for team in sorted(result.team_names, key=len, reverse=True):
                prefix = f"{team}, "
                if row.label.startswith(prefix):
                    return row.label.removeprefix(prefix)
    return row.label


def _count(row: CountRow | None) -> ComparedCount | None:
    if row is None:
        return None
    return ComparedCount(count=row.count, out_of=row.out_of, games=row.sample.game_count)


def compare_counts(
    name: str,
    first: CountResult,
    second: CountResult,
    first_set: RoundSet,
    second_set: RoundSet,
    filters: dict[str, object],
) -> Comparison:
    different_teams = filters.get("team") is None and first_set.team_id != second_set.team_id
    left, right = _by_key(first), _by_key(second)
    rows = []
    for key in dict.fromkeys((*left, *right)):
        sides = [(row, count) for row, count in ((left.get(key), first), (right.get(key), second)) if row is not None]
        # A player only one side names is the same player on the other, so the label uses that name.
        row, count = next((side for side in sides if side[0].names), sides[0])
        rows.append(
            ComparedRow(
                label=_label(row, count, different_teams),
                first=_count(left.get(key)),
                second=_count(right.get(key)),
            )
        )
    second_rounds = set(second.sample.rounds)
    return Comparison(
        name=name,
        measure=first.tool,
        filters=filters,
        first=first,
        second=second,
        rows=rows,
        shared_rounds=[ref for ref in first.sample.rounds if ref in second_rounds],
    )
