"""Each player's ability state over a round on Replay: recorded charges and ultimate points, and estimates of when a
used charge comes back and how much fuel is left, from the per-patch rules file (D-061).

Recorded data always wins over an estimate. An estimate says what it was worked out from: the game's patch, the rule
and the use it counts from. Without a rule, or without a time it needs, a value is None, which means unknown.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .abilities import ability_texts
from .ability_rules import AbilityRule, RuleMatch, RulesFile, has_rules, rule_for, ultimate_rule
from .agents import name_key
from .models import (
    AbilityStates,
    ActiveUse,
    Cast,
    ChargeSpan,
    ChargeTimer,
    FuelSpan,
    FuelTimer,
    Kill,
    PlayerSample,
    RuleBasis,
    Timeline,
    UltimateSpan,
    UltimateTimer,
)

UNKNOWN_CHARGES = "The records don't say how many charges the player had."
MORE_THAN_RULE = "The records show more charges than the rules allow on this patch, so the rule doesn't fit."
NO_TIMES = "The round's events weren't recorded, so the kills since the use aren't known."
NO_RULE_VALUE = "The rules don't give how this ability comes back on this patch."


def basis(match: RuleMatch) -> RuleBasis:
    rule = match.rule
    return RuleBasis(
        patch=match.patch,
        name=rule.name,
        rule_from_patch=rule.from_patch,
        rule_to_patch=rule.to_patch,
        sources=rule.sources,
    )


@dataclass
class PlayerRecord:
    """One player's samples, uses and kills in the round, in time order."""

    agent: str | None = None
    samples: list[PlayerSample] = field(default_factory=list)
    casts: list[Cast] = field(default_factory=list)
    kills: list[datetime] = field(default_factory=list)


def by_player(timeline: Timeline) -> dict[str, PlayerRecord]:
    players: dict[str, PlayerRecord] = {}
    for sample in timeline.players or []:
        record = players.setdefault(sample.player_id, PlayerRecord())
        record.samples.append(sample)
        record.agent = sample.agent or record.agent
    for event in timeline.events or []:
        if isinstance(event, Cast) and event.player_id in players:
            players[event.player_id].casts.append(event)
        # A kill of a teammate or oneself doesn't bring an ability back.
        elif isinstance(event, Kill) and event.label == "kill" and event.killer_id in players:
            players[event.killer_id].kills.append(event.at)
    return players


def recorded_charges(samples: Iterable[PlayerSample], ability_id: str) -> list[tuple[datetime, int | None]]:
    """Each change in the recorded charges of one ability. An inventory without it doesn't say, so it is unknown."""
    key = name_key(ability_id)
    changes: list[tuple[datetime, int | None]] = []
    for sample in samples:
        held = [a.charges for a in sample.abilities or [] if name_key(a.id) == key]
        value = held[0] if len(held) == 1 else None
        if changes and changes[-1][0] == sample.at:
            changes[-1] = (sample.at, value)  # The last sample at a moment holds the state after it.
        elif not changes or changes[-1][1] != value:
            changes.append((sample.at, value))
    # Two samples at one moment can bring a value back to the one before them.
    return [change for i, change in enumerate(changes) if i == 0 or changes[i - 1][1] != change[1]]


def charge_spans(rule: AbilityRule, changes: list[tuple[datetime, int | None]], kills: list[datetime] | None):
    """Spans of one ability's state: recorded charges, and when the rule says a used charge is back.

    A charge comes back one at a time, counted from when it was used, or from the last one back. A recorded rise in
    charges resets the count, as the records have caught up. A recharge only gives back what the player had this
    round, up to the most the rule allows, as a charge never bought isn't known to come back.
    """
    recharge = rule.recharge
    seconds = recharge.seconds if recharge is not None and recharge.kind == "cooldown" else None
    needed = recharge.kills if recharge is not None and recharge.kind == "kills" else None
    spans: list[ChargeSpan] = []
    charges: int | None = None
    held = 0  # The most charges recorded this round, which a recharge gives back up to.
    due = 0
    counting_from: datetime | None = None

    def target() -> int:
        return min(held, rule.max_charges) if rule.max_charges is not None else held

    def kills_since(start: datetime, until: datetime | None = None) -> list[datetime]:
        return [k for k in kills or [] if k > start and (until is None or k <= until)]

    def emit(at: datetime):
        if charges is None:
            span = ChargeSpan(from_at=at, status="unknown", charges=None, unknown_reason=UNKNOWN_CHARGES)
        elif rule.max_charges is not None and charges > rule.max_charges:
            span = ChargeSpan(from_at=at, status="unknown", charges=charges, unknown_reason=MORE_THAN_RULE)
        elif counting_from is None:
            span = ChargeSpan(from_at=at, status="due" if due else "idle", charges=charges, due=due)
        elif seconds is not None:
            span = ChargeSpan(
                from_at=at,
                status="recharging",
                charges=charges,
                due=due,
                used_at=counting_from,
                back_at=counting_from + timedelta(seconds=seconds),
            )
        elif needed is not None and kills is not None:
            span = ChargeSpan(
                from_at=at,
                status="recharging",
                charges=charges,
                due=due,
                used_at=counting_from,
                kills_needed=needed - len(kills_since(counting_from, at)),
            )
        else:
            reason = NO_TIMES if needed is not None else NO_RULE_VALUE
            span = ChargeSpan(
                from_at=at, status="unknown", charges=charges, used_at=counting_from, unknown_reason=reason
            )
        if spans and spans[-1].model_dump(exclude={"from_at"}) == span.model_dump(exclude={"from_at"}):
            return
        if spans and spans[-1].from_at == at:
            spans.pop()
        spans.append(span)

    def come_back_before(until: datetime | None):
        """Each charge the rule brings back before `until`, one at a time, and each kill that brings one nearer."""
        nonlocal due, counting_from
        while counting_from is not None and charges is not None and charges + due < target():
            if seconds is not None:
                back = counting_from + timedelta(seconds=seconds)
            elif needed is not None and kills is not None:
                counted = [kill for kill in kills_since(counting_from) if until is None or kill < until]
                for kill in counted[: needed - 1]:
                    if spans and kill > spans[-1].from_at:  # Kills already shown, before a recorded change, aren't.
                        emit(kill)
                if len(counted) < needed:
                    break
                back = counted[needed - 1]
            else:
                break
            if until is not None and back >= until:
                break
            due += 1
            counting_from = back if charges + due < target() else None
            emit(back)

    for at, value in changes:
        come_back_before(at)
        before = charges
        charges = value
        if value is None:
            due, counting_from = 0, None
        else:
            if before is not None and value > before:
                # The records show a charge back: they win over the estimate, and the next one counts from here.
                due = max(0, due - (value - before))
                counting_from = None
            held = max(held, value)
            due = min(due, max(0, target() - value))
            if value + due < target() and counting_from is None and before is not None:
                counting_from = at
            elif value + due >= target():
                counting_from = None
        emit(at)
    come_back_before(None)
    return spans


def charge_timer(player_id: str, ability_id: str, match: RuleMatch | None, record: PlayerRecord, events: bool):
    if match is None:
        return ChargeTimer(player_id=player_id, ability_id=ability_id, kind="unknown", rule=None, spans=[])
    rule = match.rule
    recharge = rule.recharge
    kind = recharge.kind if recharge is not None else "unknown"
    active = []
    if rule.duration_seconds is not None:
        active = [
            ActiveUse(used_at=cast.at, ends_at=cast.at + timedelta(seconds=rule.duration_seconds))
            for cast in record.casts
            if name_key(cast.ability_id) == name_key(ability_id) and cast.time_recorded
        ]
    spans = []
    if kind in ("cooldown", "kills"):
        changes = recorded_charges(record.samples, ability_id)
        spans = charge_spans(rule, changes, record.kills if events else None)
    return ChargeTimer(
        player_id=player_id,
        ability_id=ability_id,
        kind=kind,
        seconds=recharge.seconds if recharge is not None and recharge.kind == "cooldown" else None,
        kills=recharge.kills if recharge is not None and recharge.kind == "kills" else None,
        max_charges=rule.max_charges,
        duration_seconds=rule.duration_seconds,
        rule=basis(match),
        spans=spans,
        active=active,
    )


FUEL_UNKNOWN = "The rules don't give this pool's fuel numbers on this patch."
ALL_ON_UNKNOWN = "The rules don't give how fast this fuel drains with more than one of its abilities on, on this patch."
NO_TIME = "The records don't give a readable time for a use, so the fuel left from then isn't known."


def fuel_spans(
    matches: dict[str, RuleMatch], casts: list[Cast], start: datetime | None, end: datetime | None
) -> tuple[float | None, list[FuelSpan]]:
    """Fuel left in one pool, at least: full at the start of the round, and each use counted as on from when it was used
    until the fuel ran out. The records say when an ability was turned on, never when it was turned off, so this is
    the least fuel the player can have had. Using an ability again shows it had at least the fuel to turn it on.
    Fuel that comes back is counted only when the rules give both how fast and after what delay. With more than one
    ability on, the fuel drains at the rate the rules give for all of them on, which isn't the sum of their rates."""
    fuels = [match.rule.fuel for match in matches.values()]

    def shared(name: str):
        """A value every ability of the pool gives the same, else unknown."""
        values = {getattr(fuel, name) for fuel in fuels}
        return values.pop() if len(values) == 1 else None

    capacity = shared("capacity") if fuels else None
    if start is None:
        return capacity, []
    if capacity is None:
        return None, [FuelSpan(from_at=start, status="unknown", fuel_at_least=None, unknown_reason=FUEL_UNKNOWN)]
    drains = {ability_id: match.rule.fuel.drain_per_second for ability_id, match in matches.items()}

    regen, delay, least_on = shared("regen_per_second"), shared("regen_delay_seconds"), shared("min_to_activate")
    all_on = shared("drain_all_on_per_second")

    def drain(abilities: set[str]) -> float | None:
        """How fast the fuel drains with these abilities on, or None when the rules don't say."""
        if len(abilities) == 1:
            return drains[next(iter(abilities))]
        return all_on if abilities == set(matches) else None

    spans: list[FuelSpan] = []
    fuel, at, on, used_at = capacity, start, set(), None
    off_since: datetime | None = None
    unknown: str | None = None  # Why the fuel left can't be worked out from here on.

    def emit(moment: datetime):
        if unknown:
            span = FuelSpan(
                from_at=moment, status="unknown", fuel_at_least=None, used_at=used_at, unknown_reason=unknown
            )
        elif on:
            span = FuelSpan(
                from_at=moment,
                status="draining",
                fuel_at_least=round(fuel, 3),
                per_second=-drain(on),
                on=sorted(on),
                used_at=used_at,
            )
        elif fuel >= capacity:
            span = FuelSpan(from_at=moment, status="full", fuel_at_least=capacity, used_at=used_at)
        elif refilling(moment):
            span = FuelSpan(
                from_at=moment, status="refilling", fuel_at_least=round(fuel, 3), per_second=regen, used_at=used_at
            )
        else:
            span = FuelSpan(from_at=moment, status="holding", fuel_at_least=round(fuel, 3), used_at=used_at)
        if spans and spans[-1].from_at == moment:
            spans.pop()
        spans.append(span)

    def refilling(moment: datetime) -> bool:
        return (
            regen is not None
            and delay is not None
            and off_since is not None
            and moment >= off_since + timedelta(seconds=delay)
            and fuel < capacity
        )

    def advance(until: datetime):
        """Run the fuel forward to `until`, adding a span where it runs out, starts to refill or is full again."""
        nonlocal fuel, at, on, off_since
        while at < until and not unknown:
            if on:
                rate = drain(on)
                empty = at + timedelta(seconds=fuel / rate)
                if empty <= until:
                    fuel, at, on, off_since = 0.0, empty, set(), empty
                    emit(at)
                    continue
                fuel -= rate * (until - at).total_seconds()
            elif regen is not None and delay is not None and off_since is not None and fuel < capacity:
                begins = max(at, off_since + timedelta(seconds=delay))
                if begins >= until:
                    break
                if begins > at:
                    at = begins
                    emit(at)
                full = at + timedelta(seconds=(capacity - fuel) / regen)
                if full <= until:
                    fuel, at = capacity, full
                    emit(at)
                    continue
                fuel += regen * (until - at).total_seconds()
            at = until

    emit(start)
    for cast in sorted(casts, key=lambda cast: cast.at):
        if end is not None and cast.at > end:
            break
        advance(cast.at)
        ability_id = next(a for a in matches if name_key(a) == name_key(cast.ability_id))
        if not cast.time_recorded:
            unknown = NO_TIME
        elif drain(on | {ability_id}) is None:
            unknown = FUEL_UNKNOWN if drains[ability_id] is None or len(on | {ability_id}) == 1 else ALL_ON_UNKNOWN
        else:
            if least_on is not None and fuel < least_on:
                # Turning it on again shows there was at least this much fuel.
                fuel = least_on
            on.add(ability_id)
            used_at, off_since = cast.at, None
        emit(cast.at)
        if unknown:
            break
    if not unknown and end is not None:
        advance(end)
    return capacity, spans


def fuel_timers(player_id: str, agent: str, patch: str | None, record: PlayerRecord, rules: RulesFile | None):
    """One timer per ability of each fuel pool the player's agent has."""
    timers = []
    abilities = {a.id for sample in record.samples for a in sample.abilities or []}
    abilities |= {cast.ability_id for cast in record.casts}
    seen: set[str] = set()
    start = record.samples[0].at if record.samples else None
    end = record.samples[-1].at if record.samples else None
    if record.casts:
        end = max(end, record.casts[-1].at) if end else record.casts[-1].at
    for ability_id in sorted(abilities):
        match = rule_for(agent, ability_id, patch, rules)
        if match is None or match.rule.fuel is None or name_key(ability_id) in seen:
            continue
        pool = {ability_id: match}
        for other in match.rule.fuel.shared_with:
            other_match = rule_for(agent, other, patch, rules)
            if other_match is not None and other_match.rule.fuel is not None:
                recorded = next((a for a in abilities if name_key(a) == name_key(other)), other)
                pool[recorded] = other_match
        seen |= {name_key(a) for a in pool}
        casts = [cast for cast in record.casts if name_key(cast.ability_id) in {name_key(a) for a in pool}]
        capacity, spans = fuel_spans(pool, casts, start, end)
        for member, member_match in pool.items():
            timers.append(
                FuelTimer(
                    player_id=player_id,
                    ability_id=member,
                    pool=sorted(pool),
                    capacity=capacity,
                    rule=basis(member_match),
                    spans=spans,
                )
            )
    return timers


def ultimate_id(agent: str, record: PlayerRecord, patch: str | None, rules: RulesFile | None) -> str | None:
    """The recorded id of the agent's ultimate, by the rules file or else the ability catalog's slots."""
    match = ultimate_rule(agent, patch, rules)
    keys = {name_key(match.ability_id)} if match else set()
    keys |= {name_key(text.name) for text in ability_texts(agent) if text.kind == "ultimate"}
    recorded = {a.id for sample in record.samples for a in sample.abilities or []}
    found = sorted(a for a in recorded if name_key(a) in keys)
    if found:
        return found[0]
    return match.ability_id if match else None


def ultimate_timer(
    player_id: str,
    agent: str,
    record: PlayerRecord,
    patch: str | None,
    rules: RulesFile | None,
    seen_needed: dict[tuple[str, str | None], int | None] | None = None,
):
    """The ultimate's recorded points and ready over the round, and the points it needs: as seen in this game, the way
    the round bar's card reads them (`economy.ultimate_points_needed`, D-057), else from the rules for the patch."""
    ability_id = ultimate_id(agent, record, patch, rules)
    if ability_id is None:
        return None
    match = ultimate_rule(agent, patch, rules)
    # The round's samples and the barrier drop reports can spell an agent differently, such as "breach" and "Breach".
    seen = next(
        (
            points
            for (seen_player, seen_agent), points in (seen_needed or {}).items()
            if seen_player == player_id and seen_agent is not None and name_key(seen_agent) == name_key(agent)
        ),
        None,
    )
    from_rules = match.rule.ult_points if match else None
    needed, needed_from = (seen, "this game") if seen is not None else (from_rules, "rules" if from_rules else None)
    spans: list[UltimateSpan] = []
    for sample in record.samples:
        held = [a for a in sample.abilities or [] if name_key(a.id) == name_key(ability_id)]
        ready = None
        if len(held) == 1:
            (ultimate,) = held
            ready = (
                ultimate.charges > 0 if ultimate.charges is not None else (sample._ability_ready or {}).get(ultimate.id)
            )
        span = UltimateSpan(
            from_at=sample.at, time_recorded=sample._time_recorded, points=sample._ultimate_points, ready=ready
        )
        if spans and spans[-1].from_at == sample.at:
            spans.pop()
        if spans and (spans[-1].points, spans[-1].ready) == (span.points, span.ready):
            continue
        spans.append(span)
    if not spans:
        return None
    return UltimateTimer(
        player_id=player_id,
        ability_id=ability_id,
        points_needed=needed,
        points_needed_from=needed_from,
        rule=basis(match) if match else None,
        spans=spans,
    )


def ability_states(
    timeline: Timeline,
    patch: str | None,
    rules: RulesFile | None = None,
    *,
    seen_needed: dict[tuple[str, str | None], int | None] | None = None,
) -> AbilityStates:
    """Every player's ability state in the round, for Replay. `seen_needed` is the points each player's ultimate needs
    as seen in this game (`economy.ultimate_points_needed`)."""
    from .ability_rules import _rules

    covers = (rules or _rules()).covers
    result = AbilityStates(patch=patch, rules_cover=f"{covers.from_patch} to {covers.to_patch}")
    events = timeline.events is not None
    for player_id, record in sorted(by_player(timeline).items()):
        agent = record.agent
        if not agent:
            continue
        abilities = {a.id for sample in record.samples for a in sample.abilities or []}
        for ability_id in sorted(abilities):
            match = rule_for(agent, ability_id, patch, rules)
            if match is None and has_rules(agent, ability_id, rules):
                result.charges.append(charge_timer(player_id, ability_id, None, record, events))
            elif match is not None and match.rule.slot != "ultimate" and match.rule.fuel is None:
                timer = charge_timer(player_id, ability_id, match, record, events)
                if timer.spans or timer.active:
                    result.charges.append(timer)
        result.fuel += fuel_timers(player_id, agent, patch, record, rules)
        if (ultimate := ultimate_timer(player_id, agent, record, patch, rules, seen_needed)) is not None:
            result.ultimates.append(ultimate)
    return result
