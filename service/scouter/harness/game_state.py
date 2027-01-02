"""Describe the review at the question's moment using the same record as Replay."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from math import ceil, floor

from ..abilities import ability_name
from ..economy import buy_kind
from ..feed import RoundData
from ..models import Cast, ClockStretch, Kill, PlayerSample, Position, RoundClock, RoundEvent, Side, Spike
from ..places import MapPlace, nearest_place, places_for_map
from ..round_clock import PLANT
from ..score import running_score
from ..store import DuelView, MapPart, SnapshotView, StatsMapView
from ..teams import nonblank_text
from ..utility import recorded_side
from .results import GameRow
from .source import GameReplay

MAX_EVENTS = 36
PARTS = {
    "replay_map": "Replay - map",
    "round_team": "Replay - round roster",
    "utility_map": "Utility - map",
    "utility_choice": "Utility - abilities",
    "utility_places": "Utility - by place",
    "heat_map": "Heatmap - map",
    "heat_player": "Heatmap - player map",
    "heat_players": "Heatmap - Each player",
    "heat_notes": "Heatmap - key and notes",
    "duel": "Stats - Duels",
    "duels_table": "Stats - Duels, all players",
    "economy_team": "Stats - Economy, team buy",
    "economy_player": "Stats - Economy, player loadout",
    "economy_chart": "Stats - Economy, loadouts by round",
}
SIDE_WORDS = {"attacker": "attack", "defender": "defense"}
PART_WORDS = {None: "whole round", "before_plant": "before the plant", "after_plant": "after the plant"}
PICKUPS = {"player-completed-pickupbomb", "player-pickedup-bomb", "player-pickedup-item"}
# Only the player holding the spike can start a plant, so a plant start names the carrier too.
PLANT_START = "player-started-plantbomb"
DROPS = {"player-completed-dropbomb", "player-dropped-bomb", "player-dropped-item"}
DEFUSE = "player-completed-defusebomb"
EXPLODE = "player-completed-explodebomb"


@dataclass(frozen=True)
class ReviewContext:
    text: str
    opponent_side: Side | None = None


def _time_label(seconds: float) -> str:
    minutes, seconds = divmod(floor(seconds), 60)
    return f"{minutes}:{seconds:02}"


def _stretch_at(clock: RoundClock | None, seconds: float) -> ClockStretch | None:
    if clock is None or not clock.stretches:
        return None
    return next((item for item in reversed(clock.stretches) if item.starts <= seconds), clock.stretches[0])


def _clock_words(clock: RoundClock | None, seconds: float) -> str:
    stretch = _stretch_at(clock, seconds)
    if clock is None or stretch is None:
        return "Time left unknown. The round's clock was not recorded."
    match stretch.shows:
        case "spike_defused":
            return "Spike defused"
        case "spike_detonated":
            return "Spike exploded"
        case "round_over":
            return "Round over"
    if stretch.zero_at is None:
        unknown = {
            "buy_phase": "Buy phase: time left unknown",
            "round": "Time left in the round unknown",
            "spike": "Spike planted: time left unknown",
        }
        return f"{unknown[stretch.shows]}. {stretch.unknown or 'The clock end was not recorded.'}"
    # Match the Replay's countdown: round to milliseconds before rounding up to a displayed second.
    milliseconds = floor((stretch.zero_at - seconds) * 1000 + 0.5)
    left = _time_label(ceil(max(0, milliseconds) / 1000))
    match stretch.shows:
        case "buy_phase":
            return f"Buy phase: {left} left"
        case "round":
            return f"{left} left in the round"
        case "spike":
            return f"Spike planted: {left} of {_time_label(clock.spike_seconds)} left"


def _selection(view: SnapshotView) -> tuple[int | None, float | None]:
    if view.kind in ("replay_map", "round_team"):
        return view.round_number, view.seconds
    if view.kind in ("economy_team", "economy_player"):
        moment = view.moment
        return view.round_number, moment.seconds if moment and moment.round_number == view.round_number else None
    return (view.moment.round_number, view.moment.seconds) if view.moment else (None, None)


def _named(names: dict[str, str], id_: str | None, fallback: str) -> str:
    return names.get(id_, fallback) if id_ is not None else fallback


def _view_words(view: SnapshotView, teams: dict[str, str], players: dict[str, str]) -> str:
    if isinstance(view, StatsMapView):
        words = [f"Stats - {view.stats.title()} map"]
    else:
        words = [PARTS[view.kind]]
    if isinstance(view, MapPart):
        words.append("whole map" if view.region is None else "map area")
    if view.kind in ("round_team", "economy_team", "economy_player"):
        words.append(_named(teams, view.team_id, "team name unknown"))
    if view.kind in ("economy_team", "economy_player"):
        words.append(f"round {view.round_number}")
    if view.kind == "economy_player":
        words.append(_named(players, view.player_id, "player name unknown"))
    pair = view if isinstance(view, DuelView) else view.pair if isinstance(view, StatsMapView) else None
    if pair:
        left = _named(players, pair.row_player_id, "player name unknown")
        right = _named(players, pair.col_player_id, "player name unknown")
        words.append(f"{left} vs {right}")
    if view.kind == "stats_map" and view.stats == "economy" and view.moment:
        words.append(f"round {view.moment.round_number}")
    if view.kind in (
        "utility_map",
        "utility_choice",
        "utility_places",
        "heat_map",
        "heat_player",
        "heat_players",
        "heat_notes",
    ):
        choice = view.utility if hasattr(view, "utility") else view.heatmap
        words.append(_named(teams, choice.team_id, "all teams" if choice.team_id is None else "team name unknown"))
        if choice.player_id:
            words.append(_named(players, choice.player_id, "player name unknown"))
        words += [SIDE_WORDS.get(choice.side, "both sides"), PART_WORDS[choice.part]]
    if view.kind in ("utility_map", "utility_choice", "utility_places"):
        choice = view.utility
        if choice.ability_id:
            words.append(ability_name(choice.agent, choice.ability_id) or "ability name unknown")
        if choice.place:
            words.append(choice.place)
    if view.kind in ("heat_map", "heat_player", "heat_players", "heat_notes"):
        choice = view.heatmap
        words.append(choice.kind)
        if choice.rounds is not None:
            rounds = ", ".join(str(number) for number in sorted(set(choice.rounds)))
            words.append(f"picked rounds {rounds}" if rounds else "no rounds picked")
        if choice.other_games:
            words.append(f"this game and {len(choice.other_games)} more")
    return "Looking at: " + ", ".join(words)


def _place(places: list[MapPlace], position: Position | None) -> str:
    name, status = nearest_place(places, position)
    return (
        name
        or {
            "no_position": "position not recorded",
            "no_named_places": "map has no named places",
            "elsewhere": "outside the named places",
        }[status]
    )


def _player_words(
    name: str,
    team: str,
    agent: str | None,
    current: PlayerSample | None,
    spot: PlayerSample | None,
    seen: datetime | None,
    moment: datetime,
    places: list[MapPlace],
) -> str:
    status = {None: "status unknown", True: "alive", False: "dead"}[current.alive if current else None]
    where = _place(places, spot.position if spot else None)
    if seen:
        where = f"last recorded at {where} ({(moment - seen).total_seconds():.1f}s earlier)"
    gun = current.weapon if current and current.weapon else "gun not recorded"
    abilities = "abilities not recorded"
    if current and current.abilities is not None:
        charges = []
        for ability in current.abilities:
            label = ability_name(agent, ability.id) or "unknown ability"
            left = str(ability.charges) if ability.charges is not None else "charges unknown"
            charges.append(f"{label}: {left}")
        abilities = "abilities left: " + (", ".join(charges) or "none")
    return f"{name} ({team}, {agent or 'agent unknown'}): {status}, {where}, {gun}, {abilities}"


def _event_words(
    event: RoundEvent,
    start: datetime,
    places: list[MapPlace],
    names: dict[str, str],
    agents: dict[str, str],
    victim_spot: PlayerSample | None,
    victim_seen: datetime | None,
) -> str | None:
    when = _time_label((event.at - start).total_seconds())
    if isinstance(event, Kill):
        killer = _named(names, event.killer_id, "Unknown player")
        victim = _named(names, event.victim_id, "unknown player")
        gun = (
            f"with {event.weapon}" if event.weapon else "gun not recorded" if event.weapon_unknown else "without a gun"
        )
        if victim_spot and victim_seen:
            age = (event.at - victim_seen).total_seconds()
            where = f"{victim} last recorded at {_place(places, victim_spot.position)} ({age:.1f}s before the kill)"
        else:
            where = "kill position not recorded"
        return f"{when} {killer} killed {victim} ({gun}). {where}."
    player = _named(names, event.player_id, "Unknown player")
    if isinstance(event, Cast):
        ability = ability_name(agents.get(event.player_id), event.ability_id) or "an unknown ability"
        return f"{when} {player} used {ability}. Where the player stood: {_place(places, event.cast_position)}."
    match event.action.lower():
        case action if action in PICKUPS:
            return f"{when} {player} picked up the spike."
        case action if action in DROPS:
            return f"{when} {player} dropped the spike."
        case action if action == PLANT_START:
            return f"{when} {player} started planting the spike."
        case action if action == PLANT:
            site = event.site or f"site unknown ({event.missing.get('site', 'the plant site was not recorded')})"
            return f"{when} {player} planted the spike - {site}."
        case action if action == DEFUSE:
            return f"{when} {player} defused the spike."
        case action if action == EXPLODE:
            return f"{when} Spike exploded."
    return None


def _timeline_words(
    data: RoundData,
    game_id: str,
    start: datetime,
    moment: datetime,
    places: list[MapPlace],
    names: dict[str, str],
    agents: dict[str, str],
    teams: dict[str, str],
) -> list[str]:
    timeline = data.timeline(game_id, every_player=True)
    if timeline.players is None and not timeline.events:
        return ["Round timeline not recorded."]
    roster_names = {p.player_id: name for p in timeline.roster if (name := nonblank_text(p.name))}
    roster_teams = {p.player_id: p.team_id for p in timeline.roster}
    names = names | roster_names
    current: dict[str, PlayerSample] = {}
    spots: dict[str, PlayerSample] = {}

    def track(sample: PlayerSample) -> None:
        current[sample.player_id] = sample
        earlier = spots.get(sample.player_id)
        # A later sample can carry the same place forward with a change to another field.
        if sample.position is not None and (earlier is None or earlier.position != sample.position):
            spots[sample.player_id] = sample

    def seen(player_id: str, by: datetime) -> datetime | None:
        """When the player was last recorded in the place `spots` has for them, which can be after they got there."""
        spot = spots.get(player_id)
        if spot is None:
            return None
        stood = (still.at for still in timeline.still if still.there and still.player_id == player_id)
        return max([spot.at, *(at for at in stood if spot.at < at <= by)])

    samples = iter(sample for sample in timeline.players or [] if start <= sample.at <= moment)
    sample = next(samples, None)
    events = []
    carrier = None
    for event in timeline.events or []:
        if not event.time_recorded or not start <= event.at <= moment:
            continue
        while sample is not None and sample.at <= event.at:
            track(sample)
            sample = next(samples, None)
        if isinstance(event, Spike):
            action = event.action.lower()
            if action in PICKUPS or action == PLANT_START:
                carrier = event.player_id
            elif action in DROPS or action in (PLANT, DEFUSE, EXPLODE):
                carrier = None
        elif isinstance(event, Kill) and event.victim_id == carrier:
            carrier = None
        victim_spot = spots.get(event.victim_id) if isinstance(event, Kill) else None
        event_agents = agents
        if isinstance(event, Cast) and (caster := current.get(event.player_id)) and caster.agent:
            event_agents = agents | {event.player_id: caster.agent}
        victim_seen = seen(event.victim_id, event.at) if isinstance(event, Kill) else None
        if line := _event_words(event, start, places, names, event_agents, victim_spot, victim_seen):
            events.append(line)
    while sample is not None:
        track(sample)
        sample = next(samples, None)

    lines = []
    for player_id in dict.fromkeys([*(player.player_id for player in timeline.roster), *current]):
        state = current.get(player_id)
        name = nonblank_text(state.name if state else None) or names.get(player_id, "Unknown player")
        agent = nonblank_text(state.agent if state else None) or agents.get(player_id)
        team_id = state.team_id if state else roster_teams.get(player_id)
        team = teams.get(team_id, "team unknown") if team_id else "team unknown"
        spot = spots.get(player_id)
        lines.append(_player_words(name, team, agent, state, spot, seen(player_id, moment), moment, places))
    if not lines:
        lines.append("Player records missing.")
    if carrier is not None:
        lines.append(f"Spike carrier: {_named(names, carrier, 'player name unknown')}.")
    lines.append("So far this round:")
    if len(events) > MAX_EVENTS:
        lines.append(f"{len(events) - MAX_EVENTS} earlier events left out.")
    if events:
        lines.extend(events[-MAX_EVENTS:])
    else:
        lines.append(
            "Round events not recorded."
            if timeline.events is None
            else "No timed kills, ability uses or spike actions recorded yet."
        )
    return lines


def open_round(view: SnapshotView | None) -> int | None:
    """The number of the round open in the review, if one is."""
    return _selection(view)[0] if view is not None else None


def build_review_context(
    view: SnapshotView | None,
    highlighted: list[str],
    game: GameRow,
    replay: GameReplay | None,
    opponent_id: str,
) -> ReviewContext:
    if view is None:
        return ReviewContext("Looking at: review view was not provided.")
    players = game.players or []
    names = {p.player_id: name for p in players if p.player_id and (name := nonblank_text(p.player_name))}
    agent_sets: dict[str, set[str]] = {}
    for player in players:
        if player.player_id and (agent := nonblank_text(player.agent)):
            agent_sets.setdefault(player.player_id, set()).add(agent)
    agents = {pid: next(iter(choices)) for pid, choices in agent_sets.items() if len(choices) == 1}
    teams = {t.id: nonblank_text(t.name) or "Unknown team" for t in replay[0].game.teams} if replay else {}
    lines = [_view_words(view, teams, names)]
    if highlighted:
        lines.append("Highlighted places: " + ", ".join(highlighted))
    number, seconds = _selection(view)
    if number is None:
        return ReviewContext("\n".join([*lines, "Game state unavailable: no round is selected in this view."]))
    rounds = {r.number: r for r in replay[0].rounds or []} if replay else {}
    if (record := rounds.get(number)) is None:
        return ReviewContext("\n".join([*lines, f"Game state unavailable: round {number} is not in the record."]))
    side = next((recorded_side(t.side) for t in record.teams if t.team_id == opponent_id), None)
    if seconds is None:
        lines.append(f"Game state at round {number}: no moment selected.")
    else:
        lines += [f"Game state at round {number}, {_time_label(seconds)}:", _clock_words(record.clock, seconds)]
    if number == 1:
        score = ", ".join(f"{team} 0" for team in teams.values())
    else:
        scores = running_score(((n, r.winner_team_id) for n, r in rounds.items() if n < number), list(teams))
        before = scores.get(number - 1)
        score = ", ".join(f"{teams[item.team_id]} {item.rounds_won}" for item in before) if before else ""
    lines.append(f"Score before the round: {score or 'unknown (earlier round results missing)'}.")
    round_teams = {t.team_id: t for t in record.teams}
    stretch = _stretch_at(record.clock, seconds) if seconds is not None else None
    # The buy is the loadout at the end of the buy phase, so it is told once the moment is known to be past it.
    # Without the barrier drop, a moment before the plant or the round's end may still be in the buy phase. A buy
    # missing from the record is still said to be missing.
    buying = stretch is not None and stretch.shows == "buy_phase"
    unsure = seconds is not None and (stretch is None or stretch.shows == "round" and stretch.unknown is not None)
    for id_, name in teams.items():
        team = round_teams.get(id_)
        team_side = SIDE_WORDS.get(recorded_side(team.side), "side unknown") if team else "side unknown"
        kind = buy_kind(number, team.loadout_value) if team else None
        buy = kind.capitalize() if kind else "buy not recorded"
        if kind not in (None, "pistol") and buying:
            buy = "buy not final until the buy phase ends"
        elif kind not in (None, "pistol") and unsure:
            buy = "buy left out, as the record can't show whether the buy phase was over"
        if kind == "pistol":
            buy = "Pistol round"
            if team.loadout_value is None:
                buy += " (buy not recorded)"
        lines.append(f"{name}: {team_side}, {buy}.")
    if seconds is not None:
        data = replay[1].get(number)
        if data is None or record.started_at is None:
            lines.append(
                "Round timeline unavailable: "
                + ("the round's start was not recorded." if record.started_at is None else "no timeline was recorded.")
            )
        elif data.times_unusable:
            lines.append("Round timeline unavailable at this moment: some event times are missing or out of order.")
        else:
            moment = record.started_at + timedelta(seconds=seconds)
            lines.extend(
                _timeline_words(
                    data,
                    game.label.game_id,
                    record.started_at,
                    moment,
                    places_for_map(game.label.map),
                    names,
                    agents,
                    teams,
                )
            )
    return ReviewContext("\n".join(" ".join(line.split()) for line in lines), side)
