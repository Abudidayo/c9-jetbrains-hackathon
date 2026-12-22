"""Evidence returned by the local tools."""

import datetime
from typing import Literal

from pydantic import BaseModel, Field, SerializeAsAny, computed_field, model_validator

from ..models import BuyKind, Observation, RoundRef, Side


class GameLabel(Observation):
    game_id: str | None = None
    team_one: str | None = None
    team_two: str | None = None
    map: str | None = None
    date: datetime.date | None = None
    source: Literal["invented", "local"] | None = Field(
        None, description="The game's details could not be read, so it is not known whether the game is invented."
    )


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
    player_id: str | None = Field(description="The records don't give the player's id.")
    player_name: str | None
    team_id: str | None = Field(description="The records don't say which team the player was on.")
    agent: str | None


class DuelCountPlayer(PlayerAgent):
    game_id: str
    player_id: str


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
    """The games that match. The sample holds the games whose rounds could be read, each with every round that could
    be read: a side picks the games in which the team played it, and `find_rounds` picks the rounds of a side."""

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
    which: str = Field("", description="The definition after its team, such as ' on defense, eco rounds'.")
    team_id: str | None = None
    team_label: str | None = None
    side: Side | None = Field(None, description="Rounds of either side.")
    buy_level: BuyKind | None = Field(None, description="Rounds of every buy level.")
    pistol: bool | None = Field(None, description="Pistol and other rounds alike.")
    winner: Literal["team", "opponent"] | None = Field(None, description="Won and lost rounds alike.")
    plant_site: str | None = Field(None, description="Rounds with a plant at any site or none.")
    like: str | None = Field(None, description="The rounds weren't picked for looking like the open round.")
    rounds: list[RoundRef]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame] = Field(
        description="Games that may hold such rounds but could not be checked, with the reason, including the ones "
        "the game set could not check."
    )
    sample: Sample


class CoverageRow(Observation):
    """Rounds that record an item, out of the rounds of the sample where it could be checked. The rounds it could not
    be checked in are in `left_out`, with the reason."""

    count: int | None = Field(description="No round was available to check.")
    out_of: int
    rounds: list[RoundRef]
    left_out: list[ExcludedRound]


class Coverage(BaseModel):
    """What the library records in a team's rounds, each kind as "n of m rounds". A round counts when it records
    that kind of data at all, not only for this team, except loadout values, which each team has its own of. It is a
    first look: each Count tool reports the rounds its panel can count, which can be fewer. Duels, Utility and
    Positions leave out rounds whose times can't be used, and Positions also needs the barrier drop time."""

    name: str
    definition: str
    games: list[GameLabel]
    sample: Sample
    kills: CoverageRow = Field(
        description="Rounds that record a kill. Kills the feed labels as teamkills or self-kills don't count (D-031). "
        "Duels also needs the two players on opposing teams, so it can count fewer."
    )
    ability_casts: CoverageRow = Field(
        description="Rounds that record an ability cast by either team, so a round in which this team cast nothing "
        "can count."
    )
    positions: CoverageRow = Field(description="Rounds that record where a player on either team was.")
    caster_positions: CoverageRow = Field(
        description="Rounds that record where a player on either team stood when they cast an ability."
    )
    loadout_value: CoverageRow = Field(description="Rounds that record this team's loadout value.")
    spike_plant: CoverageRow = Field(description="Rounds that record a spike plant.")
    does_not_have: list[str]
    excluded_rounds: list[ExcludedRound]
    unavailable_games: list[ExcludedGame]


class CountRow(Observation):
    """Rounds where something happened, out of the rounds where it could be counted."""

    label: str
    names: list[str] = Field(
        description="The words that name this row in prose, such as the team and the buy level. A claim that uses "
        "all of them is about this row and no other, and gives this row's count."
    )
    count: int | None = Field(description="No round was available to count.")
    out_of: int
    rounds: list[RoundMention]
    left_out: list[ExcludedRound]
    sample: Sample


class CountByGame(BaseModel):
    game: GameLabel
    rows: list[SerializeAsAny[CountRow]]


class CountByOpponent(BaseModel):
    opponent: str
    game_ids: list[str]
    rows: list[SerializeAsAny[CountRow]]


class CountResult(BaseModel):
    name: str
    tool: str
    round_set: str
    definition: str
    filters: dict[str, object]
    games: list[GameLabel]
    rows: list[SerializeAsAny[CountRow]]
    by_game: list[CountByGame]
    by_opponent: list[CountByOpponent]
    games_without_opponent: list[ExcludedGame] = Field(
        description="The games of by_game that no split in by_opponent has, each with the reason, such as an "
        "opponent recorded with neither an ID nor a name."
    )
    sample: Sample
    excluded_rounds: list[ExcludedRound]
    opens_in: Literal["Duels", "Economy", "Utility", "Heatmap", "Replay", "chat"]
