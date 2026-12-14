"""Evidence returned by the local tools."""

import datetime

from pydantic import BaseModel, Field, computed_field, model_validator

from ..models import Observation, RoundRef


class GameLabel(Observation):
    game_id: str | None = None
    team_one: str | None = None
    team_two: str | None = None
    map: str | None = None
    date: datetime.date | None = None


class RoundMention(Observation):
    game_id: str
    round_number: int
    seconds: float | None = Field(None, description="No time within the round is needed or recorded.")


class Sample(BaseModel):
    """Round references in the given game order, with each round included once."""

    rounds: list[RoundRef]
    game_ids: list[str]

    @model_validator(mode="after")
    def order_rounds(self):
        self.game_ids = list(dict.fromkeys([*self.game_ids, *(ref.game_id for ref in self.rounds)]))
        order = {game_id: index for index, game_id in enumerate(self.game_ids)}
        self.rounds = sorted(set(self.rounds), key=lambda ref: (order[ref.game_id], ref.round_number))
        return self

    @computed_field
    @property
    def round_count(self) -> int:
        return len(self.rounds)

    @computed_field
    @property
    def game_count(self) -> int:
        return len(self.game_ids)


class PlayerAgent(Observation):
    player_id: str
    player_name: str | None
    team_id: str
    agent: str | None


class GameRow(Observation):
    label: GameLabel
    players: list[PlayerAgent] | None = Field(description="No player records could be read.")
    rounds: list[RoundRef] | None = Field(description="No round records could be read.")
    rounds_problem: str | None = None

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        missing = super().missing
        missing.pop("rounds_problem", None)
        if self.rounds is None and self.rounds_problem:
            missing["rounds"] = self.rounds_problem
        return missing


class GameSet(BaseModel):
    name: str
    games: list[GameRow]
    sample: Sample


class ExcludedRound(RoundRef):
    reason: str


class ExcludedGame(BaseModel):
    label: GameLabel
    reason: str


class RoundSet(BaseModel):
    name: str
    game_set: str
    definition: str
    rounds: list[RoundRef]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame]
    sample: Sample


class CoverageRow(Observation):
    """Rounds with a recorded item, out of all the usable rounds in the coverage sample."""

    count: int | None = Field(description="No usable rounds were available to check.")
    out_of: int
    rounds: list[RoundRef]


class Coverage(BaseModel):
    name: str
    definition: str
    games: list[GameLabel]
    sample: Sample
    kills: CoverageRow
    ability_casts: CoverageRow
    positions: CoverageRow
    loadout_value: CoverageRow
    spike_plant: CoverageRow
    does_not_have: list[str]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame]
