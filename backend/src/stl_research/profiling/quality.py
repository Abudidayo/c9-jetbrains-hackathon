"""Event and data-quality audit for both games. Writes reports/metrics/quality_{game}.json
and reports/metrics/supplement_audit.json.

Run: ``uv run python -m stl_research.profiling.quality``

Denominators are stated per metric:
* feed metrics: per feed session or per envelope/event as named;
* field presence: events of that type (structural presence), from the schema profile;
* join metrics: GRID ``player-used-ability`` events or supplement records as named.
"""

from __future__ import annotations

from stl_research.config import DERIVED_DIR
from stl_research.profiling.db import connect, rows, save_metrics

# (event_type, section, path) per game: the fields analyses depend on.
KEY_FIELDS = {
    "val": [
        ("player-killed-player", "actor.state", "game.position.x"),
        ("player-killed-player", "target.state", "game.position.x"),
        ("player-killed-player", "actor.stateDelta", "round.weaponKills"),
        ("player-killed-player", "actor.stateDelta", "round.firstKill"),
        ("player-killed-player", "actor.stateDelta", "round.killAssistsReceived"),
        ("player-killed-player", "target.state", "game.currentArmor"),
        ("player-damaged-player", "actor.stateDelta", "game.damageDealtSources[].source.name"),
        ("player-damaged-player", "actor.stateDelta", "game.damageDealtTargets[].target.name"),
        ("player-damaged-player", "actor.stateDelta", "game.damageDealt"),
        ("player-used-ability", "actor.state", "game.position.x"),
        ("player-used-ability", "target.state", "charges"),
        ("player-pickedUp-item", "actor.state", "game.inventory.items[].name"),
        ("player-completed-plantBomb", "actor.state", "game.position.x"),
        ("team-won-round", "actor.state", "round.winType"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].inventory.items[].name"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].money"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].loadoutValue"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].currentArmor"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].position.x"),
        ("round-ended-freezetime", "seriesState.full", "games[].teams[].players[].character.id"),
        ("player-used-ability", "seriesState.partial", "games[].clock.currentSeconds"),
    ],
    "lol": [
        ("team-picked-character", "seriesStateDelta", "games[].draftActions[].sequenceNumber"),
        ("team-banned-character", "seriesStateDelta", "games[].draftActions[].sequenceNumber"),
        ("team-picked-character", "target.state", "name"),
        ("player-killed-player", "actor.state", "game.position.x"),
        ("player-killed-player", "target.state", "game.position.x"),
        ("player-purchased-item", "target.state", "name"),
        ("player-purchased-item", "actor.state", "game.money"),
        ("player-used-ability", "actor.state", "game.position.x"),
        ("player-used-ability", "seriesState.partial", "games[].teams[].players[].position.x"),
        ("player-completed-slayDragon", "actor.state", "game.position.x"),
        ("player-killed-ATierNPC", "target.state", "alive"),
        ("player-completed-increaseLevel", "target.state", "completionCount"),
        ("game-set-npcRespawnClock", "actor.state", "teams[].netWorth"),
        ("player-purchased-item", "seriesState.partial", "games[].clock.currentSeconds"),
        ("series-ended-game", "seriesState.full", "games[].teams[].players[].visionScore"),
        ("series-ended-game", "seriesState.full", "games[].teams[].players[].unitKills[].count"),
        ("series-ended-game", "seriesState.full", "games[].teams[].players[].experiencePoints"),
    ],
}


def feed_metrics(con, game: str) -> dict:
    m = {}
    m["feed"] = rows(con, f"""
        select count(*) sessions, count(distinct series_id) series, sum(envelopes) envelopes, sum(events) events,
          sum(full_states) full_states, sum(empty_envelopes) empty_envelopes,
          count(*) filter (where seq_gaps>0) sessions_with_seq_gaps, sum(seq_missing_numbers) seq_missing_numbers,
          round(sum(seq_missing_numbers)/(sum(envelopes)+sum(seq_missing_numbers)),4) frac_seq_missing,
          sum(seq_non_increasing) seq_non_increasing, sum(time_backwards) envelopes_time_backwards,
          count(*) filter (where time_backwards>0) sessions_time_backwards,
          sum(dup_event_ids) dup_event_ids, sum(dup_envelope_ids) dup_envelope_ids,
          sum(missing_event_id) missing_event_id, sum(missing_occurred_at) missing_occurred_at,
          sum(type_invariant_violations) type_invariant_violations, sum(series_id_mismatch) series_id_mismatch,
          sum(reversals_matched) reversals_matched, sum(reversals_unmatched) reversals_unmatched,
          count(*) filter (where final_valid) sessions_final_valid, count(*) filter (where not final_valid) sessions_final_invalid,
          count(*) filter (where final_valid is null) sessions_no_final_state, sum(rolled_back_games) rolled_back_games
        from {game}_feed_audit""")
    m["event_types"] = rows(con, f"""
        select type, count(*) n, count(distinct series_id) series, count(*) filter (where reversed) reversed_later,
               count(*) filter (where actor_x is not null) with_actor_pos, count(*) filter (where game_id is null) no_game_id
        from {game}_events group by 1 order by n desc""")
    m["reversal_types"] = rows(con, f"""
        select base_type, count(*) filter (where is_reversal) reversals, count(*) filter (where reversed) originals_reversed
        from {game}_events group by 1 having reversals>0 order by reversals desc""")
    # timestamp sanity relative to the game's start (meta/games.csv)
    m["timestamp_outliers"] = rows(con, f"""
        with g as (select series_id, epoch(min(started_at::timestamptz)) gs from meta_games where title='{game}' group by 1)
        select type, count(*) n, count(distinct e.series_id) series from {game}_events e join g using(series_id)
        where t > gs + 6*3600 or t < gs - 6*3600 group by 1 order by n desc""")
    return m


def field_presence(con, game: str) -> list[dict]:
    paths = DERIVED_DIR / "schema" / game / "paths"
    con.execute(f"create or replace temp view sp as select * from read_parquet('{paths}/*.parquet')")
    out = []
    for et, section, path in KEY_FIELDS[game]:
        r = rows(con, f"""
            with t as (select sum(events_of_type) n, count(*) s from
                        (select distinct series_id, events_of_type from sp where event_type='{et}'))
            select '{et}' event_type, '{section}' section, '{path}' path, any_value(t.n) events_of_type,
                   any_value(t.s) series_with_type, coalesce(sum(events_present),0) events_present,
                   coalesce(sum(n_null),0) null_events, count(distinct series_id) series_with_field
            from t left join sp on sp.event_type='{et}' and sp.section='{section}' and sp.path='{path}'""")[0]
        n = r["events_of_type"] or 0
        # full-state rows count each full state once per event, so presence is per event
        r["presence_rate"] = round(r["events_present"] / n, 4) if n else None
        out.append(r)
    return out


def supplement_audit(con) -> dict:
    m = {}
    con.execute("""create or replace temp table ga as
        select e.series_id, e.event_id, e.occurred_at, e.actor_id, e.target_id, e.reversed, e.game_id
        from val_events e where e.type='player-used-ability'""")
    m["join"] = rows(con, """
        select count(*) grid_casts, count(*) filter (where ga.reversed) grid_casts_later_reversed,
          (select count(*) from val_casts) supplement_records,
          (select count(*) from val_casts where in_grid) supplement_in_grid,
          (select count(*) from val_casts where not in_grid) supplement_not_in_grid,
          count(c.grid_event_id) joined,
          count(*) filter (where c.grid_event_id is null and not ga.reversed) grid_unmatched_nonreversed,
          count(*) filter (where c.grid_event_id is not null and ga.reversed) supplement_on_reversed_casts,
          count(*) filter (where c.grid_event_id is not null and c.occurred_at=ga.occurred_at) same_time,
          count(*) filter (where c.grid_event_id is not null and c.player_id=ga.actor_id) same_player,
          count(*) filter (where c.grid_event_id is not null and c.ability=ga.target_id) same_ability,
          count(*) filter (where c.grid_event_id is not null and c.game_id=ga.game_id) same_game,
          (select count(*) from val_casts c2 where in_grid and not exists (select 1 from ga g2 where g2.event_id=c2.grid_event_id)) supplement_orphans,
          (select count(*) from (select grid_event_id from val_casts where grid_event_id is not null group by 1 having count(*)>1)) duplicate_grid_event_ids
        from ga left join val_casts c on c.grid_event_id=ga.event_id""")[0]
    m["quality"] = rows(con, "select quality, count(*) n, sum(in_grid::int) in_grid from val_casts group by 1 order by n desc")
    m["slot"] = rows(con, """select slot, count(*) n, round(avg(in_grid::int),4) in_grid_rate, count(distinct ability) abilities
                             from val_casts group by 1 order by n desc""")
    m["completeness"] = rows(con, """
        select count(*) n, count(*) filter (where interp_pos_x is not null) interp_pos, count(*) filter (where interp_view_x is not null) interp_view,
          count(*) filter (where interp_vel_x is not null) interp_vel, count(*) filter (where fb_offset_ms is not null) frame_before,
          count(*) filter (where fa_offset_ms is not null) frame_after, count(*) filter (where interp_weight is null) weight_null,
          count(*) filter (where abs(sqrt(interp_view_x^2+interp_view_y^2+interp_view_z^2)-1) > 0.01) view_not_unit
        from val_casts""")[0]
    m["by_event"] = rows(con, """
        select s.event, count(*) casts, median(d_frame_interval_ms) med_frame_interval_ms,
          quantile_cont(d_frame_interval_ms, 0.9) p90_frame_interval_ms, median(d_nearest_frame_ms) med_nearest_frame_ms,
          quantile_cont(d_nearest_frame_ms, 0.95) p95_nearest_frame_ms, round(avg((quality='ok')::int),4) ok_rate
        from val_casts c join val_series s using(series_id) group by 1 order by min(s.scheduled_start)""")
    m["grid_vs_supplement_position"] = rows(con, """
        with j as (select s.event like 'VCT Americas%' low_rate, c.quality,
                     sqrt((a.x-c.interp_pos_x)^2+(a.y-c.interp_pos_y)^2) d,
                     sqrt((a.x-c.fb_pos_x)^2+(a.y-c.fb_pos_y)^2) d_fb
                   from val_abilities a join val_casts c on c.grid_event_id=a.event_id
                   join val_series s on s.series_id=a.series_id where a.x is not null)
        select low_rate, quality, count(*) n, median(d) med_cm, quantile_cont(d,0.9) p90_cm, quantile_cont(d,0.99) p99_cm,
               median(d_fb) med_vs_frame_before_cm, round(avg((d<100)::int),4) within_1m_rate
        from j group by 1,2 order by 1,2""")
    m["by_agent_ability"] = rows(con, """
        with c as (select c.*, ro.character_name agent from val_casts c
                   join meta_rosters ro on ro.title='val' and ro.game_id=c.game_id and ro.player_id=c.player_id)
        select agent, slot, ability, count(*) casts, count(distinct series_id) series, round(avg(in_grid::int),3) in_grid_rate,
               round(avg((quality='ok')::int),4) ok_rate
        from c group by 1,2,3 order by agent, slot""")
    return m


def position_density(con) -> dict:
    m = {}
    m["lol"] = rows(con, """
        with iv as (select game_id, player_id, clock_s,
                      clock_s - lag(clock_s) over (partition by game_id, player_id order by clock_s) d
                    from lol_positions where clock_s is not null)
        select count(*) fresh_obs, count(distinct game_id) games, median(d) med_interval_s, quantile_cont(d,0.9) p90_s,
               quantile_cont(d,0.99) p99_s, median(d) filter (where clock_s between 90 and 300) med_interval_early_s,
               quantile_cont(d,0.9) filter (where clock_s between 90 and 300) p90_interval_early_s
        from iv""")
    m["lol_early_window_coverage"] = rows(con, """
        with p as (select game_id, player_id, floor(clock_s/10) w from lol_positions where clock_s between 90 and 299 group by all),
             pg as (select game_id, player_id, count(*) wins from p group by all)
        select avg(wins)/21 mean_frac_10s_windows, quantile_cont(wins,0.1)/21 p10_frac from pg""")
    m["lol_sources"] = rows(con, "select source, count(*) n from lol_positions group by 1 order by n desc limit 12")
    m["val"] = rows(con, """
        with p as (select p.*, s.event like 'VCT Americas%' low_rate from val_positions p join val_series s using(series_id)),
             iv as (select low_rate, t - lag(t) over (partition by game_id, round_seq, player_id order by t) d
                    from p where round_seq is not null)
        select low_rate, count(*) fresh_obs, median(d) med_s, quantile_cont(d,0.9) p90_s, quantile_cont(d,0.99) p99_s
        from iv group by 1""")
    m["val_action_phase_obs_per_player_round"] = rows(con, """
        with p as (select p.*, s.event like 'VCT Americas%' low_rate from val_positions p join val_series s using(series_id)),
             o as (select p.low_rate, p.game_id, p.round_seq, p.player_id, count(*) n, any_value(r.t_end - r.t_freeze_end) dur
                   from p join val_rounds r on r.game_id=p.game_id and r.round_seq=p.round_seq
                   where p.t between r.t_freeze_end and r.t_end group by all)
        select low_rate, count(*) player_rounds, median(n) med_obs, median(dur/n) med_s_per_obs, quantile_cont(n,0.1) p10_obs
        from o group by 1""")
    return m


def main() -> None:
    con = connect(threads=14)
    for game in ("val", "lol"):
        m = feed_metrics(con, game)
        m["field_presence"] = field_presence(con, game)
        save_metrics(f"quality_{game}", m)
        print(game, m["feed"])
    save_metrics("supplement_audit", supplement_audit(con))
    save_metrics("position_density", position_density(con))


if __name__ == "__main__":
    main()
