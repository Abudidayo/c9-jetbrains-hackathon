from collections.abc import Iterable
from compression import zstd
from dataclasses import dataclass, field
from pathlib import Path

import orjson

from .catalog import Entry
from .models import (
    Ability,
    Cast,
    GameDetail,
    Kill,
    PlayerSample,
    Position,
    Round,
    RoundEvent,
    RoundTeam,
    Spike,
    Timeline,
)


def records(path: Path):
    if path.suffix == ".json":  # The small, hand-written sample is a readable JSON array.
        yield from orjson.loads(path.read_bytes())
    else:
        with zstd.open(path, "rb") as stream:
            for line in stream:
                yield orjson.loads(line)


def position(value: dict | None) -> Position | None:
    if value and value.get("x") is not None and value.get("y") is not None:
        return Position(x=value["x"], y=value["y"])
    return None


def supplement_positions(entry: Entry) -> dict:
    if not entry.supplement or not entry.supplement.is_file():
        return {}
    return {
        cast["grid_event_id"]: position((cast.get("interpolated") or {}).get("position"))
        for cast in records(entry.supplement)
        if cast["game_id"] == entry.grid_id and cast.get("in_grid")
    }


def reported_event(event, at, supplement):
    kind = event["type"]
    actor = event.get("actor") or {}
    target = event.get("target") or {}
    if kind == "player-used-ability":
        state = actor.get("state") or {}
        precise = supplement.get(event["id"])
        point = precise or position(state.get("position") or (state.get("game") or {}).get("position"))
        return Cast(
            at=at,
            player_id=actor["id"],
            ability_id=target["id"],
            charges_left=(target.get("state") or {}).get("charges"),
            cast_position=point,
            position_source="supplement" if precise else "feed" if point else None,
        )
    if kind in {"player-killed-player", "player-teamkilled-player", "player-selfkilled-player"}:
        return Kill(at=at, killer_id=actor["id"], victim_id=target["id"])
    if "Bomb" in kind:
        return Spike(at=at, action=kind, player_id=actor.get("id") if actor.get("type") == "player" else None)
    return None


def player_state(old: dict, patch: dict, full: bool) -> dict:
    state = {} if full else old.copy()
    for key in ("name", "position", "alive"):
        if key in patch:
            state[key] = patch[key]
    if "character" in patch:
        character = patch["character"] or {}
        state["agent"] = character.get("name") or character.get("id")
    if "abilities" in patch:
        abilities = dict(state.get("abilities") or {})
        for ability in patch["abilities"] or []:
            key = ability["id"]
            if "charges" in ability or key not in abilities:
                abilities[key] = ability.get("charges")
        state["abilities"] = abilities if patch["abilities"] is not None else None
    return state


@dataclass
class RoundData:
    number: int
    started_at: str | None = None
    ended_at: str | None = None
    winner: str | None = None
    reason: str | None = None
    sides: dict = field(default_factory=dict)
    economy: dict = field(default_factory=dict)
    states: dict = field(default_factory=dict)
    samples: list[PlayerSample] = field(default_factory=list)
    actions: list[RoundEvent | None] = field(default_factory=list)
    reversals: dict[tuple, list[int]] = field(default_factory=dict)

    def observe_players(self, teams, at, full):
        for team in teams:
            for patch in team.get("players") or []:
                player_id = patch["id"]
                old = self.states.get(player_id, {})
                state = player_state(old, patch, full)
                if state == old:
                    continue
                self.states[player_id] = state
                abilities = state.get("abilities")
                self.samples.append(
                    PlayerSample(
                        at=at,
                        player_id=player_id,
                        team_id=team["id"],
                        name=state.get("name"),
                        agent=state.get("agent"),
                        position=position(state.get("position")),
                        alive=state.get("alive"),
                        abilities=[Ability(id=k, charges=v) for k, v in abilities.items()]
                        if abilities is not None
                        else None,
                    )
                )

    def observe_event(self, event, at, supplement):
        kind = event["type"]
        key = (kind.replace("-!", "-"), (event.get("actor") or {}).get("id"), (event.get("target") or {}).get("id"))
        if "-!" in kind:
            matching = self.reversals.get(key)
            if matching:
                self.actions[matching.pop()] = None
        elif action := reported_event(event, at, supplement):
            self.reversals.setdefault(key, []).append(len(self.actions))
            self.actions.append(action)

    def summary(self, game):
        teams = []
        for team in game.teams:
            economy = self.economy.get(team.id, {})
            teams.append(
                RoundTeam(
                    team_id=team.id,
                    side=self.sides.get(team.id),
                    credits=economy.get("money"),
                    loadout_value=economy.get("loadoutValue"),
                )
            )
        return Round(
            number=self.number,
            started_at=self.started_at,
            ended_at=self.ended_at,
            winner_team_id=self.winner,
            end_reason=self.reason,
            teams=teams,
        )

    def timeline(self, game_id):
        return Timeline(
            game_id=game_id,
            round_number=self.number,
            players=sorted(self.samples, key=lambda p: p.at) or None,
            events=sorted((e for e in self.actions if e), key=lambda e: e.at) if self.started_at else None,
        )


def game_events(envelopes: Iterable, entry: Entry):
    """Select the requested feed session and map, even when full snapshots include earlier maps."""
    session = 0
    current_game = None
    for envelope in envelopes:
        events = envelope["events"]
        if not session or any(e["type"] == "grid-started-feed" for e in events):
            session += 1
            current_game = None
        if session > entry.session:
            break
        if session != entry.session:
            continue
        for event in events:
            kind = event["type"]
            games = (event.get("seriesState") or {}).get("games") or []
            changed = (event.get("seriesStateDelta") or {}).get("games") or []
            if kind in {"series-started-game", "series-!started-game", "series-ended-game"}:
                current_game = event["target"]["id"]
            elif kind in {"game-started-round", "game-ended-round", "game-!started-round"}:
                current_game = event["actor"]["id"]
            elif changed:
                current_game = changed[-1]["id"]
            elif len(games) == 1:
                current_game = games[0]["id"]
            if current_game == entry.grid_id:
                state = next((g for g in games if g["id"] == entry.grid_id), {})
                yield envelope["occurredAt"], event, state


def round_number(target: dict) -> int | None:
    number = (target.get("state") or {}).get("sequenceNumber")
    if number is not None:
        return number
    suffix = target.get("id", "").rsplit("-", 1)[-1]
    return int(suffix) if suffix.isdigit() else None


def read_game(entry: Entry) -> tuple[GameDetail, dict[int, RoundData]]:
    supplement = supplement_positions(entry)
    rounds = {}
    current = None
    final_segments = []
    for at, event, game in game_events(records(entry.feed), entry):
        kind = event["type"]
        full = event.get("includesFullState", False)
        if full and "segments" in game:
            final_segments = game["segments"] or []
        target = event.get("target") or {}
        if kind == "game-!started-round":
            number = round_number(target)
            rounds.pop(number, None)
            if current and current.number == number:
                current = None
            continue
        if kind == "game-!ended-round":
            current = rounds.get(round_number(target))
            if current:
                current.ended_at = None
        if kind == "game-started-round":
            number = round_number(target)
            current = RoundData(number, started_at=at) if number is not None else None
            if current:
                rounds[number] = current
        if current is None:
            continue
        teams = game.get("teams") or []
        if kind == "round-!ended-freezetime":
            current.economy.clear()
        elif kind == "round-ended-freezetime" and full:
            current.economy = {t["id"]: {"money": t.get("money"), "loadoutValue": t.get("loadoutValue")} for t in teams}
        for team in teams:
            if team.get("side"):
                current.sides[team["id"]] = team["side"]
        current.observe_players(teams, at, full)
        current.observe_event(event, at, supplement)
        if kind == "game-ended-round":
            current.ended_at = at
            current = None

    for segment in final_segments:
        if segment.get("type") != "round":
            continue
        number = segment["sequenceNumber"]
        if number not in rounds:
            rounds[number] = RoundData(number)
        result = rounds[number]
        for team in segment.get("teams") or []:
            if team.get("side"):
                result.sides[team["id"]] = team["side"]
            if team.get("won"):
                result.winner = team["id"]
                result.reason = team.get("winType") or None

    summaries = [rounds[n].summary(entry.game) for n in sorted(rounds)]
    return GameDetail(game=entry.game, rounds=summaries or None), rounds
