"""Answer a question about what a team usually does, from its games in the library (assistant-harness.md section 7).

The model counts over one round set that holds every game looked at, and only picks rows. This code writes each row it
picks as separate claims: this game, then each opponent, then other maps. So no claim blends them without saying so."""

import json
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import replace
from functools import cache

from ..catalog import Entry
from ..models import RoundRef, UnreadableGame
from ..places import places_for_map
from ..teams import map_key, nonblank_text
from .ability_count import AbilityRow
from .answer import ONE_GAME, Answer, AnswerClaim, CitedClaim, ClaimScope, LookedAt, NotLookedAt, _Question
from .asked_count import match_question
from .checker import MIN_ROUNDS, SMALL_SAMPLE_ROUNDS, Verdict
from .count import DuelRow, HeatCount
from .draft import Claim
from .find import game_label, side_label
from .game_state import ReviewContext
from .match_counts import RoundWinRow
from .prompt import Asked
from .reach import MAX_OTHER_GAMES, Reach, other_games
from .results import CountResult, CountRow, ExcludedRound, GameLabel, GameRow, GameSet, PlayerAgent, RoundSet
from .runner import LimitReached, ToolResult, ToolRunner
from .scope import buy_filter
from .sentences import claim_rounds, round_win_game_words, sentence
from .source import GameReplay, GameSource
from .tables import not_counted, round_ranges, round_set_for, rounds_in
from .tool_list import ToolList
from .weapon_count import WeaponRow

RULES = """You help a Valorant coach. Their question looks beyond the open game, at what {team} do across their games. \
Answer it with counts from those games.

How to work:
1. Run the counts that fit on {rounds}, which holds {definition} from the games listed. You can ask for several at once.
2. Send write_answer with the rows that answer the question. One or two rows are usually enough. The app writes each \
row out for this game and for each opponent on its own.

The coach is with {we}. "Here" and "this" mean the highlighted places.

Counts that fit common questions:
- Where do they hold or play? position_heat with part before_plant, with that area if the question names one.
- What utility do they use? ability_use, with split_by area or facing to see where from.
- How often do they save, force or full buy? economy on {every_buy}, which holds their rounds at every buy \
level. Use {every_buy} only for economy.
- Round wins? rounds_won. Player kill and death totals are for the open game only.
- Where do they plant or defuse? spike with split_by area. Which guns? weapon_use. Which of two abilities came \
first? ability_order.
- How do we get past it? The same counts, then agent_abilities for our agents, and up to three options.

The answer:
- rows are the facts to show, such as C1.3. The app writes out each row's sentence. Skip spawn rows, since every \
round starts there.
- An option is one of our agents, one of their abilities and one short sentence on what that ability can do here. \
Take it from agent_abilities. Use no numbers and promise nothing.
- The counts can't say why a round or a game was won or lost.
- Send cannot_answer when no count fits the question.
"""


class ChosenGames:
    """The games one question looks at, each read once."""

    def __init__(self, source: GameSource, game_ids: Sequence[str]):
        self._entries = {game_id: source.entries[game_id] for game_id in game_ids}
        self.read_game: Callable[[str], GameReplay] = cache(source.read_game)

    @property
    def entries(self) -> Mapping[str, Entry]:
        return self._entries

    @property
    def unreadable(self) -> Sequence[UnreadableGame]:
        return ()


class WideQuestion(_Question):
    def __init__(
        self,
        asked: Asked,
        source: GameSource,
        reach: Reach,
        game: GameRow,
        coach_team_id: str,
        runner: ToolRunner,
        clock: Callable[[], float],
    ):
        open_id = runner.open_game_id
        open_game = source.entries[open_id].game
        teams = {team.id: nonblank_text(team.name) for team in open_game.teams}
        self.found = other_games(source.entries, open_id, reach.team_id, reach.map, reach.opponent_id, asked.leave_out)
        self.elsewhere = self.found.other_maps[:MAX_OTHER_GAMES]
        chosen = [open_id, *(entry.game.id for entry in [*self.found.same_map, *self.elsewhere])]
        chosen_games = ChosenGames(source, list(dict.fromkeys(chosen)))
        super().__init__(
            asked,
            ToolRunner(chosen_games, open_id, coach_team_id, clock=clock, seconds=runner.remaining_seconds),
            {coach_team_id: teams.get(coach_team_id), reach.team_id: reach.team}
            if reach.team_id != coach_team_id
            else teams,
        )
        self.asked = asked
        self.reach = reach
        self.game = game
        self.we = teams.get(coach_team_id) or "our team"
        self.entries = chosen_games.entries
        self.source = source
        self.unread = len(source.unreadable)
        # Whose rounds these are, with the question's side and buy level or the ones this look settled on.
        self.asked_rounds = replace(
            self.asked_rounds,
            sides=[reach.side],
            buys=[reach.buy] if reach.names_buy else [],
            team_ids={reach.team_id},
            team_names=[reach.team],
            doer=reach.team_id,
            doer_name=reach.team,
        )
        self.in_open_game = {reach.team_id, reach.opponent_id or reach.team_id} <= teams.keys() and map_key(
            open_game.map
        ) == map_key(reach.map)
        # For each map looked at: the rounds asked about, those at every buy level, and whether it is weaker evidence.
        self.sets: list[tuple[RoundSet, RoundSet, bool]] = []
        self.map = reach.map
        self.finishing = False
        self.has_places_elsewhere = False
        self.not_on: set[str] = set()
        self.nothing_on: str | None = None
        intent = match_question(
            self.asked.question,
            teams,
            coach_team_id,
            {p.player_name: p.team_id for p in self.game.players or [] if p.player_name},
        )
        self.open_game_totals = intent is not None and intent.tool == "kill_totals"
        if self.open_game_totals:
            self.match_question = None

    def start(self, highlighted: list[str], review: ReviewContext | None) -> tuple[ToolList, list[dict]] | None:
        """Climb the ladder and get the rounds ready. None when no game or no round fits."""
        self.prepare("find_games", {"game_id": self.runner.open_game_id})
        maps = list(dict.fromkeys(nonblank_text(entry.game.map) for entry in self.elsewhere))
        base = [self.reach.map] if self.in_open_game or self.found.same_map else maps[:1]
        if not base:
            self._name_what_was_left()
            return None
        self.map = base[0]
        coverage = self.prepare(
            "check_coverage", {"team": self.reach.team_id, "map": self.map, "side": side_label(self.reach.side)}
        )
        weaker = map_key(self.map) != map_key(self.reach.map)
        rounds, every_buy = self._rounds(self.map, weaker)
        beyond = [ref for ref in rounds.rounds if ref.game_id != self.runner.open_game_id]
        # Without this game's map, the first look already read the games on every map.
        if self.map and (weaker or self.reach.other_maps or not beyond):
            for name in maps:
                if name != self.map:
                    self._rounds(name, True)
        self._name_what_was_left()
        if not rounds.rounds and (there := next((item for item in self.sets if item[0].rounds), None)):
            # This map has none of the rounds asked about, so the counts start from the first map that has some.
            rounds, _, weaker = there
            self.map, self.nothing_on = self._label(rounds.rounds[0].game_id).map, self.map
        if not (rounds.rounds or every_buy.rounds):
            return None
        # What is drawn goes on the open game's map, so only its own places can be.
        if map_key(self.map) == map_key(self.game.label.map):
            self.map_places = places_for_map(self.map)
        label = self.game.label.model_copy(update={"map": self.map})
        everyone = self.game.model_copy(update={"label": label, "players": self._players()})
        tools = ToolList(
            everyone, self.runner.coach_team_id, {self.reach.team_id: self.reach.team}, player_totals=False
        )
        for tool in ("find_rounds", "compare"):
            del tools.models[tool]
        facts = [
            RULES.format(
                team=self.reach.team,
                we=self.we,
                definition=rounds.definition,
                rounds=rounds.name,
                every_buy=every_buy.name,
            ),
            "Games: " + json.dumps([self._words(item) for item in self.looked_at()], ensure_ascii=False),
            *([review.text] if review is not None else []),
            self.show(coverage),
            f"{rounds.name} {rounds.definition}: {rounds.sample.round_count} rounds.\n"
            f"{every_buy.name} {every_buy.definition}: {every_buy.sample.round_count} rounds.",
            *(self._highlighted(rounds, highlighted) if not weaker else []),
        ]
        return tools, [
            {"role": "system", "content": "\n\n".join(facts)},
            {"role": "user", "content": self.asked.for_the_model()},
        ]

    def _players(self) -> list[PlayerAgent]:
        """Everyone in the games looked at. Options only come from the agents the coach's team played in the open game
        (rule 5), so its players in other games are left out."""
        players = {(player.player_name, player.agent): player for player in self.game.players or []}
        for games in self.runner.results:
            for row in games.games if isinstance(games, GameSet) else []:
                for player in row.players or []:
                    if player.team_id != self.runner.coach_team_id:
                        players.setdefault((player.player_name, player.agent), player)
        return list(players.values())

    def _rounds(self, map_name: str | None, weaker: bool) -> tuple[RoundSet, RoundSet]:
        opponent = {"opponent": self.reach.opponent_id} if self.reach.opponent_id else {}
        games = self.prepare("find_games", {"team": self.reach.team_id, "map": map_name, **opponent})
        winner = self.asked_rounds.winner
        shared = {
            "game_set": games.name,
            "team": self.reach.team_id,
            "side": side_label(self.reach.side),
            **({"winner": "team" if winner == self.reach.team_id else "opponent"} if winner else {}),
        }
        rounds = self.prepare("find_rounds", {**shared, **buy_filter(self.reach.buy)})
        every_buy = self.prepare("find_rounds", shared)
        self.sets.append((rounds, every_buy, weaker))
        return rounds, every_buy

    def run(self, tool: str, args: dict) -> ToolResult:
        if tool == "economy":
            # Saves out of the rounds they saved in would always be all of them.
            every = {rounds.name: every_buy.name for rounds, every_buy, _ in self.sets}
            args = {**args, "round_set": every.get(args.get("round_set"), args.get("round_set"))}
        return super().run(tool, args)

    def _highlighted(self, rounds: RoundSet, places: list[str]) -> list[str]:
        counts = []
        for place in places[:2]:
            for tool, split in (("position_heat", {}), ("ability_use", {"split_by": "facing"})):
                try:
                    args = {"round_set": rounds.name, "area": place, "part": "before_plant", **split}
                    counts.append(self.show(self.prepare(tool, args)))
                except ValueError:
                    continue
        return ["Already counted in the highlighted places:\n" + "\n".join(counts)] if counts else []

    # What the answer says about its games.

    def _label(self, game_id: str) -> GameLabel:
        return game_label(self.entries[game_id].game)

    def _opponent(self, game_id: str) -> str | None:
        teams = self.entries[game_id].game.teams
        return next((nonblank_text(team.name) for team in teams if team.id != self.reach.team_id), None)

    def looked_at(self) -> list[LookedAt]:
        looked = []
        every_buys = {every_buy.name for _, every_buy, _ in self.sets}
        # The rounds the answer's counts are over: at every buy level when that is all it shows.
        whole = bool(self.good_claims) and all(item.result.round_set in every_buys for item in self.good_claims)
        for asked_for, every_buy, weaker in self.sets:
            rounds = every_buy if whole else asked_for
            searched = {ref.game_id for ref in [*rounds.rounds, *rounds.excluded_rounds]}
            searched |= {item.label.game_id for item in rounds.unavailable_games}
            for game_id in self.entries:
                if game_id in searched:
                    count, problem = rounds_in(game_id, [rounds])
                    looked.append(
                        LookedAt(
                            game=self._label(game_id),
                            opponent=self._opponent(game_id),
                            this_game=game_id == self.runner.open_game_id,
                            weaker=weaker,
                            round_count=count,
                            problem=problem,
                        )
                    )
        return looked

    def _words(self, looked: LookedAt) -> str:
        date = looked.game.date.isoformat() if looked.game.date else "date not recorded"
        this = "this game, " if looked.this_game else ""
        return f"{this}against {looked.opponent or 'an unnamed team'}, {date}, {looked.game.map or 'map not recorded'}"

    def _name_what_was_left(self):
        looked, team = self.looked_at(), self.reach.team
        read = {item.game.game_id for item in looked}
        maps = [entry for entry in self.found.other_maps if entry.game.id not in read]
        # With some of them read, the rest are over the limit.
        include = None if any(item.weaker for item in looked) else "other_maps"
        named = (
            ("older", self.found.older, f"{team} in older games{self._on_the_map}", None),
            ("other_maps", maps, f"{team} on other maps", include),
            ("removed", self.found.removed, "Games you removed", None),
        )
        self.not_looked_at = [
            NotLookedAt(kind=kind, text=text, game_ids=[entry.game.id for entry in entries], look=look)
            for kind, entries, text, look in named
            if entries
        ]

    @property
    def _on_the_map(self) -> str:
        return f" on {self.reach.map}" if self.reach.map else ""

    def _games(self) -> str:
        teams = {
            team.id: nonblank_text(team.name) for entry in self.source.entries.values() for team in entry.game.teams
        }
        against = f" against {teams.get(self.reach.opponent_id)}" if self.reach.opponent_id else ""
        return f"{self.reach.team} games{against}{self._on_the_map}"

    def _about_the_games(self) -> dict[str, object]:
        return {"looked_at": self.looked_at(), "not_looked_at": self.not_looked_at}

    def no_answer(self, *, unreadable: bool = False) -> Answer:
        answer = super().no_answer(unreadable=unreadable)
        rounds = self.sets[0][0] if self.sets else None
        some = any(asked_for.rounds for asked_for, _, _ in self.sets)
        if rounds is None and self.found.removed:
            message = "Every game I could look at was removed."
        elif rounds is None:
            message = f"There are no {self._games()} here. Load one to compare."
        elif not some:
            message = f"I found no rounds of {self._which_rounds(rounds)} in the games I looked at."
        else:
            message = "I couldn't find an answer in these games."
        notes = list(answer.notes)
        if self.open_game_totals:
            notes.append("I can count player kill and death totals for the open game.")
        return answer.model_copy(update={"message": message, "notes": notes, **self._about_the_games()})

    def answered(self, verdict: Verdict, *, left_out: bool = False, ran_out: bool = False) -> Answer:
        answer = super().answered(verdict, left_out=left_out, ran_out=ran_out)
        return answer.model_copy(update=self._about_the_games())

    def finish(self, *, ran_out: bool = False) -> Answer:
        self.finishing = True
        return super().finish(ran_out=ran_out).model_copy(update=self._about_the_games())

    # One picked row, written out for each part of the look.

    def spread(self, item: CitedClaim) -> list[CitedClaim]:
        try:
            return self._spread(item)
        except LimitReached:
            if self.finishing:
                return []
            raise

    def _spread(self, item: CitedClaim) -> list[CitedClaim]:
        result, row = item.result, item.row
        filters = {key: value for key, value in result.filters.items() if value is not None}
        if isinstance(result, HeatCount) and not filters.get("area"):
            # Only a count of one place says how often each game had nobody there.
            result = self.prepare(result.tool, {"round_set": result.round_set, **filters, "area": row.area})
            (row,) = result.rows
        at, kind = next(
            (index, kind)
            for index, sets in enumerate(self.sets)
            for kind in (0, 1)
            if sets[kind].name == result.round_set
        )
        claims = self._parts(result, row, self.sets[at][2])
        elsewhere = [sets[kind] for sets in self.sets[at + 1 :] if sets[kind].rounds]
        if elsewhere and (getattr(row, "area", None) or getattr(row, "facing", None)):
            self.has_places_elsewhere = True
            return claims
        # Naming the ability or gun gives a count of 0 where it wasn't used.
        if isinstance(row, AbilityRow):
            filters |= {"agent": row.agent, "ability": row.ability}
        elif isinstance(row, WeaponRow):
            filters |= {"gun": row.gun}
        for rounds in elsewhere:
            try:
                there = self.prepare(result.tool, {"round_set": rounds.name, **filters})
                same = next((other for other in there.rows if other.names == row.names), None)
            except ValueError:
                same = None
            if same is not None:
                claims += self._parts(there, same, True)
            else:
                self.not_on.add(self._label(rounds.rounds[0].game_id).map)
        return claims

    def _parts(self, result: CountResult, row: CountRow, weaker: bool) -> list[CitedClaim]:
        def same(rows: Sequence[CountRow]) -> CountRow | None:
            return next((other for other in rows if other.names == row.names and other.count is not None), None)

        open_id = self.runner.open_game_id
        by_game = {split.game.game_id: same(split.rows) for split in result.by_game}
        if not by_game:
            (game_id,) = [label.game_id for label in result.games] or [None]
            by_game = {game_id: row if row.count is not None else None}
        parts: list[tuple[list[str], CountRow | None]] = [([open_id], by_game.get(open_id))]
        for split in result.by_opponent:
            others = [game_id for game_id in split.game_ids if game_id != open_id]
            if len(others) == len(split.game_ids):
                parts.append((others, same(split.rows)))
            elif others:
                # The open game stands on its own, so the rest of the games against this team do too.
                parts += [([game_id], by_game.get(game_id)) for game_id in others]
                parts.append((split.game_ids, same(split.rows)))
        if not result.by_opponent:
            parts += [([game_id], found) for game_id, found in by_game.items() if game_id != open_id]
        claims = []
        for game_ids, found in parts:
            if found is None or not found.out_of:
                continue
            claims.append(self._part(result, found, game_ids, weaker))
        return [claim for claim in claims if claim is not None]

    def _part(self, result: CountResult, row: CountRow, game_ids: list[str], weaker: bool) -> CitedClaim | None:
        open_id = self.runner.open_game_id
        labels = [self._label(game_id) for game_id in game_ids]
        opponent = self._opponent(game_ids[0])
        if isinstance(row, RoundWinRow):
            where = round_win_game_words(result, row, open_id, weaker)
        elif game_ids == [open_id]:
            where = "in this game"
        elif isinstance(row, DuelRow) or opponent is None:
            where = ""
        else:
            where = f"on {labels[0].map} " if weaker else ""
            where += f"against {opponent}"
        text = sentence(row, result, round_set_for(result, self.runner.results), where)
        if text is None:
            return None
        scope = ClaimScope(
            games=labels,
            opponent=opponent,
            this_game=game_ids == [open_id],
            with_this_game=open_id in game_ids and len(game_ids) > 1,
            weaker=weaker,
        )
        return CitedClaim(Claim(text=text, result=result.name, rounds=claim_rounds(row)), result, row, scope)

    def fact(self, item: CitedClaim) -> AnswerClaim:
        """Name the game of each round the count left out, as a round number alone fits every game."""
        # The panels show the open game, so only a claim about it alone has one to open.
        fact = super().fact(replace(item, result=item.result.model_copy(update={"sample": item.row.sample})))
        if not (item.scope and item.scope.this_game):
            fact.view, fact.opens_in = None, "chat"
            # The open game's own claim already marks the place.
            fact.marks = []
        rounds = round_set_for(item.result, self.runner.results)
        game_ids = [label.game_id for label in item.scope.games] if item.scope else []
        return fact.model_copy(update={"not_counted": self._left_out(item.row.left_out, item.result, rounds, game_ids)})

    def _left_out(
        self,
        refs: list[ExcludedRound],
        result: CountResult,
        rounds: RoundSet,
        game_ids: Iterable[str] | None = None,
    ) -> list[str]:
        """What a count left out, with the game named, in these games or in every game looked at."""
        gaps = []
        for game_id in self.entries if game_ids is None else game_ids:

            def here(refs: Sequence[RoundRef], game_id=game_id) -> list:
                return [ref for ref in refs if ref.game_id == game_id]

            of_result = {"excluded_rounds": here(result.excluded_rounds)}
            if hasattr(result, "unplaced_rounds"):
                of_result["unplaced_rounds"] = here(result.unplaced_rounds)
            unavailable = [game for game in rounds.unavailable_games if game.label.game_id == game_id]
            gaps += [
                f"{self._name(game_id)}: {gap}"
                for gap in not_counted(
                    here(refs),
                    result.model_copy(update=of_result),
                    rounds.model_copy(
                        update={"excluded_rounds": here(rounds.excluded_rounds), "unavailable_games": unavailable}
                    ),
                )
            ]
        return gaps

    def _name(self, game_id: str) -> str:
        if game_id == self.runner.open_game_id:
            return "This game"
        label = self._label(game_id)
        date = f", {label.date.day} {label.date:%b}" if label.date else ""
        # The maps of one series share the opponent and the date.
        elsewhere = f", {label.map or 'map not recorded'}" if map_key(label.map) != map_key(self.game.label.map) else ""
        return f"vs {self._opponent(game_id) or 'unnamed team'}{date}{elsewhere}"

    def _gap(self, item: LookedAt) -> str:
        misses = "may miss some rounds" if item.round_count else "has no counted round"
        return f"{self._name(item.game.game_id)} {misses}: {item.problem.rstrip('.')}."

    def ranges(self, refs) -> str:
        by_game = {ref.game_id: [other for other in refs if other.game_id == ref.game_id] for ref in refs}
        return "; ".join(f"{self._name(game_id)}, {round_ranges(found)}" for game_id, found in by_game.items())

    def _size_notes(self, claims: list[CitedClaim]) -> list[str]:
        # Each claim is small on its own, so the note says how small the whole look is.
        base = [item for item in claims if item.scope and not item.scope.weaker] or claims
        counted = {(ref.game_id, ref.round_number) for item in base for ref in item.row.sample.rounds}
        games = {game_id for game_id, _ in counted}
        size = " in ".join(
            f"{n} {word}{'' if n == 1 else 's'}" for n, word in ((len(counted), "round"), (len(games), "game"))
        )
        notes = []
        if len(counted) < MIN_ROUNDS:
            notes.append(f"Only a few rounds: {size}.")
        elif len(counted) < SMALL_SAMPLE_ROUNDS:
            notes.append(f"Small sample: {size}.")
        every_game = {ref.game_id for item in claims for ref in item.row.sample.rounds}
        if len(every_game) == 1:
            notes.append(ONE_GAME)
        return notes

    def _answer_notes(self, verdict: Verdict, claims: list[CitedClaim]) -> list[str]:
        notes = self._size_notes(claims)
        removed = any(map_key(entry.game.map) == map_key(self.reach.map) for entry in self.found.removed)
        if self.reach.map and not (self.found.same_map or removed):
            notes.append(f"No other {self._games()} here. Load one to compare.")
        by_buy = any(item.result.round_set in {rounds.name for rounds, _, _ in self.sets} for item in claims)
        if self.nothing_on and by_buy:
            notes.append(f"I found none of these rounds on {self.nothing_on}, so they are from other maps.")
        if not self.reach.map:
            notes.append("This game's map isn't recorded, so the other games may be on other maps.")
        notes += [self._gap(item) for item in self.looked_at() if item.problem]
        asked = (self.reach.result_note, self.reach.side_note, self.reach.buy_note if by_buy else None)
        notes += [note for note in asked if note]
        if self.not_on:
            notes.append(f"There was nothing to count for this on {' or '.join(sorted(self.not_on))}.")
        if self.has_places_elsewhere:
            notes.append("Other maps have other places, so a count of a place is only for this map.")
        if self.unread:
            notes.append("Some games in the library could not be read, so they are missing here.")
        rest = super()._answer_notes(verdict.model_copy(update={"notes": []}), claims)
        return [*notes, *rest]
