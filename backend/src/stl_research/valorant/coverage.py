"""VALORANT coverage audit. Writes reports/metrics/val_coverage.json.

Run: ``uv run python -m stl_research.valorant.coverage``
"""

from __future__ import annotations

from stl_research.profiling.db import connect, rows, save_metrics

LEVEL = """case when event like 'VCT Americas%' then 'VCT Americas'
                 when event like 'VALORANT Masters%' then 'Masters'
                 else 'Game Changers' end"""


def main() -> dict:
    con = connect()
    m: dict = {}
    con.execute(f"""
        create temp table g as
        select g.*, s.event, s.stage, s.scheduled_start::timestamptz sched, {LEVEL} level
        from meta_games g join val_series s using(series_id) where g.title='val'""")
    con.execute("""
        create temp table r as
        select r.*, g.event, g.level, g.sched, g.map, g.patch, g.session_valid
        from val_rounds r join g on g.game_id=r.game_id and g.session::int=r.session""")
    m["totals"] = rows(con, """
        select count(distinct series_id) series, count(*) games,
               count(distinct series_id) filter (where session_valid='True') valid_series,
               count(*) filter (where session_valid='True' and finished='True') valid_finished_games
        from g""")
    m["series_without_games"] = rows(con, """
        select series_id, event from val_series where series_id not in (select series_id from g)""")
    m["rounds_total"] = rows(con, """
        select count(*) rounds, count(*) filter (where session_valid='True') valid_rounds,
               count(*) filter (where attempts>1) replayed_rounds, count(*) filter (where t_freeze_end is null) no_freeze_end
        from r""")
    m["by_level"] = rows(con, """
        select level, count(distinct series_id) series, count(*) games,
               count(*) filter (where session_valid='True' and finished='True') valid_games,
               min(sched)::date first, max(sched)::date last from g group by 1 order by first""")
    m["by_event"] = rows(con, """
        select g.event, level, count(distinct g.series_id) series, count(distinct g.game_id) games,
               count(distinct g.game_id) filter (where session_valid='True' and finished='True') valid_games,
               (select count(*) from r where r.event=g.event and r.session_valid='True') valid_rounds,
               min(sched)::date first, max(sched)::date last, string_agg(distinct patch, ',' order by patch) patches
        from g group by g.event, level order by min(sched)""")
    m["by_year_level"] = rows(con, """
        select year(sched) yr, level, count(distinct series_id) series, count(*) games from g group by 1,2 order by 1,2""")
    m["by_month"] = rows(con, """
        select strftime(sched, '%Y-%m') as month_, level, count(distinct series_id) series from g group by 1,2 order by 1,2""")
    m["by_patch"] = rows(con, """
        select patch, count(*) games, string_agg(distinct level, ',') levels, min(sched)::date first, max(sched)::date last
        from g where session_valid='True' and finished='True' group by 1 order by first""")
    m["by_map"] = rows(con, """
        select map, level, count(*) games from g where session_valid='True' and finished='True' group by 1,2 order by 1,2""")
    m["teams"] = rows(con, """
        with t as (select team1_id team_id, team1_name name, series_id, level, sched from g
                   union all select team2_id, team2_name, series_id, level, sched from g)
        select team_id, any_value(name order by sched desc) name, string_agg(distinct level, ',') levels,
               count(distinct series_id) series, count(*) games, min(sched)::date first, max(sched)::date last
        from t group by team_id order by series desc""")
    for label, name in (("cloud9", "Cloud9"), ("cloud9_gc", "Cloud9 GC")):
        m[label] = rows(con, f"""
            select event, stage, series_id, sched::date date, team1_name || ' vs ' || team2_name teams,
                   count(*) games, bool_and(session_valid='True') valid,
                   (select count(*) from r where r.series_id=g.series_id and r.session_valid='True') rounds
            from g where team1_name='{name}' or team2_name='{name}' group by all order by date""")
    m["cloud9_players"] = rows(con, """
        select team_name, player_name, count(distinct game_id) games, min(g2.sched)::date first, max(g2.sched)::date last
        from meta_rosters ro join (select distinct game_id gid, sched from g) g2 on g2.gid=ro.game_id
        where ro.title='val' and team_name in ('Cloud9','Cloud9 GC') group by 1,2 order by 1, first""")
    # Opponents with recent data: VCT Americas teams' last appearance; GC NA teams in 2026
    m["vct_americas_teams_last_seen"] = rows(con, """
        with t as (select team1_name name, team1_id id, sched, level from g union all select team2_name, team2_id, sched, level from g)
        select id, any_value(name) name, count(*) games, max(sched)::date last from t where level in ('VCT Americas','Masters')
        group by id order by games desc""")
    m["gc_na_2026_teams"] = rows(con, """
        with t as (select team1_name name, team1_id id, series_id, sched from g where event like 'Game Changers NA%2026'
                   union all select team2_name, team2_id, series_id, sched from g where event like 'Game Changers NA%2026')
        select id, any_value(name) name, count(distinct series_id) series, count(*) games, max(sched)::date last
        from t group by id order by games desc""")
    m["agents"] = rows(con, """select count(distinct character_id) agents, count(distinct player_id) players
                               from meta_rosters where title='val'""")
    save_metrics("val_coverage", m)
    return m


if __name__ == "__main__":
    out = main()
    for k in ("totals", "series_without_games", "rounds_total", "by_level", "by_year_level", "agents"):
        print(k, out[k])
