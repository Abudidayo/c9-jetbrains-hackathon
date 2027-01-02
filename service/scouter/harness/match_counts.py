"""Whole-round wins and player kill and death totals."""

from collections import Counter, defaultdict
from typing import Literal

from pydantic import Field

from ..agents import NAMES_BY_KEY, name_key
from ..duels import names_a_player
from ..heatmap import GameHeat
from ..teams import nonblank_text, plain_text
from .ability_count import UNKNOWN_PLAYER
from .find import exclude, unsure_end
from .results import CountRow, RoundMention, Sample

type KillKind = Literal["kills", "deaths"]


class RoundWinRow(CountRow):
    team_id: str


class KillTotalRow(CountRow):
    team_id: str
    player_id: str
    player_name: str | None
    kind: KillKind
    total: int | None = Field(
        description="Some records needed for the total are missing, or no round could be counted."
    )


def round_wins(replays, selected, excluded, check_time):
    """Use the winners in Find's round records, which already remove contradictory results."""
    wins = {}
    for game_id, (detail, _, refs) in replays.items():
        check_time()
        teams = {team.id for team in detail.game.teams if nonblank_text(team.id)}
        winners = {item.number: item.winner_team_id for item in detail.rounds or []}
        for ref in refs:
            winner = winners.get(ref.round_number)
            if winner in teams:
                wins[ref] = winner == selected[game_id].id
            else:
                excluded.append(exclude(ref, "winner not recorded"))
    return wins


def win_rows(wins, labels, selected, game_ids, sample):
    rows = []
    game_ids = set(game_ids)
    for team_id, label in labels.items():
        if not any(game_id in game_ids and team.id == team_id for game_id, team in selected.items()):
            continue
        over = [ref for ref in sample.rounds if selected[ref.game_id].id == team_id]
        won = [RoundMention(game_id=ref.game_id, round_number=ref.round_number) for ref in over if wins[ref]]
        rows.append(
            RoundWinRow(
                team_id=team_id,
                label=label,
                names=[label],
                count=len(won) if over else None,
                out_of=len(over),
                rounds=won,
                left_out=[],
                sample=Sample(rounds=over, game_ids=[]),
            )
        )
    return rows


def player_rounds(heat: GameHeat, data, refs, kind: KillKind, check_time):
    """Reuse the Heatmap's strikes, including those with no position to draw."""
    records = {}
    for ref in refs:
        check_time()
        round_ = heat.rounds[ref.round_number]
        strikes = round_.kills if kind == "kills" else round_.deaths
        reason = unsure_end(data[ref.round_number])
        if round_.problem:
            reason = {
                "no_timeline": "round timeline not recorded",
                "times_unusable": "round times could not be used",
                "no_player_records": "no players were recorded in this round",
            }[round_.problem]
        elif any(not names_a_player(strike.player_id) or strike.player_id not in round_.teams for strike in strikes):
            reason = f"some {kind} have no recorded player or team"
        records[ref] = Counter(strike.player_id for strike in strikes), round_.teams, reason
    return records


def total_rows(records, roster, kind, game_ids, scope, excluded, check_time, selected_player):
    # Resolve names against the whole team before filtering to a single player by ID.
    games = set(game_ids)
    members = defaultdict(dict)
    agents = defaultdict(set)
    for member in roster:
        if member.game_id in games:
            key = member.team_id, member.player_id
            members[key][member.game_id] = nonblank_text(member.player_name)
            if member.agent:
                agents[key].add(NAMES_BY_KEY.get(name_key(member.agent)))
    names = {key: next(filter(None, values.values()), None) for key, values in members.items()}
    shared = Counter((team, plain_text(name)) for (team, _), name in names.items() if name)
    played = Counter((team, agent) for (team, _), found in agents.items() for agent in found)
    rows = []
    for (team_id, player_id), names_by_game in members.items():
        check_time()
        if selected_player and player_id != selected_player:
            continue
        who = names[team_id, player_id]
        label = who
        if not who or shared[team_id, plain_text(who)] > 1:
            found = agents[team_id, player_id]
            agent = next(iter(found)) if len(found) == 1 else None
            label = None
            if agent and played[team_id, agent] == 1:
                label = f"{who} ({agent})" if who else f"The {agent} player"
        over, hits, left_out = [], [], []
        total = 0  # zero-ok: tally over known rounds, null below when the total cannot be checked
        for ref in scope.rounds:
            if ref.game_id not in names_by_game:
                continue
            counts, teams, reason = records[ref]
            if reason is None and teams.get(player_id) != team_id:
                reason = "the player was not recorded on this team in this round"
            if reason:
                left_out.append(exclude(ref, reason))
                continue
            over.append(ref)
            if found := counts[player_id]:
                total += found
                hits.append(RoundMention(game_id=ref.game_id, round_number=ref.round_number))
        # A missing selected round in one of this player's games can hide more events.
        incomplete = left_out or any(ref.game_id in names_by_game and ref.game_id in games for ref in excluded)
        rows.append(
            KillTotalRow(
                team_id=team_id,
                player_id=player_id,
                kind=kind,
                player_name=who,
                label=label or UNKNOWN_PLAYER,
                names=[label] if label else [],
                count=len(hits) if over else None,
                out_of=len(over),
                total=total if over and not incomplete else None,
                rounds=hits,
                left_out=left_out,
                sample=Sample(rounds=over, game_ids=[]),
            )
        )
    return sorted(rows, key=lambda row: (-(row.total if row.total is not None else -1), row.label, row.player_id))
