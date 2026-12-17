"""Guns held at the end of the buy phase or used for kills, counted over rounds."""

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Literal

from pydantic import Field

from ..duels import names_a_player
from ..economy import economy
from ..models import Kill
from ..teams import nonblank_text
from ..utility import seconds_since, shown
from .ability_count import UNKNOWN_PLAYER
from .find import exclude, unsure_end
from .results import CountResult, CountRow, DuelCountPlayer, RoundMention, Sample

type WeaponAction = Literal["had", "kill"]

WEAPON_RULES = {
    "had": (
        "The gun can be bought, saved or received. Guns picked up later don't count. "
        "A round counts once, however many players had the gun."
    ),
    "kill": "A round counts once, however many kills the team or player got with the gun.",
}


class WeaponRow(CountRow):
    subject: str
    team_id: str
    player_id: str | None = Field(description="The row counts the team or the requested player was not recorded.")
    gun: str


class WeaponCount(CountResult):
    action: WeaponAction
    split_by: Literal["player"] | None = Field(description="The rows are not split by player.")
    rule: str
    game_players: list[DuelCountPlayer]
    team_names: list[str]


@dataclass
class WeaponRound:
    team_id: str
    hits: list[tuple[str, str, float | None]] = field(default_factory=list)
    missing: dict[str, str] = field(default_factory=dict)
    unsure: str | None = None


def had_rounds(replays, selected, roster, excluded, check_time):
    members = defaultdict(set)
    for member in roster:
        members[member.game_id].add(member.player_id)
    records = {}
    for game_id, (detail, data, refs) in replays.items():
        team_id = selected[game_id].id
        buys = economy(
            detail,
            team_id=team_id,
            rounds=data,
            round_numbers={ref.round_number for ref in refs},
            check_time=check_time,
        )
        inventories = {buy.round_number: buy.players for buy in buys.buys or []}
        for ref in refs:
            check_time()
            players = inventories.get(ref.round_number)
            if not players:
                excluded.append(exclude(ref, "no player loadouts were recorded for this team"))
                continue
            record = records[ref] = WeaponRound(team_id)
            absent = members[game_id] - {player.player_id for player in players}
            for pid in sorted(absent):
                record.missing[pid] = "a player's loadout was not recorded at the end of the buy phase"
            for player in players:
                if player.guns is None:
                    record.missing[player.player_id] = "a player's gun inventory was not recorded"
                else:
                    record.hits.extend((player.player_id, gun, None) for gun in player.guns)
    return records


def kill_rounds(available, replays, evidence, selected, check_time):
    records = {}
    for ref in available:
        check_time()
        game_id = ref.game_id
        info = replays[game_id][1][ref.round_number]
        game = evidence[game_id]
        record = records[ref] = WeaponRound(selected[game_id].id)
        for event in info.timeline(game_id).events or []:
            check_time()
            if not isinstance(event, Kill) or event.label != "kill":
                continue
            pid = event.killer_id
            if not names_a_player(pid):
                record.unsure = "a kill did not record who got it"
                continue
            team = game.team_of.get(pid)
            if team is None or pid in game.ambiguous_players:
                record.unsure = "a kill did not have a known killer's team"
                continue
            if team != record.team_id:
                continue
            if event.weapon_unknown:
                record.missing[pid] = event.weapon_unknown
            elif event.weapon:
                seconds = shown(seconds_since(info.started_at, event.at)) if event.time_recorded else None
                record.hits.append((pid, event.weapon, seconds))
        record.unsure = record.unsure or unsure_end(info)
    return records


def weapon_phrase(action, gun):
    article = "an" if gun in {"Ares", "Odin", "Operator", "Outlaw"} else "a"
    if action == "had":
        return f"had {article} {gun} at the end of the buy phase"
    return f"got a kill with {article} {gun}"


def weapon_rows(records, labels, roster, player, player_id, gun, split_by, action, check_time):
    members = defaultdict(dict)
    for member in roster:
        games = members[member.team_id, member.player_id]
        games[member.game_id] = nonblank_text(member.player_name) or games.get(member.game_id)

    groups = {}
    for team_id, label in labels.items():
        players = [pid for tid, pid in members if tid == team_id] if split_by else [player_id]
        for pid in players:
            check_time()
            games = members.get((team_id, pid), {})
            if pid is not None and not games:
                continue
            subject = next((name for name in games.values() if name), None) or (
                UNKNOWN_PLAYER if pid is not None else player or label
            )
            guns = {gun} if gun is not None else set()
            if gun is None and (player is None or pid is not None):
                for ref, record in records.items():
                    check_time()
                    if record.team_id == team_id and (pid is None or ref.game_id in games):
                        guns.update(found for actor, found, _ in record.hits if pid in (None, actor))
            for found in sorted(guns):
                groups[team_id, pid, found] = subject, games

    def rows_for(game_ids: list[str], scope: Sample) -> list[CountRow]:
        rows = []
        scoped_games = set(game_ids)
        for (team_id, pid, found), (subject, games) in groups.items():
            check_time()
            if pid is not None and not games.keys() & scoped_games:
                continue
            counted, over, left_out = [], [], []
            for ref in scope.rounds:
                check_time()
                record = records[ref]
                if record.team_id != team_id:
                    continue
                reason = None
                if (player is not None or pid is not None) and ref.game_id not in games:
                    reason = "the player was not recorded on this team in this game"
                elif hit := next((hit for hit in record.hits if hit[1] == found and pid in (None, hit[0])), None):
                    counted.append(RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=hit[2]))
                else:
                    missing = next(iter(record.missing.values()), None) if pid is None else record.missing.get(pid)
                    reason = missing or record.unsure
                if reason is None:
                    over.append(ref)
                else:
                    left_out.append(exclude(ref, reason))
            phrase = weapon_phrase(action, found)
            rows.append(
                WeaponRow(
                    label=f"{subject} {phrase}",
                    names=[subject, phrase] if subject != UNKNOWN_PLAYER else [],
                    count=len(counted) if over else None,
                    out_of=len(over),
                    rounds=counted,
                    left_out=left_out,
                    sample=Sample(rounds=over, game_ids=[]),
                    subject=subject,
                    team_id=team_id,
                    player_id=pid,
                    gun=found,
                )
            )
        return sorted(rows, key=lambda row: (-len(row.rounds), row.label))

    return rows_for
