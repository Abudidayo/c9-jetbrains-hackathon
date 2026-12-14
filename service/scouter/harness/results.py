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


class ExcludedRound(RoundRef):
    reason: str


class ExcludedGame(BaseModel):
    label: GameLabel
    reason: str


class GameSet(BaseModel):
    """The games that match. The sample holds the games whose rounds could be read."""

    name: str
    games: list[GameRow]
    unavailable_games: list[ExcludedGame] = Field(
        description="Games that may match but could not be checked against every filter, each with the reason."
    )
    sample: Sample


class RoundSet(BaseModel):
    name: str
    game_set: str
    definition: str
    rounds: list[RoundRef]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame]
    sample: Sample


class CoverageRow(Observation):
    """Rounds with a recorded item, out of the rounds of the sample where it could be checked."""

    count: int | None = Field(description="No round was available to check.")
    out_of: int
    rounds: list[RoundRef]


class Coverage(BaseModel):
    """What the library has for a team. Loadout values are checked in every round of the sample, as Economy counts
    them. Kills, ability casts, positions, caster positions and spike plants are checked only in the rounds whose
    timeline can be used, as Duels, Utility and Positions count them; the other rounds are in `timeline_problems`, with
    the reason."""

    name: str
    definition: str
    games: list[GameLabel]
    sample: Sample
    kills: CoverageRow
    ability_casts: CoverageRow
    positions: CoverageRow = Field(description="Player positions, the ones the Positions panel counts.")
    caster_positions: CoverageRow = Field(description="Where a player stood when they cast an ability.")
    loadout_value: CoverageRow
    spike_plant: CoverageRow
    does_not_have: list[str]
    timeline_problems: list[ExcludedRound]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame]
