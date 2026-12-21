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
from .results import CountResult, CountRow, DuelCountPlayer, ExcludedRound, RoundMention, Sample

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
    # Rounds where missing records could hide another gun or, for a requested gun split by player, another player. A
    # row says in its own left_out which of its rounds it can't be sure of.
    unlisted: list[ExcludedRound]


@dataclass
class WeaponRound:
    team_id: str
    hits: list[tuple[str, str, float | None]] = field(default_factory=list)
    # What the records lack: the player and the gun it can be about, each None when it can be any, and the reason.
    gaps: list[tuple[str | None, str | None, str]] = field(default_factory=list)

    def gaps_of(self, player_id: str | None) -> list[tuple[str | None, str | None, str]]:
        """What the records lack that can be about this player, or about anyone of the team."""
        return [gap for gap in self.gaps if None in (player_id, gap[0]) or player_id == gap[0]]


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
                record.gaps.append((pid, None, "a player's loadout was not recorded at the end of the buy phase"))
            for player in players:
                if player.guns is None:
                    record.gaps.append((player.player_id, None, "a player's gun inventory was not recorded"))
                record.hits.extend((player.player_id, gun, None) for gun in player.known_guns)
    return records


def kill_rounds(available, replays, evidence, selected, check_time):
    records = {}
    for ref in available:
        check_time()
        game_id = ref.game_id
        info = replays[game_id][1][ref.round_number]
        game = evidence[game_id]
        record = records[ref] = WeaponRound(selected[game_id].id)
        events = info.timeline(game_id).events
        if events is None:
            # Without the round's start, the kills the feed kept still say who got them and with what.
            events = [event for _, event in info.replay() if event]
            record.gaps.append((None, None, "round start not recorded"))
        for event in events:
            check_time()
            if not isinstance(event, Kill) or event.label != "kill":
                continue
            if event.weapon is None and not event.weapon_unknown:
                continue  # An ability or knife kill.
            pid = event.killer_id
            if not names_a_player(pid):
                record.gaps.append((None, event.weapon, "a kill did not record who got it"))
                continue
            team = game.team_of.get(pid)
            if team is None or pid in game.ambiguous_players:
                record.gaps.append((pid, event.weapon, "a kill did not have a known killer's team"))
                continue
            if team != record.team_id:
                continue
            if event.weapon_unknown:
                record.gaps.append((pid, None, event.weapon_unknown))
            else:
                # A kill counts without its time, as when the round's start is missing or its times can't be used.
                timed = event.time_recorded and not info.times_unusable and info.started_at is not None
                seconds = shown(seconds_since(info.started_at, event.at)) if timed else None
                record.hits.append((pid, event.weapon, seconds))
        if unsure := unsure_end(info):
            record.gaps.append((None, None, unsure))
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

    def absent(ref, record, pid):
        if (player is not None or pid is not None) and ref.game_id not in members.get((record.team_id, pid), {}):
            return "the player was not recorded on this team in this game"
        return None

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
                reason = absent(ref, record, pid)
                if reason is None:
                    if hit := next((hit for hit in record.hits if hit[1] == found and pid in (None, hit[0])), None):
                        counted.append(RoundMention(game_id=ref.game_id, round_number=ref.round_number, seconds=hit[2]))
                    else:
                        gaps = record.gaps_of(pid)
                        reason = next((why for _, which, why in gaps if which in (None, found)), None)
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

    recorded_players = set()
    if gun is not None:
        for record in records.values():
            check_time()
            recorded_players.update((record.team_id, pid) for pid, found, _ in record.hits if found == gun)

    def may_lack_a_row(ref, team_id, who, which):
        if gun is not None:
            if which not in (None, gun):
                return False
            if (pid := who if who is not None else player_id) is not None:
                return (team_id, pid) not in recorded_players
            return any(
                (tid, pid) not in recorded_players
                for (tid, pid), games in members.items()
                if tid == team_id and ref.game_id in games
            )
        if which is None:
            return True
        counted = [player_id]
        if split_by:
            team = [pid for (tid, pid), games in members.items() if tid == team_id and ref.game_id in games]
            counted = team if who is None else [who]
        return any((team_id, pid, which) not in groups for pid in counted)

    unlisted = []
    # With a gun asked for, a team's or one player's single row already says which of its rounds it can't be sure of.
    # Only a list of players can leave out one whose records are missing.
    if gun is not None and not split_by:
        return rows_for, unlisted
    for ref, record in records.items():
        check_time()
        hidden = (
            reason
            for who, which, reason in record.gaps_of(player_id)
            if may_lack_a_row(ref, record.team_id, who, which)
        )
        reason = absent(ref, record, player_id)
        if gun is not None and (record.team_id, player_id) in recorded_players:
            reason = None
        if reason := reason or next(hidden, None):
            unlisted.append(exclude(ref, reason))
    return rows_for, unlisted
