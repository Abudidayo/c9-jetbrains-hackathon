from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, computed_field, field_validator

from .round_parts import RoundPart


class Observation(BaseModel):
    """Every null on this object has an explanation keyed by its field name."""

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        return {
            name: field.description or "Not recorded."
            for name, field in type(self).model_fields.items()
            if getattr(self, name) is None
        }


class Team(Observation):
    id: str
    name: str | None
    rounds_won: int | None = Field(description="A completed game score was not recorded.")


class Game(Observation):
    id: str
    source: Literal["invented", "local"]
    added: bool = False
    map: str | None
    started_at: datetime | None
    event: str | None
    stage: str | None
    teams: list[Team]
    score_scope: Literal["all rounds in this game"] = "all rounds in this game"


class UnreadableGame(Observation):
    added: bool = False
    id: str | None = Field(description="The game index did not provide a usable ID.")
    reason: str


class GameList(BaseModel):
    games: list[Game]
    unreadable: list[UnreadableGame]


class RoundTeam(Observation):
    team_id: str
    side: str | None
    credits: int | None = Field(description="Team credits at the end of the buy phase were not recorded.")
    loadout_value: int | None = Field(description="Team loadout value at the end of the buy phase was not recorded.")


class TeamScore(BaseModel):
    team_id: str
    rounds_won: int


type ClockShows = Literal["buy_phase", "round", "spike", "spike_defused", "spike_detonated", "round_over"]


class ClockStretch(BaseModel):
    """What the in-game clock shows from `starts` until the next stretch starts: the buy phase counting down to the
    barrier drop, the round time, the spike's time after the plant, or what ended the spike or the round."""

    shows: ClockShows
    starts: float = Field(description="Seconds from the start of the round, as on the Replay's round clock.")
    zero_at: float | None = Field(
        description="When this clock reaches 0:00, in seconds from the start of the round. Null once the spike or the "
        "round has ended, or when `unknown` says why the time left can't be told."
    )
    unknown: str | None = Field(
        description="Why this clock's time left can't be told, in plain words. Null when it can, or when there is no "
        "clock to tell."
    )


class RoundClock(BaseModel):
    """The in-game clock through the round, from the recorded barrier drop, plant, defuse, detonation and round end,
    and the game's fixed timers. Every moment of the round falls in the last stretch that starts at or before it."""

    round_seconds: int = Field(description="The round time after the barriers drop, a rule of the game.")
    spike_seconds: int = Field(description="The spike's time from the plant to the detonation, a rule of the game.")
    barriers_drop: float | None = Field(
        default=None,
        description="When the barriers dropped, the end of the buy phase, in seconds from the start of the round. Null "
        "when the drop was not recorded, or when the round's times were borrowed or moved.",
    )
    stretches: list[ClockStretch]


class Round(Observation):
    number: int
    started_at: datetime | None
    ended_at: datetime | None
    winner_team_id: str | None
    end_reason: str | None
    teams: list[RoundTeam]
    score_after: list[TeamScore] | None = Field(
        description="The score after this round cannot be counted: an earlier round, or the winner of this round or "
        "an earlier one, was not recorded."
    )
    clock: RoundClock | None = Field(
        default=None, description="The round's start was not recorded, so the time left can't be told."
    )


type BuyKind = Literal["pistol", "full buy", "half buy", "eco"]


class BuyRule(BaseModel):
    """The one rule that names the kind of round (DECISIONS D-032)."""

    pistol_rounds: list[int]
    full_buy_from: int
    half_buy_from: int
    summary: str


class Ability(Observation):
    id: str
    charges: int | None


class PlayerLoadout(Observation):
    """Equipment held at the end of the buy phase, including anything saved or received."""

    player_id: str
    name: str | None
    agent: str | None
    # A gun list is either complete and non-empty or unknown. An empty ability list is a recorded absence.
    guns: list[str] | None = Field(description="The player's inventory was not recorded.")
    # For the counts only: the guns the inventory names, also when `guns` is null because another entry can't be read.
    known_guns: list[str] = Field([], exclude=True)
    armor: int | None = Field(description="The player's armor points were not recorded.")
    abilities: list[Ability] | None = Field(description="The player's ability inventory was not recorded.")
    credits: int | None = Field(description="The player's remaining credits were not recorded.")
    loadout_value: int | None = Field(description="The player's loadout value was not recorded.")
    ultimate_points: int | None = Field(description="The player's ultimate points were not recorded.")
    ultimate_ready: bool | None = Field(description="The player's ultimate was not in the recorded abilities.")
    # The feed has no field for the points an ultimate needs. They are the points the player held whenever the feed
    # said the ultimate was ready, at barrier drop in the same game (D-057), so `economy` fills them in for the game.
    ultimate_points_needed: int | None = Field(
        description="No ready ultimate with a recorded point total was seen at barrier drop in this game, and the "
        "rules file doesn't give the points this ultimate needs on this game's patch.",
    )
    _guns_unknown: str | None = PrivateAttr(default=None)
    _ultimate_conflict: bool = PrivateAttr(default=False)

    def with_ultimate_requirement(self, needed: dict[tuple[str, str | None], int | None], patch: str | None = None):
        """The points the ultimate needs: as seen in this game (D-057), else from the rules for the game's patch
        (D-061), else unknown."""
        from .ability_rules import ultimate_points_needed as rule_points  # The rules file imports the agent names.

        key = (self.player_id, self.agent)
        points = needed.get(key)
        if points is None:
            points = rule_points(self.agent, patch)
        loadout = self.model_copy(update={"ultimate_points_needed": points})
        loadout._ultimate_conflict = points is None and key in needed
        return loadout

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        missing = super().missing
        if self._ultimate_conflict:
            missing["ultimate_points_needed"] = "The ultimate point readings at barrier drop disagree in this game."
        if self.guns is None and self._guns_unknown is not None:
            missing["guns"] = self._guns_unknown
        return missing

    @property
    def gun_gap(self) -> str | None:
        """The reason for excluding a gun from a count, as a clause in the answer."""
        if self.guns is not None:
            return None
        if self._guns_unknown is None:
            return "a player's gun inventory was not recorded"
        return self._guns_unknown.removesuffix(".").lower()

    def with_guns_unknown(self, reason: str):
        """The loadout with no gun and the reason its inventory, though recorded, doesn't say which gun."""
        loadout = self.model_copy(update={"guns": None})
        loadout._guns_unknown = reason
        return loadout


class TeamBuy(RoundTeam):
    players: list[PlayerLoadout] | None = Field(
        description="Player loadouts were not recorded at the end of the buy phase."
    )
    round_number: int
    kind: BuyKind | None = Field(description="The kind of round cannot be named without the team's loadout value.")


class Economy(Observation):
    game_id: str
    counted_over: Literal["each team's total at the end of the buy phase, one entry per team per round"] = (
        "each team's total at the end of the buy phase, one entry per team per round"
    )
    rule: BuyRule
    kinds: list[BuyKind] = Field(description="The kinds of round this list was limited to; all four when not filtered.")
    team_ids: list[str] = Field(description="The teams this list was limited to; both teams when not filtered.")
    buys: list[TeamBuy] | None = Field(description="No round records were available for this game.")


class ErrorResponse(BaseModel):
    detail: str


class ValidationIssue(BaseModel):
    """One query value the service could not read."""

    loc: list[str | int]
    msg: str
    type: str


class RefusedRequest(BaseModel):
    """A 422: a sentence when the request cannot be answered as asked, or the query values that could not be read."""

    detail: str | list[ValidationIssue]


class GameDetail(Observation):
    game: Game
    rounds: list[Round] | None = Field(description="No round records were available for this game.")
    _rounds_problem: str | None = PrivateAttr(default=None)

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        missing = super().missing
        if self._rounds_problem is not None:
            missing["rounds"] = self._rounds_problem
        return missing

    def with_rounds_problem(self, problem: str):
        detail = self.model_copy()
        detail._rounds_problem = problem
        return detail


# Game units (centimetres). No map comes near this, so a coordinate beyond it is a recording error, not a place.
MAX_COORDINATE = 1_000_000


class Position(BaseModel):
    # A position that isn't a finite number can't be placed, so it is unreadable, like one given as text. So is one
    # far off any map.
    model_config = ConfigDict(allow_inf_nan=False, strict=True)

    x: float
    y: float

    @field_validator("x", "y")
    @classmethod
    def on_a_map(cls, value: float) -> float:
        if abs(value) > MAX_COORDINATE:
            raise ValueError("A coordinate this far out is on no map.")
        return value


class PlayerSample(Observation):
    at: datetime
    previous_event_at: datetime | None = Field(description="No feed event was recorded earlier in this round.")
    player_id: str
    team_id: str
    name: str | None
    agent: str | None
    position: Position | None
    alive: bool | None
    weapon: str | None = Field(description="No gun was recorded for this player.")
    abilities: list[Ability] | None = Field(description="The player's ability inventory was not recorded.")
    health: int | None = Field(
        default=None,
        description="The player's health was not recorded. Between two reports it stays at the last reported value.",
    )
    # The player's ultimate points as the feed recorded them, for the ability timers only (`scouter.ability_timers`).
    _ultimate_points: int | None = PrivateAttr(None)
    _ability_ready: dict[str, bool] | None = PrivateAttr(None)
    # Whether the feed recorded a readable time for the event behind this sample, for the ability timers only.
    _time_recorded: bool = PrivateAttr(True)


class StillThere(Observation):
    """An event that should say where a living player is, and had not seen them leave the place they were in."""

    at: datetime
    player_id: str
    there: Literal[True] | None = Field(description="This event did not record where the player was.")


class Cast(Observation):
    kind: Literal["cast"] = "cast"
    at: datetime
    time_recorded: bool = Field(description="Whether the feed recorded a readable time for this event.")
    player_id: str
    ability_id: str
    charges_left: int | None
    screen_deploy: bool = Field(
        default=False, description="Whether this cast is the inferred deployment of a Toxic Screen."
    )
    cast_position: Position | None
    cast_direction: Position | None = Field(default=None, description="No reliable horizontal cast direction.")
    position_source: Literal["supplement", "feed"] | None = Field(description="No caster position was recorded.")


class Kill(BaseModel):
    kind: Literal["kill"] = "kill"
    at: datetime
    time_recorded: bool = Field(description="Whether the feed recorded a readable time for this event.")
    killer_id: str
    victim_id: str
    # Keep ordinary kills in the original timeline format. Only exceptions need a label.
    label: Literal["kill", "teamkill", "selfkill"] = Field(
        default_factory=lambda: "kill", exclude_if=lambda label: label == "kill"
    )
    # The gun the kill was made with, for the counts only. None with no `weapon_unknown` is a kill without a gun.
    weapon: str | None = Field(None, exclude=True)
    weapon_unknown: str | None = Field("a kill did not record its weapon", exclude=True)


class Spike(Observation):
    kind: Literal["spike"] = "spike"
    at: datetime
    time_recorded: bool = Field(description="Whether the feed recorded a readable time for this event.")
    action: str
    actor_position: Position | None = Field(
        default=None, description="The player's position at the spike action was not recorded."
    )
    player_id: str | None = Field(description="No player was identified for this spike event.")

    site: str | None = Field(default=None, description="The plant site could not be named.")
    site_status: PlantSiteStatus = "not_a_plant"

    @computed_field
    @property
    def missing(self) -> dict[str, str]:
        missing = super().missing
        if self.site is None and self.site_status in PLANT_SITE_REASONS:
            missing["site"] = PLANT_SITE_REASONS[self.site_status]
        return missing


type RoundEvent = Annotated[Cast | Kill | Spike, Field(discriminator="kind")]


class ReplayPlayer(Observation):
    player_id: str
    name: str | None
    team_id: str | None


# Why a count of star uses is unknown: the round's events were not recorded, or a use was left out of them.
STAR_USES_UNKNOWN = "A use or its time is missing, so the count at this moment is unknown."


class TeamAlive(Observation):
    """How many of a team's players were alive from `at` until the team's next entry (`scouter.alive`)."""

    at: datetime
    team_id: str
    players: int = Field(description="The team's players the Replay shows from `at`, which the count is over.")
    alive: int | None = Field(description="The record doesn't say whether one of these players was alive.")
    counted_over: Literal["the team's players the Replay shows at this moment"] = (
        "the team's players the Replay shows at this moment"
    )


class StarUses(Observation):
    """What a player did with Astra's stars from the round's start until `at`, until their next entry (`scouter.stars`).

    The match data records placing a star and turning one into a Gravity Well, a Nova Pulse or a Nebula / Dissipate,
    each as its own use. It has no event for a star coming back, so those aren't counted, nor where a star sits.
    """

    at: datetime
    player_id: str
    placed: int | None = Field(description=STAR_USES_UNKNOWN)
    gravity_well: int | None = Field(description=STAR_USES_UNKNOWN)
    nova_pulse: int | None = Field(description=STAR_USES_UNKNOWN)
    nebula_or_dissipate: int | None = Field(description=STAR_USES_UNKNOWN)
    counted_over: Literal["the uses the match data recorded for this player from the round's start to this moment"] = (
        "the uses the match data recorded for this player from the round's start to this moment"
    )


class RuleBasis(BaseModel):
    """The rule an estimate was worked out from: the game's patch and the rules file's entry for it (D-061)."""

    patch: str
    name: str
    rule_from_patch: str
    rule_to_patch: str | None = Field(description="The entry still holds on the newest patch the file covers.")
    sources: list[str]


class ChargeSpan(Observation):
    """How an ability with charges stands from `from_at` until the timer's next span. Only `charges` is recorded."""

    from_at: datetime
    status: Literal["idle", "recharging", "due", "unknown"] = Field(
        description="Idle: no used charge is still to come back. Recharging: one is coming back. Due: the rule says "
        "one is back by now, but the records don't show it yet. Unknown: see `unknown_reason`."
    )
    charges: int | None = Field(description="The records don't say how many charges the player had.")
    # Charges the rule says are back by now that the records don't show yet. Recorded charges always win.
    due: int = 0  # zero-ok: until the rule says a charge is back, none is due
    used_at: datetime | None = Field(
        None, description="No charge is coming back, so there is no use or recorded return to count from."
    )
    back_at: datetime | None = Field(
        None, description="Not on a timer: nothing is coming back, or it comes back from kills."
    )
    kills_needed: int | None = Field(None, description="Not coming back from kills, or the kills since aren't known.")
    unknown_reason: str | None = Field(None, description="The state is worked out.")
    estimated: Literal[True] = True


class ActiveUse(BaseModel):
    """A use that is still out, such as a smoke, until the rule's duration runs out. Estimated."""

    used_at: datetime
    ends_at: datetime
    estimated: Literal[True] = True


class ChargeTimer(Observation):
    """When a used charge of one player's ability comes back, by a cooldown or by kills, over the round."""

    player_id: str
    ability_id: str
    kind: Literal["cooldown", "kills", "none", "unknown"] = Field(
        description="How a used charge comes back on this patch. None: it doesn't. Unknown: the rules have this "
        "ability, but no entry for this game's patch."
    )
    seconds: float | None = Field(None, description="Not a cooldown, or the cooldown isn't in the rules.")
    kills: int | None = Field(None, description="Not recharged by kills, or the kills needed aren't in the rules.")
    max_charges: int | None = Field(None, description="The rules don't give the most charges a player can hold.")
    duration_seconds: float | None = Field(None, description="The rules give no duration for a use.")
    rule: RuleBasis | None = Field(description="The rules file has no entry for this ability on this game's patch.")
    spans: list[ChargeSpan]
    active: list[ActiveUse] = Field(default_factory=list)


class FuelSpan(Observation):
    """Fuel left from `from_at` until the timer's next span: at least this much, changing by `per_second` (D-061)."""

    from_at: datetime
    status: Literal["full", "draining", "refilling", "holding", "unknown"]
    fuel_at_least: float | None = Field(description="Fuel left can't be worked out from here: see `unknown_reason`.")
    per_second: float = 0  # zero-ok: fuel that is full, held or unknown doesn't change over the span
    # Abilities counted as on, as if each stayed on from its last use until the fuel ran out.
    on: list[str] = Field(default_factory=list)
    used_at: datetime | None = Field(None, description="Nothing has used fuel yet this round.")
    unknown_reason: str | None = Field(None, description="The fuel left is worked out.")
    estimated: Literal[True] = True


class FuelTimer(Observation):
    """One player's fuel pool over the round. Each ability that draws on it gets the same spans."""

    player_id: str
    ability_id: str
    pool: list[str] = Field(description="Every ability that draws on this fuel.")
    capacity: float | None = Field(description="The rules don't give how much fuel the pool holds.")
    rule: RuleBasis | None = Field(description="The rules file has no entry for this ability on this game's patch.")
    spans: list[FuelSpan]


class UltimateSpan(Observation):
    """The ultimate from `from_at` until the timer's next span. Points and ready are recorded."""

    from_at: datetime
    time_recorded: bool = Field(
        description="Whether the feed recorded a readable time for the report this span starts at."
    )
    points: int | None = Field(description="The records don't give the player's ultimate points.")
    ready: bool | None = Field(description="The records don't say whether the ultimate is ready.")


class UltimateTimer(Observation):
    player_id: str
    ability_id: str
    points_needed: int | None = Field(
        description="No ready ultimate with a recorded point total was seen in this game, and the rules file doesn't "
        "give the points this ultimate needs on this game's patch."
    )
    points_needed_from: Literal["this game", "rules"] | None = Field(
        None,
        description="The points the ultimate needs aren't known.",
    )
    rule: RuleBasis | None = Field(description="The rules file has no entry for this ultimate on this game's patch.")
    spans: list[UltimateSpan]


class AbilityStates(Observation):
    """Each player's ability state over the round, worked out from the records and the rules file (D-061)."""

    patch: str | None = Field(None, description="The game index doesn't give the game's patch.")
    rules_cover: str = Field("", description="The patches the rules file covers, as `10.00 to 13.05`.")
    charges: list[ChargeTimer] = Field(default_factory=list)
    fuel: list[FuelTimer] = Field(default_factory=list)
    ultimates: list[UltimateTimer] = Field(default_factory=list)


class Timeline(Observation):
    roster: list[ReplayPlayer] = Field(default_factory=list)
    game_id: str
    round_number: int
    players: list[PlayerSample] | None = Field(description="No timed player observations were recorded for this round.")
    # `players` holds only changes, so on its own it can't say how long a player stayed in a place.
    still: list[StillThere] = Field(default_factory=list)
    events: list[RoundEvent] | None = Field(description="The round event stream was unavailable.")
    # Filled in for the Replay only (`scouter.ability_timers`). The counts don't read it.
    abilities: AbilityStates = Field(default_factory=AbilityStates)

    @computed_field(description="Each change in how many of a team's players were alive, in time order.")
    @property
    def alive(self) -> list[TeamAlive]:
        from .alive import alive_over_time  # The count reads this model, so it is imported when first asked.

        return alive_over_time(self.roster, self.players or [], self.events or [])

    @computed_field(description="Each change in what a player did with Astra's stars this round, in time order.")
    @property
    def star_uses(self) -> list[StarUses]:
        from .stars import star_uses_over_time  # As for `alive`, the count reads this model.

        return star_uses_over_time(self.players or [], self.events)


class DuelPlayer(Observation):
    player_id: str
    team_id: str
    name: str | None
    agent: str | None


class DuelRoster(BaseModel):
    game_id: str
    team_id: str
    players: list[DuelPlayer]


class DuelGameScope(BaseModel):
    game_id: str
    round_numbers: list[int]


class DuelScope(BaseModel):
    games: list[DuelGameScope]


class DuelExcludedRound(BaseModel):
    game_id: str
    round_number: int
    reason: Literal["no_timeline", "times_unusable", "no_opposing_players"]


class DuelFight(BaseModel):
    game_id: str
    round_number: int
    at: datetime
    killer_id: str
    victim_id: str


class DuelExcludedKill(DuelFight):
    reason: Literal["ambiguous_team", "unknown_team"]


class DuelPair(Observation):
    player_ids: tuple[str, str]
    fight_count: int | None
    wins_by_player: dict[str, int] | None
    fights: list[DuelFight]
    counted_over: DuelScope

    @computed_field
    @property
    def missing(self) -> dict[str, Literal["never_met", "no_evidence"]]:
        if self.fight_count is not None:
            return {}
        reason = "never_met" if self.counted_over.games else "no_evidence"
        return {"fight_count": reason, "wins_by_player": reason}


class DuelStats(BaseModel):
    rosters: list[DuelRoster]
    pairs: list[DuelPair]
    counted_over: DuelScope
    excluded_rounds: list[DuelExcludedRound]
    excluded_kills: list[DuelExcludedKill]


type Side = Literal["attacker", "defender"]
type PlaceStatus = Literal["named", "elsewhere", "no_position", "no_named_places"]
type PlantSiteStatus = Literal[
    "named", "no_position", "no_named_places", "far_from_a_site", "between_sites", "not_a_plant"
]
PLANT_SITE_REASONS = {
    "no_position": "The planter's position was not recorded.",
    "no_named_places": "No spike sites are known for this map.",
    "far_from_a_site": "The planter was more than 30 m from the nearest site's named point.",
    "between_sites": "The planter was at a similar distance from more than one site.",
    "not_a_plant": "This action did not plant the spike.",
}
type HeatLayerKind = Literal["positions", "kills", "deaths"]


class HeatRule(BaseModel):
    """What a heat count is, and how the map is cut into cells."""

    unit: Literal["moments"]
    cell_size: int
    lead_seconds: int
    summary: str


class HeatFilters(BaseModel):
    """What the counts were limited to. A null filter means no limit."""

    side: Side | None
    part: RoundPart | None
    rounds: list[int] | None
    team_id: str | None
    player_ids: list[str] | None
    show: list[HeatLayerKind]


class HeatBounds(BaseModel):
    """Edges of the cells that hold any recorded position of the selected games, in game coordinates.

    They do not change with the filters or the layers asked for. They are only where data exists, not the map's
    edges."""

    min_x: int
    max_x: int
    min_y: int
    max_y: int


class HeatGrid(Observation):
    """Cell (cell_x, cell_y) covers game x from cell_x * cell_size and game y from cell_y * cell_size."""

    cell_size: int
    bounds: HeatBounds | None = Field(description="No position of the selected games could be placed on the map.")


class HeatGameScope(BaseModel):
    game_id: str
    round_numbers: list[int]


class HeatScope(BaseModel):
    games: list[HeatGameScope]
    round_count: int


class HeatCell(BaseModel):
    cell_x: int
    cell_y: int
    count: int


class HeatLayer(Observation):
    """One layer of counts. `counted_over` is the rounds this layer was counted over, which for positions can be fewer
    than the rounds of the team or player: a round with no barrier time counts for kills and deaths only."""

    unit: Literal["moments", "kills", "deaths"]
    total: int | None = Field(description="No round that matched these filters could count this layer.")
    unplaced: int | None = Field(description="No round that matched these filters could count this layer.")
    cells: list[HeatCell]
    counted_over: HeatScope


class HeatPlayer(Observation):
    player_id: str
    team_id: str
    name: str | None
    agent: str | None
    counted_over: HeatScope
    positions: HeatLayer | None = Field(description="Positions were not asked for.")
    kills: HeatLayer | None = Field(description="Kills were not asked for.")
    deaths: HeatLayer | None = Field(description="Deaths were not asked for.")


class HeatTeam(Observation):
    team_id: str
    counted_over: HeatScope
    positions: HeatLayer | None = Field(description="Positions were not asked for.")
    kills: HeatLayer | None = Field(description="Kills were not asked for.")
    deaths: HeatLayer | None = Field(description="Deaths were not asked for.")
    players: list[HeatPlayer]


class HeatExcludedRound(BaseModel):
    game_id: str
    round_number: int
    team_id: str | None
    reason: Literal[
        "no_timeline",
        "times_unusable",
        "no_player_records",
        "no_barrier_time",
        "no_barrier_time_positions_only",
        "no_plant",
        "side_not_recorded",
    ]


class HeatUnassigned(BaseModel):
    """Kills or deaths of players with no recorded team in their round, so on neither team's map."""

    kind: Literal["kills", "deaths"]
    count: int
    rounds: HeatScope  # The rounds they happened in.


class HeatDeath(Observation):
    """One placed death, using the same last recorded position as the heat cell."""

    game_id: str
    round_number: int
    seconds_from_drop: int | None = Field(description="The barrier drop was not recorded.")
    side: str | None
    part: RoundPart
    team_id: str
    victim_id: str
    victim: str | None
    victim_agent: str | None
    killer: str | None
    killer_agent: str | None
    label: Literal["kill", "teamkill", "selfkill"]
    cell_x: int
    cell_y: int
    position: Position


class HeatStats(BaseModel):
    game_ids: list[str]
    map: str
    rule: HeatRule
    filters: HeatFilters
    grid: HeatGrid
    counted_over: HeatScope
    excluded_rounds: list[HeatExcludedRound]
    unassigned: int
    unassigned_by_kind: list[HeatUnassigned]
    teams: list[HeatTeam]
    death_details: list[HeatDeath] = Field(default_factory=list)


class RoundRef(BaseModel):
    model_config = ConfigDict(frozen=True)

    game_id: str
    round_number: int


class UtilityGameScope(BaseModel):
    game_id: str
    round_numbers: list[int]


class UtilityScope(BaseModel):
    games: list[UtilityGameScope]


class UtilityExcludedRound(BaseModel):
    game_id: str
    round_number: int
    reason: Literal["no_timeline", "times_unusable", "no_side"]
    team_id: str | None = Field(
        default=None,
        description="Set for `no_side`: the team whose side the round did not record. Null for any other reason.",
    )


class UtilityPlayer(Observation):
    """One player on one agent. A player who changed agent between games has one row for each agent."""

    team_id: str
    player_id: str
    name: str | None
    agent: str | None
    rounds_without_inventory: list[RoundRef] = Field(
        description=(
            "Rounds this player played on this agent where their ability inventory was not recorded. An ability "
            "they did not cast in those rounds is unknown, not zero, and may have no row at all."
        )
    )


class AbilityUse(Observation):
    """One cast. The position is where the player stood when casting, never where the ability landed.

    `seconds_after_buy_phase` is `seconds` less the time the buy phase ended (the barriers dropped), the in-game timer.
    A negative number is a cast during the buy phase.
    """

    game_id: str
    round_number: int
    at: datetime
    seconds: float = Field(
        description="Seconds since the round started, the same clock as the Replay. It includes the buy phase."
    )
    seconds_after_buy_phase: float | None = Field(description="The round did not record when the buy phase ended.")
    team_id: str
    player_id: str
    agent: str | None = Field(description="The round did not record which agent this player had.")
    ability_id: str
    side: Side | None = Field(description="The round did not record this team's side as attacker or defender.")
    part: RoundPart
    cast_position: Position | None = Field(description="No caster position was recorded for this cast.")
    cast_direction: Position | None = Field(default=None, description="No reliable horizontal cast direction.")
    screen_deploy: bool = Field(
        default=False,
        description="Whether this use is the inferred deployment of a Toxic Screen, before filtering the round.",
    )
    position_source: Literal["supplement", "feed"] | None = Field(
        description="No caster position was recorded for this cast."
    )
    place: str | None = Field(
        description=(
            "No named place is within reach of where the player stood (`place_status` is `elsewhere`), no position "
            "was recorded (`no_position`), or the map has no named places (`no_named_places`)."
        )
    )
    place_status: PlaceStatus = Field(
        description=(
            "`named`: `place` is the nearest named place on the map to where the player stood, within the radius in "
            "`place_rule`. `elsewhere`: no named place is that close. `no_position`: no position was recorded. "
            "`no_named_places`: the map has no named places."
        )
    )
    # The unrounded time after the buy phase, so a summary never compares rounded times. Not in the response.
    _exact_after_buy_phase: float | None = PrivateAttr(default=None)


class UtilityExcludedUse(BaseModel):
    game_id: str
    round_number: int
    at: datetime
    player_id: str
    ability_id: str
    reason: Literal["ambiguous_team", "unknown_team"]


class PartUsage(BaseModel):
    part: RoundPart
    rounds_played: list[RoundRef] = Field(
        description=(
            "The rounds this part is counted over. Before the plant it is every round played on this side. After "
            "the plant it is only the rounds in which the spike was planted. An empty list means there is nothing "
            "to count over, not zero."
        )
    )
    use_count: int
    rounds_used: list[RoundRef]


class SideUsage(BaseModel):
    side: Side
    rounds_played: list[RoundRef] = Field(
        description=(
            "The rounds this player played on this side, narrowed to the rounds that have the part when a `part` "
            "filter is set. Every count here is over these. An empty list means there is nothing to count over, "
            "not zero."
        )
    )
    rounds_used: list[RoundRef]
    use_count: int
    parts: list[PartUsage]


class UsualTime(BaseModel):
    """When an ability is usually used, as time after the barriers dropped (the in-game timer).

    With fewer than four timed uses the range covers all of them. With four or more it covers the middle half (the
    25th to the 75th percentile, nearest rank). The bounds are widened to whole five-second steps, so the range always
    holds the uses it says it covers. A negative bound is before the barriers dropped.
    """

    from_seconds: int
    to_seconds: int
    covers: Literal["all", "middle_half"]
    uses_timed: int = Field(description="The uses with a recorded time after the buy phase.")
    uses_in_range: int = Field(description="The timed uses between `from_seconds` and `to_seconds`.")


class PlaceUsage(BaseModel):
    """Uses at one place: the nearest named place within reach, or elsewhere, or no place and why (`place_status`)."""

    place: str | None
    status: PlaceStatus
    use_count: int
    rounds_used: list[RoundRef] = Field(
        description="The rounds with at least one use here. A round with uses at two places is in both."
    )


class UtilityCount(BaseModel):
    """The count a screen shows for one ability: over the rounds the filters select.

    Without a side filter it is over every round the player played on this agent, also rounds with no recorded side.
    With `part` set to `after_plant` it is over the rounds with a plant (D-033).
    """

    rounds_played: list[RoundRef] = Field(description="The rounds every count here is over.")
    rounds_used: list[RoundRef]
    rounds_unknown: list[RoundRef] = Field(
        description=(
            "The rounds in `rounds_played` with no use here whose inventory was not recorded, so whether the ability "
            "was used there is not known. Only the other rounds with no use are rounds it was not used in."
        )
    )
    use_count: int
    parts: list[PartUsage]
    usual_time: UsualTime | None = Field(description="No use with a recorded time after the buy phase.")
    uses_untimed: int = Field(
        description="The uses whose round did not record when the buy phase ended, also when `usual_time` is null."
    )
    places: list[PlaceUsage] = Field(
        description=(
            "Uses by place, most rounds first, then elsewhere, then no position, then no named places. Empty when "
            "there is no use."
        )
    )


class UtilityAbility(BaseModel):
    team_id: str
    player_id: str
    agent: str | None = Field(description="The agent the player had. Counts are over the rounds on this agent.")
    ability_id: str
    uses: list[AbilityUse]
    sides: list[SideUsage]
    overall: UtilityCount


class PartRule(BaseModel):
    """The one rule that names the part of a round (DECISIONS D-033)."""

    parts: list[RoundPart]
    plant_event: str
    summary: str


class UtilityFilters(BaseModel):
    side: Side | None
    part: RoundPart | None
    team_id: str | None
    player_id: str | None
    ability: str | None


class PlaceRule(BaseModel):
    """How a use is given a place (`AbilityUse.place`)."""

    radius: float = Field(description="Game units (centimetres) from where the player stood to the named place.")
    summary: str


class UtilityStats(BaseModel):
    rule: PartRule
    place_rule: PlaceRule
    filters: UtilityFilters
    counted_over: UtilityScope
    players: list[UtilityPlayer]
    abilities: list[UtilityAbility]
    excluded_rounds: list[UtilityExcludedRound]
    excluded_uses: list[UtilityExcludedUse]
    excluded_use_rounds: list[RoundRef] = Field(
        description="The rounds with at least one use in `excluded_uses`, each once, in the order of `excluded_uses`."
    )
