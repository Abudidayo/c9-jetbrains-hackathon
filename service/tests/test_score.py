from auth_helpers import signed_in_client

from scouter.score import running_score

TEAMS = ["north", "south"]


def scores(rounds):
    return {
        number: None if score is None else [(s.team_id, s.rounds_won) for s in score]
        for number, score in running_score(rounds, TEAMS).items()
    }


def test_each_round_carries_the_score_after_it():
    assert scores([(1, "north"), (2, "south"), (3, "north")]) == {
        1: [("north", 1), ("south", 0)],
        2: [("north", 1), ("south", 1)],
        3: [("north", 2), ("south", 1)],
    }


def test_an_unknown_winner_leaves_that_round_and_every_later_score_unknown():
    assert scores([(1, "north"), (2, None), (3, "south")]) == {1: [("north", 1), ("south", 0)], 2: None, 3: None}


def test_a_winner_from_outside_the_game_is_not_counted():
    assert scores([(1, "west"), (2, "north")]) == {1: None, 2: None}


def test_a_gap_in_the_round_numbers_leaves_the_score_unknown_from_there():
    assert scores([(1, "north"), (2, "south"), (4, "north")]) == {
        1: [("north", 1), ("south", 0)],
        2: [("north", 1), ("south", 1)],
        4: None,
    }


def test_rounds_that_do_not_start_at_one_have_no_score():
    assert scores([(2, "north"), (3, "south")]) == {2: None, 3: None}


def test_the_game_response_gives_the_score_after_each_round(tmp_path):
    detail = signed_in_client(tmp_path / "no-local-data").get("/games/practice.1.ascent").json()
    assert [r["score_after"] for r in detail["rounds"]] == [
        [{"team_id": "blue", "rounds_won": 1}, {"team_id": "red", "rounds_won": 0}],
        [{"team_id": "blue", "rounds_won": 1}, {"team_id": "red", "rounds_won": 1}],
    ]
    assert all("score_after" not in r["missing"] for r in detail["rounds"])
