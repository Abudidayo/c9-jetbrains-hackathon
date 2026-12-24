# Invented sample games

Two invented games come with Team Scouter. Every player, event, position, gun, credit, score and timestamp in them was
invented for Team Scouter. Nothing here is read, sampled or derived from GRID match data. The service lists both, labelled
`invented`, when there is no local dataset and on the hosted sample site.

## Practice drill

Cloud9 and Team Liquid play a fictional two-round, one-player-a-side drill on Ascent (`practice.1.ascent`). These small
indexes and event records exercise the same reader as the local starter. The sample uses plain JSON arrays so the
records can be read and edited by hand. Many tests check behaviour against its hand-written rounds, so leave it as it is.

## Full match

Cloud9 beat Sentinels 13-9 on Ascent in a 22-round, five-a-side match (`showmatch.1.ascent`), so every tab of the review
has something to show: kills, spike plants and defuses, buys and credits, ability uses, each player's health after
a fight, and each player's moves on the map, with sides swapping at round 13. The team names are real, as on the prototype's boards. The player handles are
invented. The hosted sample site opens on this match.

It is its own collection in `full-match/`, with its own `meta/games.csv` and `val/series.csv`, and the service reads it
next to the drill (`SAMPLE_COLLECTIONS` in `scouter/catalog.py`). Its index row says `source` `invented`, the same as the
drill's. The files are written by [`generate_full_match.py`](generate_full_match.py) with a fixed seed, so they can be
written again and reviewed as a diff. Do not edit them by hand. After changing the script, run from the repository root:

```sh
uv run --locked --directory service python sample/generate_full_match.py
```

The script builds the match from the shape the reader accepts, the public map callouts and a route graph of Ascent whose
lines were checked to stay on the floor of the public minimap picture. Round results, buys, fights and ability uses
follow the plan and rules in the script. `tests/test_full_match.py` checks that the committed files are what the script
writes, and what each tab counts from them.

The index gives the match an invented patch, 13.04, so Replay's ability timers have rules to work from
(`scouter/ability_rules.json`, D-061). For the same reason the feed records each player's ultimate points in its full
reports and when an ultimate is used, Omen's Dark Cover charge coming back 40 seconds after each use while the player is
alive, and Viper's Poison Cloud turned on again for the retake. These are invented like the rest. A charge coming back
changes only the round it is in: the next round starts with the charges the player would have had without it, so the
buys and everything after them stay as they were. The practice drill's index gives it the invented patch 12.00.

The feed is about 1 MB, so it has its own entry in the size rule of `scripts/check_no_restricted_data.py`. Fields the
format leaves optional are left out where a real recording would not have them. For example, a use aimed at the spot
where the player stands has no direction, and the service says so.

## Questions for little homie

[`questions.json`](questions.json) has invented questions a coach could ask about the full match. Each one has the tool
calls it should take, a scripted reply that stands in for the model, and the answer the coach should get. The tests run
all of them on every change. The numbers are counted from the invented match above.

[`extra_questions.json`](extra_questions.json) has 219 more, for a person to read the answers of: nobody has written down
what they should be. 201 are questions in a coach's own words, long and short, and 18 are snapshots that little homie
writes a note on. Some are about other invented games: a library of games, and the full match with a few records missing
or damaged (`tests/extra_games.py`). All of them were written for Team Scouter, without any match data.
`time_little_homie.py --extra` asks them.
