"""Tell the model what is open and how to ask for its evidence."""

import json

from pydantic import BaseModel, Field

from ..store import SnapshotView
from .game_state import ReviewContext
from .reach import Look
from .results import GameRow
from .scope import asks_about_the_open_round

# The ready round sets for the sides played in the open round: theirs, then ours, by the other team's side in it.
OPEN_ROUND_SETS = {"attacker": ("R2", "R4"), "defender": ("R1", "R5")}

RULES = """You help a Valorant coach review one game. Answer their question with counts from that game.

How to work:
1. Choose the rounds. The round sets below are ready, and each is named for the team its counts are about. Use \
find_rounds only for rounds that aren't there, such as rounds won.
2. Run the counts that fit. You can ask for several at once.
3. Send write_answer with the rows that answer the question. Two or three rows are usually enough.

The coach is with {we}. "We" and "our" mean {we}. "They" and "their" mean {they}. "Here" and "this" mean the \
highlighted places.

Counts that fit common questions:
- How do they hold or set up at a place? Count {they} on R1: position_heat with that area and part before_plant, and \
ability_use with that area and split_by facing.
- How do we get onto, into or past a place? Show what waits for us there: count {they} on R1, with the same two \
counts, or their rows below if already counted. Then agent_abilities for our agents, and up to three options.
- What does a team or player do on one side or buy level? position_heat and ability_use on that team's round set.
- How often does a team save, force or full buy? economy on that team's round set.
- Which of two abilities came first? ability_order with both.
- Where does a team plant? spike with action plant and split_by area, on that team's attack rounds.
- Which guns does a team or player have, or get kills with? weapon_use with action had or kill, on that team's \
round set.
- Do two kinds of rounds differ? compare, with one round set for each.

The answer:
- rows are the facts to show, such as C1.3. The app writes out each row's sentence. Skip spawn rows, since every \
round starts there.
- An option is one of our agents, one of their abilities and one short sentence on what that ability can do here. \
Take it from agent_abilities. Use no numbers and promise nothing.
- The counts can't say why a round or the game was won or lost, or who played better.
- Send cannot_answer when no count fits the question.
"""


class Asked(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    highlighted: list[str] = Field(default_factory=list)
    view: SnapshotView | None = None
    look: Look | None = Field(
        None, description="How far the coach chose to look for this answer. Left out, the question's words decide."
    )
    leave_out: list[str] = Field(
        default_factory=list, max_length=50, description="The ids of other games the coach removed from the answer."
    )

    def for_the_model(self) -> str:
        return self.model_dump_json(include={"question", "highlighted"})


def first_messages(
    asked: Asked,
    game: GameRow,
    teams: dict[str, str | None],
    coach_team_id: str,
    opening: list[str],
    review: ReviewContext | None = None,
) -> list[dict]:
    def side(ours: bool) -> dict:
        return {
            "team": next((name for team_id, name in teams.items() if (team_id == coach_team_id) == ours), None),
            "players": [
                f"{player.player_name} plays {player.agent}"
                for player in game.players or []
                if (player.team_id == coach_team_id) == ours
            ],
        }

    context = {
        "map": game.label.map,
        "date": game.label.date.isoformat() if game.label.date else None,
        "we": side(True),
        "they": side(False),
    }
    we, they = context["we"]["team"] or "our team", context["they"]["team"] or "the other team"
    rules = RULES.format(we=we, they=they)
    facts = ["Open game: " + json.dumps(context, ensure_ascii=False)]
    if review is not None:
        rules += "\nUse the game state to choose counts. Only count rows can be answer facts.\n"
        if review.opponent_side in OPEN_ROUND_SETS and asks_about_the_open_round(asked.question):
            theirs, ours = OPEN_ROUND_SETS[review.opponent_side]
            rules += (
                f"The question is about the open round, so count {they} on {theirs} and {we} on {ours}, the sides "
                "they play in it, in place of the round sets named above.\n"
            )
        facts.append(review.text)
    facts.extend(opening)
    return [
        {"role": "system", "content": "\n\n".join([rules, *facts])},
        {"role": "user", "content": asked.for_the_model()},
    ]
