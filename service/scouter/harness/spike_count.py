"""Completed spike actions and the rounds they can be counted over."""

from collections import defaultdict
from dataclasses import dataclass, replace
from typing import Literal

from pydantic import Field

from ..duels import names_a_player
from ..feed import RoundData
from ..models import RoundRef, Spike, UsualTime
from ..places import nearest_place, plant_site
from ..teams import nonblank_text
from ..utility import PLANT_ACTION, GameEvidence, seconds_since, shown, usual_time
from .ability_count import UNKNOWN_PLAYER, time_text
from .find import exclude, given_reasons, round_ending, site_reason, spike_was_planted, unsure_end
from .results import CountResult, CountRow, DuelCountPlayer, ExcludedRound, RoundMention, Sample

type SpikeAction = Literal["plant", "defuse"]
type SpikeSplit = Literal["area", "player"]

SPIKE_VERBS = {"plant": "planted the spike", "defuse": "defused the spike"}
DEFUSE_ACTION = "player-completed-defusebomb"


class SpikeRow(CountRow):
    subject: str
    team_id: str
    player_id: str | None = Field(description="The row counts the team or the requested player was not recorded.")
    area: str | None = Field(description="The row does not select a named place.")
    usual_time: UsualTime | None = Field(
        description="The row counts defuses or no plant had a time after the barriers dropped."
    )
    time_text: str | None = Field(
        description="The row counts defuses or no plant had a time after the barriers dropped."
    )


class SpikeCount(CountResult):
    action: SpikeAction
    split_by: SpikeSplit | None = Field(description="The rows are not split by place or player.")
    map: str | None = Field(description="No map was needed or no rounds were available on the map.")
    areas: list[str]
    rule: str
    game_players: list[DuelCountPlayer]
    team_names: list[str]
    # In a count split by place, the rounds of the action no place's row can have, with the reason.
    unplaced_rounds: list[ExcludedRound]


@dataclass(frozen=True)
class SpikeUse:
    """The round's plant or defuse. `player_id` is the player the records name, also when `player_unknown` says why it
    can't count for them."""

    player_id: str | None
    player_unknown: str | None
    area: str | None
    area_unknown: str | None
    seconds: float | None
    after_barriers: float | None

    def misses(self, player_id: str | None, area: str | None) -> bool:
        return (None not in (player_id, self.player_id) and player_id != self.player_id) or (
            area is not None and self.area_unknown is None and area != self.area
        )


@dataclass(frozen=True)
class SpikeRound:
    team_id: str
    use: SpikeUse | None


def with_listed_players(game: GameEvidence, team_ids: set[str], rounds: dict[int, RoundData]) -> GameEvidence:
    """The game with the players no round shows on a team, but its own list of players does, such as the list at its
    start. A team the rounds give a player is kept."""
    game = replace(
        game, roster=game.roster.copy(), team_of=game.team_of.copy(), ambiguous_players=game.ambiguous_players.copy()
    )
    names = {}
    listed = defaultdict(set)
    for data in rounds.values():
        for member in data.roster:
            if name := nonblank_text(member.name):
                names.setdefault(member.player_id, name)
        for player_id, teams in data.roster_teams.items():
            listed[player_id] |= {team_id for team_id in teams if nonblank_text(team_id)}
    listed.update({player_id: {team_id} for player_id, team_id in game.team_of.items()})
    shown_in_rounds = {player_id for _, player_id, _ in game.roster}
    for player_id, teams in listed.items():
        if player_id in shown_in_rounds or not names_a_player(player_id):
            continue
        if len(teams) > 1:
            game.ambiguous_players.add(player_id)
        for team_id in teams & team_ids:
            if len(teams) == 1:
                game.team_of[player_id] = team_id
            game.roster[team_id, player_id, None] = names.get(player_id)
    return game


def spike_rounds(available, replays, evidence, selected, action, places, by_site, check_time):
    records = {}
    excluded = []
    rounds_by_game = {
        game_id: {round_.number: round_ for round_ in detail.rounds or []} for game_id, (detail, *_) in replays.items()
    }
    target = PLANT_ACTION if action == "plant" else DEFUSE_ACTION
    verb = "planted" if action == "plant" else "defused"
    for ref in available:
        check_time()
        game_id, number = ref.game_id, ref.round_number
        _, data, _ = replays[game_id]
        info = data[number]
        round_ = rounds_by_game[game_id][number]
        spikes = []
        for event in info.timeline(game_id).events or []:
            check_time()
            if isinstance(event, Spike):
                spikes.append(event)
        event = next((event for event in spikes if event.action.lower() == target), None)
        if action == "defuse":
            if not any(event.action.lower() == PLANT_ACTION for event in spikes) and not spike_was_planted(
                round_, info, spikes
            ):
                excluded.append(exclude(ref, unsure_end(info) or "there was no plant in this round"))
                continue
            happened = any(round_ending(reason) == "defused" for reason in [round_.end_reason, *given_reasons(info)])
            missing = "the defuse was not recorded" if happened else unsure_end(info)
        else:
            missing = "spike plant not recorded" if spike_was_planted(round_, info, spikes) else unsure_end(info)
        team_id = selected[game_id].id
        use = None
        if event is None:
            if missing:
                excluded.append(exclude(ref, missing))
                continue
        else:
            pid = event.player_id if event.player_id and names_a_player(event.player_id) else None
            actor_team = evidence[game_id].team_of.get(pid)
            if actor_team is not None and actor_team != team_id:
                excluded.append(exclude(ref, f"the records put the player who {verb} on the other team"))
                continue
            unknown = None
            if pid is None:
                unknown = f"the records do not say who {verb}"
            elif pid in evidence[game_id].ambiguous_players:
                unknown = f"the records put the player who {verb} on more than one team"
            elif actor_team is None:
                unknown = f"the team of the player who {verb} was not recorded"
            area_unknown = None
            if by_site:
                # The defuser stands at the planted spike, so the same site rule applies to their position.
                place, status = plant_site(places, event.actor_position)
                if status != "named":
                    area_unknown = site_reason(status, verb)
            else:
                place, status = nearest_place(places, event.actor_position)
                if status == "no_position":
                    area_unknown = no_position(verb)
            seconds = shown(seconds_since(info.started_at, event.at)) if event.time_recorded else None
            after_barriers = (
                seconds_since(info.barriers_dropped_at, event.at)
                if action == "plant" and event.time_recorded and info.barriers_dropped_at is not None
                else None
            )
            use = SpikeUse(pid, unknown, place, area_unknown, seconds, after_barriers)
        records[ref] = SpikeRound(team_id, use)
    return records, excluded


def no_position(who: str) -> str:
    return f"no position was recorded for the player who {who}"


def unplaced_rounds(
    records: dict[RoundRef, SpikeRound], player_id: str | None, game_ids: set[str]
) -> list[ExcludedRound]:
    return [
        exclude(ref, use.area_unknown)
        for ref, record in records.items()
        if ref.game_id in game_ids
        and (use := record.use) is not None
        and use.area_unknown is not None
        and not use.misses(player_id, None)
    ]


def spike_rows(sample, records, labels, roster, player, player_id, area, split_by, action, check_time):
    """Keep the total's groups in every split, except where a player was absent from the roster."""
    members = defaultdict(dict)
    for member in roster:
        check_time()
        games = members[member.team_id, member.player_id]
        games[member.game_id] = nonblank_text(member.player_name) or games.get(member.game_id)
    groups = {}
    for team_id, label in labels.items():
        check_time()
        team_rounds = [ref for ref in sample.rounds if records[ref].team_id == team_id]
        players = [player_id]
        if split_by == "player":
            players = [pid for tid, pid in members if tid == team_id]
        for pid in players:
            check_time()
            games = members.get((team_id, pid), {})
            if player_id is not None and not games:
                continue
            subject = next((name for name in games.values() if name), None) or (
                UNKNOWN_PLAYER if pid is not None else player or label
            )
            places = set()
            possible = False
            for ref in team_rounds:
                check_time()
                use = records[ref].use
                if use is None or use.misses(pid, area) or (pid is not None and ref.game_id not in games):
                    continue
                possible = True
                if use.area is not None:
                    places.add(use.area)
            if split_by == "player" and not possible:
                continue
            # Without a named site, keep the overall count and report its unplaced actions separately.
            areas = sorted(places) if split_by == "area" and places else [area]
            for place in areas:
                groups[team_id, pid, place] = subject, games

    verb = SPIKE_VERBS[action]

    def rows_for(game_ids: list[str], scope: Sample) -> list[CountRow]:
        rows = []
        scoped_games = set(game_ids)
        for (team_id, pid, place), (subject, games) in groups.items():
            check_time()
            if pid is not None and not games.keys() & scoped_games:
                continue
            counted, over, left_out, times = [], [], [], []
            for ref in scope.rounds:
                check_time()
                record = records[ref]
                if record.team_id != team_id:
                    continue
                use = record.use
                reason = None
                if pid is not None and use is not None and pid == use.player_id and use.player_unknown:
                    reason = use.player_unknown
                elif player is not None and pid is None or pid is not None and ref.game_id not in games:
                    reason = "the player was not recorded on this team in this game"
                elif use is not None and not use.misses(pid, place):
                    if place is not None and use.area_unknown:
                        reason = use.area_unknown
                    elif pid is not None and use.player_unknown:
                        reason = use.player_unknown
                    else:
                        counted.append(
                            RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=use.seconds)
                        )
                        times.append(use.after_barriers)
                if reason is None:
                    over.append(ref)
                else:
                    left_out.append(exclude(ref, reason))
            typical = usual_time(times)
            names = [subject, verb, *([place] if place else [])] if subject != UNKNOWN_PLAYER else []
            rows.append(
                SpikeRow(
                    label=f"{subject} {verb}" + (f" at {place}" if place else ""),
                    names=names,
                    count=len(counted) if over else None,
                    out_of=len(over),
                    rounds=counted,
                    left_out=left_out,
                    sample=Sample(rounds=over, game_ids=[]),
                    subject=subject,
                    team_id=team_id,
                    player_id=pid,
                    area=place,
                    usual_time=typical,
                    time_text=time_text(typical, "plant") if typical else None,
                )
            )
        return sorted(rows, key=lambda row: (-len(row.rounds), row.label))

    return rows_for
