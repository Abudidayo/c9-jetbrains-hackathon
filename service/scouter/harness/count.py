"""Count selected rounds with the Economy, Duels, Heatmap and Utility panels' evidence."""

from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from math import hypot
from typing import Annotated, Literal

from pydantic import BaseModel, Field, validate_call

from ..abilities import catalog_ability
from ..agents import agent_name, known_agent, name_key
from ..duels import GameEvidence, collect_duel_evidence, count_duels, names_a_player
from ..economy import RULE, economy
from ..heatmap import RULE as HEAT_RULE
from ..heatmap import UNITS, Cell, GameHeat, HeatQuery, collect_heat_evidence, count_heat
from ..models import BuyKind, DuelFight, Game, HeatLayerKind, RoundRef, Team, TeamBuy
from ..places import FACED_RULE, MapPlace, known_maps, places_for_map
from ..round_parts import RoundPart, round_part
from ..teams import nonblank_text, plain_text
from ..utility import PLACE_RULE, collect_utility_evidence, seconds_since, shown
from ..utility import RULE as UTILITY_RULE
from ..weapons import GUNS_BY_KEY
from .ability_count import (
    UNKNOWN_PLAYER,
    AbilityCount,
    AbilityScope,
    has_recorded_ability,
    recorded_abilities,
    recorded_names,
    rows_of,
)
from .ability_order import AbilityOrderCount, pair_rows
from .find import TEAM_NOT_IN_GAME, FindTools, exclude, game_label, round_ref, side_label, team_name
from .match_counts import KillKind, player_rounds, round_wins, total_rows, win_rows
from .results import (
    CountByGame,
    CountByOpponent,
    CountResult,
    CountRow,
    DuelCountPlayer,
    ExcludedGame,
    ExcludedRound,
    GameLabel,
    RoundMention,
    RoundSet,
    Sample,
)
from .spike_count import (
    SPIKE_VERBS,
    SpikeAction,
    SpikeCount,
    SpikeSplit,
    add_listed_players,
    spike_rounds,
    spike_rows,
    unplaced_rounds,
)
from .weapon_count import WEAPON_RULES, WeaponAction, WeaponCount, had_rounds, kill_rounds, weapon_rows

BUY_KINDS: tuple[BuyKind, ...] = ("pistol", "eco", "half buy", "full buy")
DUEL_ROUND_REASONS = {
    "no_timeline": "round timeline not recorded",
    "times_unusable": "round times could not be used",
    "no_opposing_players": "no opposing players were recorded in this round",
}
DUEL_KILL_REASONS = {
    "ambiguous_team": "the records put a player on more than one team",
    "unknown_team": "a player's team was not recorded",
}
HEAT_ROUND_REASONS = {
    "no_timeline": "round timeline not recorded",
    "times_unusable": "round times could not be used",
    "no_plant": "there was no plant in this round",
    "no_player_records": "no player was recorded in this round",
    "no_barrier_time": "the barrier drop was not recorded",
}
HEAT_PART_LABELS = {"before_plant": "before the plant", "after_plant": "after the plant"}
# A kill with a blank killer or victim ID doesn't say who that player was. It may have been a fight of any pair with
# the player it does name, or of any pair at all when it names neither, so those pairs leave its round out.
UNNAMED_KILL_REASON = "the kill does not say who one of its players was"
UNSURE_ROUND_REASON = "a kill in this round does not say who one of its players was, so it may have been their fight"
# The lowest and highest team loadout values of each buy level, by the Economy panel's rule.
LOADOUT_VALUES: dict[BuyKind, tuple[int | None, int | None]] = {
    "pistol": (None, None),
    "eco": (None, RULE.half_buy_from - 1),
    "half buy": (RULE.half_buy_from, RULE.full_buy_from - 1),
    "full buy": (RULE.full_buy_from, None),
}


class EconomyBuy(TeamBuy):
    game_id: str


class EconomyRow(CountRow):
    team_id: str
    buy_level: BuyKind
    # A claim about this row can give these, and only these, as its threshold.
    min_loadout_value: int | None = Field(
        description="Pistol rounds go by round number, and an eco has no lowest loadout value."
    )
    max_loadout_value: int | None = Field(
        description="Pistol rounds go by round number, and a full buy has no highest loadout value."
    )
    buys: list[EconomyBuy]


class EconomyRule(BaseModel):
    pistol_rounds: list[int]
    min_half_buy_loadout: int
    min_full_buy_loadout: int
    max_half_buy_loadout: int
    max_eco_loadout: int


class EconomyCount(CountResult):
    rule: EconomyRule


class DuelEvent(RoundMention):
    killer_id: str
    victim_id: str


class ExcludedDuelKill(DuelEvent):
    reason: str


class DuelRow(CountRow):
    player_ids: tuple[str, str]
    players: list[DuelCountPlayer]
    fight_count: int | None = Field(description="No round was available to count.")
    wins_by_player: dict[str, int] | None = Field(description="No round was available to count.")
    fights: list[DuelEvent]


class DuelCount(CountResult):
    excluded_kills: list[ExcludedDuelKill]


class HeatRow(CountRow):
    area: str
    team_id: str | None = Field(description="The selected team's ID could not be read.")
    player_id: str | None = Field(description="This count is for the whole team.")
    area_count: int | None = Field(
        description="No round was available to count, or some moments, kills or deaths have no recorded place or team."
    )
    total_count: int | None = Field(
        description="No round was available to count, or some moments, kills or deaths have no recorded place or team."
    )
    area_share: float | None = Field(
        description="There were no recorded events or moments to calculate a share, or some have no recorded place or "
        "team."
    )
    players: list[DuelCountPlayer]


class HeatCount(CountResult):
    map: str | None
    areas: list[str]
    unit: Literal["moments", "kills", "deaths"]
    part: RoundPart | None
    rule: str
    # Every player recorded in the counted games, on both teams, so a claim can't name one the count isn't about.
    game_players: list[DuelCountPlayer]
    # The counted team's name in each game, with its id when another team goes by the same name, so a claim names
    # another team only as the one faced.
    team_names: list[str]


@dataclass
class TeamBuys:
    buys: list[EconomyBuy] = field(default_factory=list)
    left_out: list[ExcludedRound] = field(default_factory=list)


def mention(ref: RoundRef) -> RoundMention:
    return RoundMention(game_id=ref.game_id, round_number=ref.round_number)


def duel_event(fight: DuelFight, starts: dict[RoundRef, datetime | None]) -> DuelEvent:
    start = starts.get(round_ref(fight.game_id, fight.round_number))
    return DuelEvent(
        game_id=fight.game_id,
        round_number=fight.round_number,
        seconds=shown(seconds_since(start, fight.at)) if start is not None else None,
        killer_id=fight.killer_id,
        victim_id=fight.victim_id,
    )


def resolve_player(selector: str, players: Iterable[DuelCountPlayer]) -> str:
    key = selector.strip().casefold()
    matches = {
        player.player_id
        for player in players
        if key and (key == player.player_id.casefold() or key == (player.player_name or "").strip().casefold())
    }
    if not matches:
        raise ValueError(f"No player matches {selector!r} in the round set's games.")
    if len(matches) > 1:
        raise ValueError(f"More than one player matches {selector!r} in the round set's games. Ask by player id.")
    return matches.pop()


def roster_players(games: Iterable[GameEvidence]) -> list[DuelCountPlayer]:
    return [
        DuelCountPlayer(
            game_id=roster.game_id,
            player_id=player.player_id,
            player_name=player.name,
            team_id=player.team_id,
            agent=player.agent,
        )
        for game in games
        for roster in game.rosters
        for player in roster.players
    ]


def duel_labels(players: list[DuelCountPlayer], game_ids: set[str]) -> dict[str, str]:
    """Each player's name by ID. A game with no roster, as when none of its rounds could be read, has the player's
    name from the round set's other games. As in kill totals, when two players of these games share a name, the agent
    beside it tells them apart, and a player nothing tells apart has no name."""
    local = [player for player in players if player.game_id in game_ids]
    names = recorded_names([*local, *players])
    namesakes: dict[str, set[str]] = defaultdict(set)
    for player_id in {player.player_id for player in local} & names.keys():
        namesakes[plain_text(names[player_id])].add(player_id)
    agents: dict[str, set[str]] = defaultdict(set)
    for player in local:
        if agent := known_agent(player.agent):
            agents[player.player_id].add(agent)
    labels = {}
    for player_id, name in names.items():
        others = namesakes[plain_text(name)] - {player_id}
        if not others:
            labels[player_id] = name
        elif len(agents[player_id]) == 1 and not any(agents[player_id] & agents[other] for other in others):
            labels[player_id] = f"{name} ({next(iter(agents[player_id]))})"
    return labels


def heat_in_round(
    game: GameHeat, number: int, team_id: str, player_id: str | None, layer: HeatLayerKind, part: RoundPart | None
) -> tuple[Counter[Cell], str | None, str | None]:
    """The squares of the team's or player's moments, kills or deaths in a round, as the Heatmap draws them, the reason
    some of them aren't drawn, and the reason the round can't be counted at all."""
    stats = count_heat(
        [game],
        HeatQuery(
            part=part, rounds=(number,), team_id=team_id, player_ids=(player_id,) if player_id else (), show=(layer,)
        ),
    )
    if stats.excluded_rounds:
        return Counter(), None, HEAT_ROUND_REASONS[stats.excluded_rounds[0].reason]
    tally = getattr(stats.teams[0], layer)
    if not tally.counted_over.round_count:
        reason = "the player was not recorded" if player_id else "no player of the team was recorded"
        return Counter(), None, f"{reason} in this round"
    cells = Counter({(cell.cell_x, cell.cell_y): cell.count for cell in tally.cells})
    if tally.unplaced:
        return cells, f"some {UNITS[layer]} have no recorded place", None
    if player_id is None and any(loss.kind == layer for loss in stats.unassigned_by_kind):
        return cells, f"some {UNITS[layer]} have no recorded team", None
    # A kill or death with a blank player ID may be the player's, though the Heatmap counts it for no one.
    heat = game.rounds.get(number)
    if player_id is not None and heat is not None and layer != "positions":
        strikes = heat.kills if layer == "kills" else heat.deaths
        if any(
            not names_a_player(strike.player_id or "") and part in (None, round_part(strike.at, heat.plant_at))
            for strike in strikes
        ):
            return cells, f"some {UNITS[layer]} have no recorded player", None
    return cells, None, None


def first_seconds(
    game: GameHeat,
    number: int,
    started_at: datetime | None,
    team_id: str,
    player_id: str | None,
    layer: HeatLayerKind,
    part: RoundPart | None,
) -> dict[Cell, float]:
    """The earliest recorded time in the round for each square with one of the moments, kills or deaths `heat_in_round`
    counts, so a link to the round opens it at a moment that shows it. An earlier one may not have been recorded."""
    heat = game.rounds.get(number)
    if heat is None or started_at is None:
        return {}
    if layer == "positions":
        seen = [(reading.at, pid, reading.cell) for pid, readings in heat.moments.items() for reading in readings]
    else:
        strikes = heat.kills if layer == "kills" else heat.deaths
        seen = [(strike.at, strike.player_id, strike.cell) for strike in strikes]
    first: dict[Cell, float] = {}
    for at, pid, cell in sorted(seen, key=lambda item: item[0]):
        counted = player_id == pid if player_id else heat.teams.get(pid) == team_id
        if counted and cell is not None and part in (None, round_part(at, heat.plant_at)):
            first.setdefault(cell, shown(at - started_at.timestamp()))
    return first


def heat_area(cell: Cell, places: list[MapPlace]) -> str:
    x, y = ((index + 0.5) * HEAT_RULE.cell_size for index in cell)
    # min keeps the first place on a tie, like the panel's busiestPlaces.
    return min(places, key=lambda place: hypot(place.x - x, place.y - y)).name


class CountTools:
    def __init__(self, find: FindTools):
        self.find = find

    def _game(self, game_id: str) -> Game | None:
        entry = self.find.source.entries.get(game_id)
        return entry.game if entry is not None else None

    def _rounds_by_game(self, round_set: RoundSet) -> dict[str, list[RoundRef]]:
        by_game = defaultdict(list)
        for ref in round_set.sample.rounds:
            self.find.check_time()
            by_game[ref.game_id].append(ref)
        return dict(by_game)

    def _game_labels(self, game_ids: Iterable[str]) -> list[GameLabel]:
        return [
            game_label(game) if (game := self._game(game_id)) is not None else GameLabel(game_id=game_id)
            for game_id in game_ids
        ]

    @validate_call
    def position_heat(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        team: str | None = None,
        player: str | None = None,
        area: str | None = None,
        part: RoundPart | None = None,
    ) -> HeatCount:
        return self._heat_count(name, round_set, "positions", team, player, area, part)

    @validate_call
    def count_kills(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        kind: Literal["kills", "deaths"],
        team: str | None = None,
        player: str | None = None,
        area: str | None = None,
        part: RoundPart | None = None,
    ) -> HeatCount:
        return self._heat_count(name, round_set, kind, team, player, area, part)

    def _count_sources(self, round_set: RoundSet, team: str | None, *, spatial: bool):
        team = round_set.team_id if team is None else team
        if team is None:
            raise ValueError("Which team should this count?")
        matches_team = self.find.team_matcher(team)
        refs_by_game = self._rounds_by_game(round_set)
        maps: dict[str, str] = {}
        places_by_map: dict[str, list[MapPlace]] = {}
        selected_teams: dict[str, Team] = {}
        replays = {}
        excluded = []
        unread = False
        for game_id, refs in refs_by_game.items():
            self.find.check_time()
            game = self._game(game_id)
            if game is None:
                unread = True
                excluded.extend(exclude(ref, "game no longer available") for ref in refs)
                continue
            replay, problem = self.find.read(game_id)
            if replay is not None:
                game = replay[0].game
            if spatial and replay is not None:
                map_name = nonblank_text(game.map)
                map_key = map_name.casefold() if map_name else ""
                if map_key not in places_by_map:
                    callouts = places_for_map(map_name) if map_name else []
                    places_by_map[map_key] = [place for place in callouts if place.name.strip()]
                if map_name and (places_by_map[map_key] or map_key in known_maps()):
                    maps.setdefault(map_key, map_name)

            matches = [(candidate, matches_team(candidate, game)) for candidate in game.teams]
            teams = [candidate for candidate, found in matches if found is True]
            if len(teams) != 1:
                if teams:
                    reason = "team is ambiguous"
                elif not matches or any(found is None for _, found in matches):
                    reason = "team not recorded"
                else:
                    reason = TEAM_NOT_IN_GAME
                # Without the team, the game's players aren't known: the player may be one of them.
                unread = unread or reason != TEAM_NOT_IN_GAME
                excluded.extend(exclude(ref, reason) for ref in refs)
                continue
            selected = teams[0]
            selected_teams[game_id] = selected
            if replay is None:
                unread = True
                excluded.extend(exclude(ref, problem or "round records not available") for ref in refs)
                continue

            detail, data = replay
            recorded = {record.number for record in detail.rounds or []} & data.keys()
            available = []
            # The round set's side is its team's, so a count of the other team is of the other side.
            other_side = round_set.side if round_set.team_id not in (None, selected.id) else None
            for ref in refs:
                self.find.check_time()
                if ref.round_number not in recorded:
                    excluded.append(exclude(ref, problem or "round records not available"))
                elif other_side and data[ref.round_number].sides.get(selected.id) == other_side:
                    excluded.append(exclude(ref, "both teams were recorded on the same side"))
                elif spatial and map_key not in maps:
                    excluded.append(exclude(ref, "the game's map is unknown"))
                elif spatial and not places_by_map[map_key]:
                    excluded.append(exclude(ref, "the map has no named places"))
                else:
                    available.append(ref)
            replays[game_id] = (detail, data, available)

        named_maps = {key: maps[key] for key, places in places_by_map.items() if places}
        if len(named_maps) > 1:
            raise ValueError(f"The round set spans {', '.join(named_maps.values())}. Choose a round set on one map.")
        map_key = next(iter(named_maps), None)
        map_name = named_maps.get(map_key)
        places = places_by_map.get(map_key, [])
        area_names = {place.name.casefold(): place.name for place in places}
        return team, refs_by_game, selected_teams, replays, excluded, unread, map_name, places, area_names

    @staticmethod
    def _named_place(selector: str | None, area_names: dict[str, str], map_name: str | None, role: str = "area"):
        if selector is None:
            return None
        # Without a readable map, the requested place can be on any map.
        known = area_names or {
            place.name.casefold(): place.name for key in known_maps() for place in places_for_map(key)
        }
        canonical = known.get(selector.strip().casefold())
        if canonical is None:
            raise ValueError(f"No {role} matches {selector!r}{f' on {map_name}' if map_name else ''}.")
        return canonical

    def _heat_count(
        self,
        name: str,
        round_set: RoundSet,
        layer: HeatLayerKind,
        team: str | None,
        player: str | None,
        area: str | None,
        part: RoundPart | None,
    ) -> HeatCount:
        team, refs_by_game, selected_teams, replays, excluded, unread, map_name, places, area_names = (
            self._count_sources(round_set, team, spatial=True)
        )
        area = self._named_place(area, area_names, map_name)
        evidence: dict[str, tuple[GameHeat, list[RoundRef]]] = {}
        roster: list[DuelCountPlayer] = []
        game_players: list[DuelCountPlayer] = []
        for game_id, (detail, data, available) in replays.items():
            selected = selected_teams[game_id]
            heat = collect_heat_evidence(detail, data)
            if available:
                evidence[game_id] = (heat, available)
            game_players.extend(
                DuelCountPlayer(game_id=game_id, team_id=team_id, player_id=pid, player_name=player_name, agent=agent)
                for (team_id, pid), (player_name, agent) in heat.roster.items()
            )
            roster.extend(
                member for member in game_players if member.game_id == game_id and member.team_id == selected.id
            )

        # With no game read there is no roster to look the player up in, and nothing to count.
        player_id = None
        if player is not None and roster:
            try:
                player_id = resolve_player(player, roster)
            except ValueError as error:
                if not unread or not str(error).startswith("No player matches"):
                    raise
                # The player may have played only in a game that couldn't be read: nothing to count in the others.
                excluded.extend(
                    exclude(ref, "no player of that name was recorded in this game")
                    for _, refs in evidence.values()
                    for ref in refs
                )
                evidence = {}
                roster = []
        players = [member for member in roster if player_id in (None, member.player_id)]
        selected = next(iter(selected_teams.values()), None)
        if player_id is not None:
            subject = label = recorded_names(players).get(player_id, UNKNOWN_PLAYER)
        elif player is not None:
            subject = label = player.strip()
        elif selected is not None:
            subject, label = team_name(selected), self.find.team_label(selected)
        else:
            subject = label = team
        unit = UNITS[layer]
        round_areas: dict[RoundRef, Counter[str]] = {}
        unsure: dict[RoundRef, str] = {}
        cell_areas: dict[Cell, str] = {}
        first_seen: dict[tuple[RoundRef, str], float] = {}
        for game_id, (heat, refs) in evidence.items():
            team_id = selected_teams[game_id].id
            for ref in refs:
                self.find.check_time()
                cells, missing, reason = heat_in_round(heat, ref.round_number, team_id, player_id, layer, part)
                if reason is not None:
                    excluded.append(exclude(ref, reason))
                    continue
                if missing is not None:
                    unsure[ref] = missing
                counts = round_areas[ref] = Counter()
                for cell, count in cells.items():
                    if cell not in cell_areas:
                        cell_areas[cell] = heat_area(cell, places)
                    counts[cell_areas[cell]] += count
                started_at = replays[game_id][1][ref.round_number].started_at
                for cell, seconds in first_seconds(
                    heat, ref.round_number, started_at, team_id, player_id, layer, part
                ).items():
                    if cell in cells:
                        first_seen.setdefault((ref, cell_areas[cell]), seconds)

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            totals: Counter[str] = Counter()
            hits: dict[str, list[RoundMention]] = defaultdict(list)
            for ref in sample.rounds:
                self.find.check_time()
                totals.update(round_areas[ref])
                for place in round_areas[ref]:
                    seconds = first_seen.get((ref, place))
                    hits[place].append(
                        RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=seconds)
                    )
            total = totals.total()
            areas = [area] if area is not None else sorted(totals, key=lambda p: (-len(hits[p]), -totals[p], p))
            team_ids = {selected_teams[g].id for g in game_ids if g in selected_teams}
            team_id = next(iter(team_ids)) if len(team_ids) == 1 else None
            # When the Heatmap doesn't draw some of the moments, kills or deaths, they may have been in any area, so no
            # area's count or share is known, nor the total.
            exact = not any(ref in unsure for ref in sample.rounds)
            rows = []
            for place in areas:
                # A round with something the Heatmap doesn't draw counts for the areas where the rest was, and is left
                # out of the others: it may have been there.
                left_out = [ref for ref in sample.rounds if ref in unsure and place not in round_areas[ref]]
                over = Sample(rounds=[ref for ref in sample.rounds if ref not in left_out], game_ids=[])
                # The players of the games the row counted rounds in, with the agents they played there.
                members = [member for member in players if member.game_id in over.game_ids]
                rows.append(
                    HeatRow(
                        label=f"{label}, {place}",
                        names=[subject, place] if subject != UNKNOWN_PLAYER else [],
                        area=place,
                        team_id=team_id,
                        player_id=player_id,
                        count=len(hits[place]) if over.round_count else None,
                        out_of=over.round_count,
                        rounds=hits[place],
                        left_out=[exclude(ref, unsure[ref]) for ref in left_out],
                        sample=over,
                        area_count=totals[place] if over.round_count and exact else None,
                        total_count=total if sample.round_count and exact else None,
                        area_share=totals[place] / total if total and exact else None,
                        players=members,
                    )
                )
            return rows

        sample = Sample(rounds=list(round_areas), game_ids=[])
        games = self._game_labels(refs_by_game)
        team_ids = {entry.id for entry in selected_teams.values()}
        counted_team = next(iter(team_ids)) if len(team_ids) == 1 else None
        by_game, by_opponent, games_without_opponent = self._breakdown(
            sample, games, counted_team, rows_for, "the result has no single team to name an opponent for"
        )
        action = {
            "positions": f"in which {subject} was recorded",
            "kills": f"with a kill by {subject}",
            "deaths": f"with a death of {subject}",
        }[layer]
        where = area if area is not None else "each area"
        when = f", {HEAT_PART_LABELS[part]}," if part else ""
        filters = {"team": team, "player": player, "area": area, "part": part}
        if layer != "positions":
            filters["kind"] = layer
        return HeatCount(
            name=name,
            tool="position_heat" if layer == "positions" else "count_kills",
            round_set=round_set.name,
            definition=f"Rounds {action} in {where}{when} in {round_set.name} ({round_set.definition}).",
            filters=filters,
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Heatmap",
            map=map_name if sample.round_count else None,
            areas=list(area_names.values()),
            unit=unit,
            part=part,
            rule=(
                f"{HEAT_RULE.summary} Each square is named by the named place nearest its centre, as on the Heatmap, "
                "and an area's count adds up its squares."
            ),
            game_players=game_players,
            team_names=list(dict.fromkeys(self.find.team_label(team) for team in selected_teams.values())),
        )

    def _utility_sources(self, selected, replays, excluded, part, *, listed=False, timed=True):
        """What the Utility panel's code reads of each game. With `listed`, also the players only its own list gives.
        Without `timed`, a round that code can't place in time is kept too."""
        game_players = []
        evidence = {}
        available = []
        for game_id, (detail, data, refs) in replays.items():
            game = collect_utility_evidence(
                detail, data, round_numbers={ref.round_number for ref in refs}, check_time=self.find.check_time
            )
            evidence[game_id] = game
            if listed:
                add_listed_players(game, {team.id for team in detail.game.teams}, data)
            # A missing agent observation does not make a second roster member when the game names their agent.
            named = {(t, p) for t, p, a in game.roster if known_agent(a)}
            for (tid, pid, character), player_name in (game.roster | game.names).items():
                if not names_a_player(pid):
                    continue
                if known_agent(character) is None and (tid, pid) in named and (tid, pid, character) not in game.names:
                    continue
                member = DuelCountPlayer(
                    game_id=game_id,
                    player_id=pid,
                    player_name=player_name,
                    team_id=tid,
                    agent=known_agent(character),
                )
                if member not in game_players:
                    game_players.append(member)
            reasons = {
                row.round_number: HEAT_ROUND_REASONS[row.reason]
                for row in game.excluded_rounds
                if timed and row.reason != "no_side"
            }
            for ref in refs:
                reason = reasons.get(ref.round_number)
                if reason is None and part == "after_plant" and ref not in game.planted:
                    reason = HEAT_ROUND_REASONS["no_plant"]
                if reason is None:
                    available.append(ref)
                else:
                    excluded.append(exclude(ref, reason))

        roster = [member for member in game_players if member.team_id == selected[member.game_id].id]
        return evidence, game_players, roster, available

    def _ability_sources(self, selected, replays, excluded, part):
        evidence, game_players, roster, available = self._utility_sources(selected, replays, excluded, part)
        # With none of the team's players recorded in a game, nothing says which of its uses were theirs.
        recorded_in = {member.game_id for member in roster}
        excluded.extend(
            exclude(ref, "no player of this team was recorded in this game")
            for ref in available
            if ref.game_id not in recorded_in
        )
        return evidence, game_players, roster, [ref for ref in available if ref.game_id in recorded_in]

    @staticmethod
    def _count_player(player, roster, unread):
        player_id = None
        missing_subject = None
        if player is not None and roster:
            try:
                player_id = resolve_player(player, roster)
            except ValueError as error:
                if not unread or not str(error).startswith("No player matches"):
                    raise
                missing_subject = "no player of that name was recorded in this game"
        if player_id:
            roster = [member for member in roster if member.player_id == player_id]
        return player_id, roster, missing_subject

    @validate_call
    def ability_use(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        team: str | None = None,
        player: str | None = None,
        agent: str | None = None,
        ability: str | None = None,
        area: str | None = None,
        facing: str | None = None,
        split_by: Literal["area", "facing"] | None = None,
        part: RoundPart | None = None,
    ) -> AbilityCount:
        spatial = area is not None or facing is not None or split_by is not None
        team, refs_by_game, selected, replays, excluded, unread, map_name, places, area_names = self._count_sources(
            round_set, team, spatial=spatial
        )
        area = self._named_place(area, area_names, map_name)
        facing = self._named_place(facing, area_names, map_name, "faced place")
        evidence, game_players, roster, available = self._ability_sources(selected, replays, excluded, part)
        game_places = {
            game_id: places if spatial else [place for place in places_for_map(detail.game.map) if place.name.strip()]
            for game_id, (detail, _, _) in replays.items()
        }
        player_id, roster, missing_subject = self._count_player(player, roster, unread)
        if agent is not None and roster:
            agent_key = name_key(agent_name(agent))
            matched = [member for member in roster if agent_key and name_key(member.agent or "") == agent_key]
            if not matched:
                if not unread:
                    raise ValueError(f"No agent matches {agent!r} in the round set's games.")
                missing_subject = "no player on that agent was recorded in this game"
            roster = matched
        if missing_subject:
            excluded.extend(exclude(ref, missing_subject) for ref in available)
            roster = []
            available = []

        ability_agents = dict(catalog_ability(ability)) if ability is not None else {}
        if ability is not None and not ability_agents and not has_recorded_ability(evidence.values(), ability):
            raise ValueError(f"No ability matches {ability!r}. Leave it out, or take a name from agent_abilities.")

        scope = AbilityScope(area, facing, split_by, part, ability)
        recorded = recorded_abilities(evidence.values())
        player_names = recorded_names(roster)
        kept = defaultdict(set)

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            return rows_of(
                sample,
                evidence,
                [member for member in roster if member.game_id in game_ids],
                player_names,
                player_id,
                ability_agents,
                recorded,
                kept,
                scope,
                game_places,
                self.find.check_time,
            )

        sample = Sample(rounds=available, game_ids=[])
        rows = rows_for(list(refs_by_game), sample)
        if ability is not None and roster and not rows and not unread:
            raise ValueError(f"No player this would count was recorded on an agent with {ability!r} in these games.")
        for row in rows:
            kept[row.team_id, row.agent, row.player_id, row.ability].add((row.area, row.facing))
        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        return AbilityCount(
            name=name,
            tool="ability_use",
            round_set=round_set.name,
            definition=f"Rounds with an ability use in {round_set.name} ({round_set.definition}).",
            filters={
                "team": team,
                "player": player,
                "agent": agent,
                "ability": ability,
                "area": area,
                "facing": facing,
                "split_by": split_by,
                "part": part,
            },
            games=games,
            rows=rows,
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Utility",
            map=map_name if sample.round_count else None,
            areas=list(area_names.values()),
            part=part,
            split_by=split_by,
            rule=f"{UTILITY_RULE.summary} {PLACE_RULE.summary} {FACED_RULE}",
            game_players=game_players,
            team_names=list(dict.fromkeys(self.find.team_label(entry) for entry in selected.values())),
        )

    @validate_call
    def ability_order(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        team: str | None = None,
        ability: str | None = None,
        with_ability: str | None = None,
        within_seconds: Annotated[int, Field(strict=True, ge=1, le=30)] = 5,
        part: RoundPart | None = None,
    ) -> AbilityOrderCount:
        if with_ability is not None:
            if ability is None:
                raise ValueError("Name an ability to pair with 'with_ability'.")
            if name_key(ability) == name_key(with_ability):
                raise ValueError("Choose two different abilities.")
        team, refs_by_game, selected, replays, excluded, unread, *_ = self._count_sources(
            round_set, team, spatial=False
        )
        evidence, game_players, roster, available = self._ability_sources(selected, replays, excluded, part)
        sample = Sample(rounds=available, game_ids=[])
        team_labels = {}
        for entry in selected.values():
            team_labels.setdefault(entry.id, self.find.team_label(entry))
        rows_for, unlisted = pair_rows(
            sample,
            evidence,
            roster,
            team_labels,
            ability,
            with_ability,
            within_seconds,
            part,
            unread,
            self.find.check_time,
        )
        rows = rows_for(list(refs_by_game), sample)
        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        return AbilityOrderCount(
            name=name,
            tool="ability_order",
            round_set=round_set.name,
            definition=f"Rounds with two abilities used together in {round_set.name} ({round_set.definition}).",
            filters={
                "team": team,
                "ability": ability,
                "with_ability": with_ability,
                "within_seconds": within_seconds,
                "part": part,
            },
            games=games,
            rows=rows,
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="chat",
            part=part,
            within_seconds=within_seconds,
            unlisted=unlisted,
            rule=(
                "A round counts when the team used both abilities within the chosen number of seconds. A round "
                "can count for both orders. The count uses the moment each ability was used, not how long it "
                "lasted or where it landed."
            ),
            game_players=game_players,
            team_names=list(dict.fromkeys(self.find.team_label(entry) for entry in selected.values())),
        )

    @validate_call
    def spike(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        action: SpikeAction,
        team: str | None = None,
        player: str | None = None,
        area: str | None = None,
        split_by: SpikeSplit | None = None,
    ) -> SpikeCount:
        if player is not None and split_by == "player":
            raise ValueError("Choose one player or split the count by player.")
        if action == "plant" and round_set.plant_site is not None:
            # Its rounds were picked by where the spike was planted, so a plant count on them would count that again.
            raise ValueError(
                f"Every round in {round_set.name} had a plant at {round_set.plant_site}. Count plants on a round set "
                "without plant_site, with area for a site."
            )
        required = "attacker" if action == "plant" else "defender"
        spatial = area is not None or split_by == "area"
        team, refs_by_game, selected, replays, excluded, unread, map_name, places, area_names = self._count_sources(
            round_set, team, spatial=spatial
        )
        other = "defender" if required == "attacker" else "attacker"
        same_team = {entry.id == round_set.team_id for entry in selected.values()}
        if not same_team:
            same_team = {team == round_set.team_id or name_key(team) == name_key(round_set.team_label or "")}
        needed = {required if own else other for own in same_team}
        # A round set that found no game of its team has no ID for it, and no rounds.
        if round_set.team_id is not None and needed != {round_set.side}:
            sides = " or ".join(side_label(side) for side in (required, other) if side in needed)
            raise ValueError(f"Choose a round set of {sides} rounds to count this team's {action}s.")

        area = self._named_place(area, area_names, map_name)
        by_site = (
            split_by == "area"
            if area is None
            else any(place.name == area and place.region == "Site" for place in places)
        )
        evidence, game_players, roster, available = self._utility_sources(
            selected, replays, excluded, None, listed=True
        )
        player_id, roster, missing_subject = self._count_player(player, roster, unread)
        if missing_subject:
            excluded.extend(exclude(ref, missing_subject) for ref in available)
            available = []
        labels = {}
        for entry in selected.values():
            self.find.check_time()
            if entry.id not in labels:
                labels[entry.id] = self.find.team_label(entry)
        if not labels:
            labels[team] = round_set.team_label if True in same_team and round_set.team_label else team
        rounds, missing = spike_rounds(
            available, replays, evidence, selected, action, places, by_site, self.find.check_time
        )
        excluded.extend(missing)
        sample = Sample(rounds=list(rounds), game_ids=[])
        rows_for = spike_rows(
            sample, rounds, labels, roster, player, player_id, area, split_by, action, self.find.check_time
        )
        rows = rows_for(list(refs_by_game), sample)
        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        who = recorded_names(roster).get(player_id, UNKNOWN_PLAYER) if player_id else player or "the team"
        counted = f"{who} {SPIKE_VERBS[action]}" + (f" at {area}" if area else "")
        over = "attack rounds" if action == "plant" else "defense rounds with a plant"
        location_rule = (
            "Sites use the same rule as Replay, based on where the player stood."
            if by_site
            else "The place is the nearest named place within 15 metres of where the player stood."
        )
        return SpikeCount(
            name=name,
            tool="spike",
            round_set=round_set.name,
            definition=f"Rounds where {counted} in {round_set.name} ({round_set.definition}).",
            filters={"action": action, "team": team, "player": player, "area": area, "split_by": split_by},
            games=games,
            rows=rows,
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Replay",
            action=action,
            split_by=split_by,
            map=map_name if sample.round_count else None,
            areas=list(area_names.values()),
            rule=(
                f"A round counts if the team, or the player counted, {SPIKE_VERBS[action]}, out of the team's {over}. "
                f"{location_rule}"
            ),
            game_players=game_players,
            team_names=list(dict.fromkeys(labels.values())),
            unplaced_rounds=unplaced_rounds(
                rounds, player_id, {member.game_id for member in roster} if player is not None else set(replays)
            )
            if split_by == "area" and area is None
            else [],
        )

    @validate_call
    def weapon_use(
        self,
        name: str,
        round_set: RoundSet,
        /,
        *,
        action: WeaponAction,
        team: str | None = None,
        player: str | None = None,
        gun: str | None = None,
        split_by: Literal["player"] | None = None,
    ) -> WeaponCount:
        if player is not None and split_by == "player":
            raise ValueError("Choose one player or split the count by player.")
        if gun is not None:
            if (known := GUNS_BY_KEY.get(name_key(gun))) is None:
                raise ValueError(f"No gun matches {gun!r}. Choose one of the game's guns.")
            gun = known

        team, refs_by_game, selected, replays, excluded, unread, *_ = self._count_sources(
            round_set, team, spatial=False
        )
        evidence, game_players, roster, available = self._utility_sources(
            selected, replays, excluded, None, listed=True, timed=False
        )
        if action == "had":
            records = had_rounds(replays, selected, roster, excluded, self.find.check_time)
        else:
            records = kill_rounds(available, replays, evidence, selected, self.find.check_time)
        player_id, roster, missing_subject = self._count_player(player, roster, unread)
        if missing_subject:
            excluded.extend(exclude(ref, missing_subject) for ref in records)
            records.clear()
        labels = {}
        for entry in selected.values():
            labels.setdefault(entry.id, self.find.team_label(entry))
        if not labels:
            labels[team] = round_set.team_label if team == round_set.team_id and round_set.team_label else team
        sample = Sample(rounds=list(records), game_ids=[])
        rows_for, unlisted = weapon_rows(
            records, labels, roster, player, player_id, gun, split_by, action, self.find.check_time
        )
        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        who = recorded_names(roster).get(player_id, UNKNOWN_PLAYER) if player_id else player or "the team"
        which = gun or "each gun"
        what = f"had {which} at the end of the buy phase" if action == "had" else f"got a kill with {which}"
        return WeaponCount(
            name=name,
            tool="weapon_use",
            round_set=round_set.name,
            definition=f"Rounds where {who} {what} in {round_set.name} ({round_set.definition}).",
            filters={"action": action, "team": team, "player": player, "gun": gun, "split_by": split_by},
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Economy" if action == "had" else "chat",
            action=action,
            split_by=split_by,
            rule=WEAPON_RULES[action],
            game_players=game_players,
            team_names=list(dict.fromkeys(labels.values())),
            unlisted=unlisted,
        )

    @validate_call
    def rounds_won(self, name: str, round_set: RoundSet, /, *, team: str | None = None) -> CountResult:
        if round_set.winner is not None:
            raise ValueError("Use a round set that wasn't chosen by who won.")
        team, refs_by_game, selected, replays, excluded, *_ = self._count_sources(round_set, team, spatial=False)
        wins = round_wins(replays, selected, excluded, self.find.check_time)
        sample = Sample(rounds=list(wins), game_ids=[])
        labels = {entry.id: self.find.team_label(entry) for entry in selected.values()}

        def rows_for(game_ids, scope):
            return win_rows(wins, labels, selected, game_ids, scope)

        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        return CountResult(
            name=name,
            tool="rounds_won",
            round_set=round_set.name,
            definition=f"Rounds won in {round_set.definition}.",
            filters={"team": team},
            games=games,
            rows=rows_for(refs_by_game, sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Replay",
        )

    @validate_call
    def kill_totals(
        self, name: str, round_set: RoundSet, /, *, kind: KillKind, team: str | None = None, player: str | None = None
    ) -> CountResult:
        team, refs_by_game, selected, replays, excluded, unread, *_ = self._count_sources(
            round_set, team, spatial=False
        )
        roster = []
        records = {}
        for game_id, (detail, data, refs) in replays.items():
            self.find.check_time()
            team_id = selected[game_id].id
            heat = collect_heat_evidence(detail, data)
            listed = {
                member.player_id: member.name
                for info in data.values()
                for member in info.roster
                if member.team_id == team_id
            }
            listed.update(
                {pid: name or listed.get(pid) for (tid, pid), (name, _) in heat.roster.items() if tid == team_id}
            )
            roster.extend(
                DuelCountPlayer(
                    game_id=game_id,
                    team_id=team_id,
                    player_id=pid,
                    player_name=label,
                    agent=known_agent(heat.roster.get((team_id, pid), (None, None))[1]),
                )
                for pid, label in listed.items()
                if names_a_player(pid)
            )
            records.update(player_rounds(heat, data, refs, kind, self.find.check_time))
        player_id, _, missing_subject = self._count_player(player, roster, unread)
        if missing_subject:
            excluded.extend(exclude(ref, missing_subject) for ref in records)
            records.clear()
            roster = []
        sample = Sample(rounds=list(records), game_ids=[])

        def rows_for(game_ids, scope):
            return total_rows(records, roster, kind, game_ids, scope, excluded, self.find.check_time, player_id)

        games, by_game, by_opponent, games_without_opponent = self._team_breakdown(
            refs_by_game, selected, sample, rows_for
        )
        return CountResult(
            name=name,
            tool="kill_totals",
            round_set=round_set.name,
            definition=f"{kind.capitalize()} in {round_set.definition}.",
            filters={"kind": kind, "team": team, "player": player},
            games=games,
            rows=rows_for(refs_by_game, sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="chat",
        )

    def _team_breakdown(self, refs_by_game, selected, sample, rows_for):
        games = self._game_labels(refs_by_game)
        team_ids = {entry.id for entry in selected.values()}
        counted_team = next(iter(team_ids)) if len(team_ids) == 1 else None
        by_game, by_opponent, games_without_opponent = self._breakdown(
            sample, games, counted_team, rows_for, "the result has no single team to name an opponent for"
        )
        return games, by_game, by_opponent, games_without_opponent

    def _breakdown(
        self,
        sample: Sample,
        labels: list[GameLabel],
        team_id: str | None,
        rows_for: Callable[[list[str], Sample], list[CountRow]],
        no_team: str,
    ) -> tuple[list[CountByGame], list[CountByOpponent], list[ExcludedGame]]:
        # A round set that spans several games is split per game, each of its games, including one in which no round
        # could be counted, and per opponent of the counted team. A game that no opponent split has is listed with
        # the reason, no_team when there is no counted team.
        if len(labels) < 2:
            return [], [], []
        round_groups: dict[str, list[RoundRef]] = defaultdict(list)
        for ref in sample.rounds:
            round_groups[ref.game_id].append(ref)

        by_game, by_opponent, without_opponent = [], [], []
        rows_by_game = {}
        opponents: dict[tuple[str, str], tuple[Team, list[str]]] = {}
        for label in labels:
            self.find.check_time()
            game_id = label.game_id
            here = Sample(rounds=round_groups[game_id], game_ids=[])
            rows = rows_for([game_id], here)
            rows_by_game[game_id] = rows
            by_game.append(CountByGame(game=label, rows=rows))
            if team_id is None:
                reason = no_team
            elif (game := self._game(game_id)) is None:
                reason = "game details not available"
            elif sum(team.id == team_id for team in game.teams) != 1:
                reason = "the counted team is not recorded once in this game"
            elif len(others := [team for team in game.teams if team.id != team_id]) != 1:
                reason = "this game does not record one other team"
            elif nonblank_text(others[0].id):
                opponents.setdefault(("id", others[0].id), (others[0], []))[1].append(game_id)
                continue
            elif name := nonblank_text(others[0].name):
                opponents.setdefault(("name", name), (others[0], []))[1].append(game_id)
                continue
            else:
                reason = "the opponent has neither an ID nor a name"
            without_opponent.append(ExcludedGame(label=label, reason=reason))

        for other, game_ids in opponents.values():
            self.find.check_time()
            if len(game_ids) == 1:
                rows = rows_by_game[game_ids[0]]
            else:
                over = Sample(rounds=[ref for game_id in game_ids for ref in round_groups[game_id]], game_ids=[])
                rows = rows_for(game_ids, over)
            by_opponent.append(CountByOpponent(opponent=self.find.team_label(other), game_ids=game_ids, rows=rows))
        return by_game, by_opponent, without_opponent

    def _economy_rows(
        self,
        games: Iterable[dict[str, TeamBuys]],
        sample: Sample,
        team_labels: dict[str, str],
        team_names: dict[str, str],
    ) -> list[CountRow]:
        combined: dict[str, TeamBuys] = {}
        sample_refs = set(sample.rounds)
        for evidence in games:
            self.find.check_time()
            # A team's denominator draws only from games it played. Leave out missing records in those games.
            for team_id, found in evidence.items():
                team = combined.setdefault(team_id, TeamBuys())
                team.buys.extend(found.buys)
                team.left_out.extend(
                    loss for loss in found.left_out if round_ref(loss.game_id, loss.round_number) in sample_refs
                )
        rows = []
        for team_id, team in combined.items():
            self.find.check_time()
            buys_by_kind = defaultdict(list)
            refs = []
            for buy in team.buys:
                self.find.check_time()
                buys_by_kind[buy.kind].append(buy)
                refs.append(round_ref(buy.game_id, buy.round_number))
            over = Sample(rounds=refs, game_ids=[])
            for kind in BUY_KINDS:
                buys = buys_by_kind[kind]
                rounds = [RoundMention(game_id=buy.game_id, round_number=buy.round_number) for buy in buys]
                lowest, highest = LOADOUT_VALUES[kind]
                rows.append(
                    EconomyRow(
                        label=f"{team_labels[team_id]}, {kind}",
                        # A team named like another team in the library is still called by its name in prose.
                        names=[team_names[team_id], kind],
                        team_id=team_id,
                        buy_level=kind,
                        min_loadout_value=lowest,
                        max_loadout_value=highest,
                        count=len(rounds) if over.round_count else None,
                        out_of=over.round_count,
                        rounds=rounds,
                        left_out=team.left_out,
                        sample=over,
                        buys=buys,
                    )
                )
        return rows

    @validate_call
    def economy(self, name: str, round_set: RoundSet, /, *, team: str | None = None) -> EconomyCount:
        # One team per result, the round set's team unless another is asked for, so a claim that names the other team
        # for context, as in "Cloud9 played an eco against Team Liquid", names one row of the result.
        if team is None:
            team = round_set.team_id
        matches_team = self.find.team_matcher(team)
        refs_by_game = self._rounds_by_game(round_set)
        evidence: dict[str, dict[str, TeamBuys]] = {}
        team_labels: dict[str, str] = {}
        team_names: dict[str, str] = {}
        kept, excluded = [], []

        for game_id, refs in refs_by_game.items():
            self.find.check_time()
            game = self._game(game_id)
            if game is None:
                excluded.extend(exclude(ref, "game no longer available") for ref in refs)
                continue
            matches = [(candidate, matches_team(candidate, game)) for candidate in game.teams]
            teams = [candidate for candidate, found in matches if found is True]
            if not teams or (team is not None and len(teams) > 1):
                if teams:
                    reason = "team is ambiguous"
                elif not matches or any(found is None for _, found in matches):
                    reason = "team not recorded"
                else:
                    reason = TEAM_NOT_IN_GAME
                excluded.extend(exclude(ref, reason) for ref in refs)
                continue

            game_buys = evidence[game_id] = {selected.id: TeamBuys() for selected in teams}
            for selected in teams:
                if selected.id not in team_labels:
                    team_labels[selected.id] = self.find.team_label(selected)
                    team_names[selected.id] = team_name(selected)
            replay, problem = self.find.read(game_id)
            if replay is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in refs)
                continue
            detail, _ = replay
            panel = economy(
                detail,
                team_id=teams[0].id if team is not None else None,
                round_numbers={ref.round_number for ref in refs},
                check_time=self.find.check_time,
            )
            buys = {(buy.round_number, buy.team_id): buy for buy in panel.buys or []}
            available = {record.number for record in detail.rounds or []}
            for ref in refs:
                self.find.check_time()
                if ref.round_number not in available:
                    excluded.append(exclude(ref, problem or "round records not available"))
                    continue
                counted = False
                for team_id, totals in game_buys.items():
                    buy = buys.get((ref.round_number, team_id))
                    if buy is None or buy.kind is None:
                        reason = "team buy not recorded" if buy is None else "team loadout value not recorded"
                        totals.left_out.append(exclude(ref, reason))
                    else:
                        counted = True
                        totals.buys.append(EconomyBuy(game_id=game_id, **buy.model_dump(exclude={"missing"})))
                if counted:
                    kept.append(ref)
                else:
                    excluded.append(exclude(ref, "loadout value not recorded for the selected teams"))

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            return self._economy_rows(
                (evidence[game_id] for game_id in game_ids if game_id in evidence), sample, team_labels, team_names
            )

        sample = Sample(rounds=kept, game_ids=[])
        games = self._game_labels(refs_by_game)
        # The opponents are the counted team's.
        counted_team = next(iter(team_labels)) if len(team_labels) == 1 else None
        no_team = (
            "the result counts more than one team, so it has no one opponent"
            if team_labels
            else "the result counts no team, so it has no opponent"
        )
        by_game, by_opponent, games_without_opponent = self._breakdown(sample, games, counted_team, rows_for, no_team)
        return EconomyCount(
            name=name,
            tool="economy",
            round_set=round_set.name,
            definition=f"Rounds by the buy level of {' and '.join(team_labels.values()) or team or 'each team'} in "
            f"{round_set.name} ({round_set.definition}).",
            filters={"team": team},
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            opens_in="Economy",
            rule=EconomyRule(
                pistol_rounds=RULE.pistol_rounds,
                min_half_buy_loadout=RULE.half_buy_from,
                min_full_buy_loadout=RULE.full_buy_from,
                max_half_buy_loadout=RULE.full_buy_from - 1,
                max_eco_loadout=RULE.half_buy_from - 1,
            ),
        )

    def _duel_rows(
        self,
        games: list[GameEvidence],
        sample: Sample,
        player_ids: frozenset[str],
        players: list[DuelCountPlayer],
        starts: dict[RoundRef, datetime | None],
    ) -> list[CountRow]:
        totals = count_duels(games, player_ids)
        players_by_id = defaultdict(list)
        for player in players:
            players_by_id[player.player_id].append(player)
        game_ids = {game.scope.game_id for game in games}
        # The rounds of the kills left out that don't say who one of their players was, with the player each names,
        # or a blank ID for one that names neither, as it may have been any pair's fight.
        unsure: dict[RoundRef, set[str]] = defaultdict(set)
        for game in games:
            for kill in game.excluded_kills:
                named = {player_id for player_id in (kill.killer_id, kill.victim_id) if names_a_player(player_id)}
                if len(named) < 2:
                    unsure[round_ref(kill.game_id, kill.round_number)].update(named or {""})
        rows = []
        for pair in totals.pairs:
            self.find.check_time()
            counted = [
                round_ref(game.game_id, number) for game in pair.counted_over.games for number in game.round_numbers
            ]
            # A round with such a kill that names one of the two, or no one, may hold a fight between them: the count
            # can't say whether they fought in it, or how often.
            doubtful = {ref for ref in counted if ref in unsure and unsure[ref] & {"", *pair.player_ids}}
            over = Sample(rounds=[ref for ref in counted if ref not in doubtful], game_ids=[])
            counted_refs = set(counted)
            # Only a game in which the two played on opposing teams can leave a round out for the pair. The rounds of
            # the other games are outside the pair's count, and the checker turns down a round any row left out.
            pair_games = {game.scope.game_id for game in games if pair.player_ids in game.pairs}
            labels = duel_labels(players, pair_games or game_ids)
            left_out = []
            for ref in sample.rounds:
                self.find.check_time()
                if ref.game_id not in pair_games:
                    continue
                if ref in doubtful:
                    left_out.append(exclude(ref, UNSURE_ROUND_REASON))
                elif ref not in counted_refs:
                    left_out.append(exclude(ref, "the records do not put both players on opposing teams in this round"))
            kept = [fight for fight in pair.fights if round_ref(fight.game_id, fight.round_number) not in doubtful]
            wins = Counter(fight.killer_id for fight in kept)
            fights = [duel_event(fight, starts) for fight in kept]
            fought_in = {(fight.game_id, fight.round_number) for fight in fights}
            rounds = [mention(ref) for ref in over.rounds if (ref.game_id, ref.round_number) in fought_in]
            fighters, playing = [], []
            for player_id in pair.player_ids:
                local = [player for player in players_by_id[player_id] if player.game_id in game_ids]
                fighters.append(labels.get(player_id, UNKNOWN_PLAYER))
                playing.extend(local)
            rows.append(
                DuelRow(
                    label=" against ".join(fighters),
                    names=fighters if UNKNOWN_PLAYER not in fighters else [],
                    player_ids=pair.player_ids,
                    players=playing,
                    count=len(rounds) if over.round_count else None,
                    out_of=over.round_count,
                    rounds=rounds,
                    left_out=left_out,
                    sample=over,
                    fight_count=len(kept) if over.round_count else None,
                    wins_by_player={player_id: wins[player_id] for player_id in pair.player_ids}
                    if over.round_count
                    else None,
                    fights=fights,
                )
            )
        return rows

    @validate_call
    def duels(
        self, name: str, round_set: RoundSet, /, *, player: str | None = None, against: str | None = None
    ) -> DuelCount:
        refs_by_game = self._rounds_by_game(round_set)
        evidence: dict[str, GameEvidence] = {}
        starts: dict[RoundRef, datetime | None] = {}
        kept, excluded, excluded_kills = [], [], []
        for game_id, refs in refs_by_game.items():
            self.find.check_time()
            if self._game(game_id) is None:
                excluded.extend(exclude(ref, "game no longer available") for ref in refs)
                continue
            replay, problem = self.find.read(game_id)
            if replay is None:
                excluded.extend(exclude(ref, problem or "round records not available") for ref in refs)
                continue
            detail, data = replay
            game = evidence[game_id] = collect_duel_evidence(
                detail, data, round_numbers={ref.round_number for ref in refs}, check_time=self.find.check_time
            )
            counted = set(game.scope.round_numbers)
            reasons = {round_.round_number: DUEL_ROUND_REASONS[round_.reason] for round_ in game.excluded_rounds}
            for ref in refs:
                self.find.check_time()
                number = ref.round_number
                if number in data:
                    starts[ref] = data[number].started_at
                if number in counted:
                    kept.append(ref)
                else:
                    excluded.append(exclude(ref, reasons.get(number, problem or "round records not available")))
            for kill in game.excluded_kills:
                event = duel_event(kill, starts)
                named = names_a_player(kill.killer_id) and names_a_player(kill.victim_id)
                reason = DUEL_KILL_REASONS[kill.reason] if named else UNNAMED_KILL_REASON
                excluded_kills.append(ExcludedDuelKill(**event.model_dump(exclude={"missing"}), reason=reason))

        players = roster_players(evidence.values())
        selectors = [selector for selector in (player, against) if selector is not None]
        # With no round to read there is no roster to look a player up in, and no fight to count.
        player_ids = frozenset(resolve_player(selector, players) for selector in selectors) if evidence else frozenset()
        if evidence and len(player_ids) != len(selectors):
            raise ValueError("Ask about two different players.")

        def rows_for(game_ids: list[str], sample: Sample) -> list[CountRow]:
            return self._duel_rows(
                [evidence[game_id] for game_id in game_ids if game_id in evidence], sample, player_ids, players, starts
            )

        sample = Sample(rounds=kept, game_ids=[])
        games = self._game_labels(refs_by_game)
        by_game, by_opponent, games_without_opponent = self._breakdown(
            sample, games, round_set.team_id, rows_for, "the round set has no team, so it has no opponent"
        )
        return DuelCount(
            name=name,
            tool="duels",
            round_set=round_set.name,
            definition=f"Rounds with a fight between opposing players in {round_set.name} ({round_set.definition}).",
            filters={"player": player, "against": against},
            games=games,
            rows=rows_for(list(refs_by_game), sample),
            by_game=by_game,
            by_opponent=by_opponent,
            games_without_opponent=games_without_opponent,
            sample=sample,
            excluded_rounds=excluded,
            excluded_kills=excluded_kills,
            opens_in="Duels",
        )
