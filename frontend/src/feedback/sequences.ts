import {
  MAX_SEQUENCE_LENGTH,
  MIN_ELIGIBLE_ROUNDS,
  MIN_OBSERVED_ROUNDS,
  MIN_SEQUENCE_LENGTH,
  OPENING_WINDOW_MS,
} from "./constants";
import {
  castKey,
  castText,
  compareStrings,
  isIdentified,
  ofRounds,
  type IdentifiedCast,
  type MatchView,
  type OpeningCast,
  type SkipLog,
} from "./context";
import type { Observation, RoundRef } from "./types";

/**
 * opening_utility_order.
 *
 * For each team on attack: take the team's ability casts in the first OPENING_WINDOW_MS, in time order. A sequence of
 * 2 or 3 casts (agent + ability) "matches" a round when it is an ordered subsequence of that list: the same casts in
 * the same order, other casts allowed in between. Subsequence rather than adjacency, because a teammate's unrelated
 * cast between two casts of a routine should not hide the routine.
 *
 * A sequence is reported when it matches in k >= MIN_OBSERVED_ROUNDS of the team's n >= MIN_ELIGIBLE_ROUNDS attack
 * rounds. Two clean-up steps keep the list short:
 *  1. A shorter sequence is dropped when a longer reported sequence contains it and matches in exactly the same
 *     rounds (the longer one explains it fully).
 *  2. Sequences of the same length that match in exactly the same rounds and share two casts in order are one run seen
 *     through different windows (a four-cast routine contains four 3-cast sequences). The first one (leftmost in the
 *     earliest round) is reported and the others are counted in `collapsed_similar_sequences`.
 */

type Embedding = number[]; // indexes into the round's cast list

interface Candidate {
  keys: string[];
  /** round position (index into the team's attack rounds) -> leftmost embedding in that round */
  embeddings: Map<number, Embedding>;
}

function enumerateSubsequences(keys: string[]): Map<string, { keys: string[]; embedding: Embedding }> {
  const found = new Map<string, { keys: string[]; embedding: Embedding }>();
  const visit = (start: number, chosen: number[]): void => {
    if (chosen.length >= MIN_SEQUENCE_LENGTH) {
      const seq = chosen.map((i) => keys[i] ?? "");
      const id = seq.join("\u001e");
      // Indexes are visited in increasing order, so the first embedding found is the leftmost one.
      if (!found.has(id)) found.set(id, { keys: seq, embedding: [...chosen] });
    }
    if (chosen.length === MAX_SEQUENCE_LENGTH) return;
    for (let i = start; i < keys.length; i += 1) visit(i + 1, [...chosen, i]);
  };
  visit(0, []);
  return found;
}

const isSubsequence = (small: string[], big: string[]): boolean => {
  let at = 0;
  for (const key of big) if (key === small[at]) at += 1;
  return at === small.length;
};

const sharesOrderedPair = (a: string[], b: string[]): boolean => {
  for (let i = 0; i < a.length; i += 1) {
    for (let j = i + 1; j < a.length; j += 1) {
      const pair = [a[i] ?? "", a[j] ?? ""];
      if (isSubsequence(pair, b)) return true;
    }
  }
  return false;
};

const compareEmbeddings = (a: Embedding, b: Embedding): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.length - b.length;
};

export function openingUtilityOrder(view: MatchView, casts: OpeningCast[], skips: SkipLog): Observation[] {
  // Casts the comparison cannot use: counted, never guessed. Only attack-side casts feed this kind.
  const unusable = casts.filter((c) => (c.side === "attack" || c.side === null) && !isIdentified(c));
  skips.add(
    "cast_identity_unknown",
    "opening_utility_order",
    "casts",
    "These opening casts have no agent, no ability name or no known caster, so they cannot be compared and are left out of the sequences.",
    unusable.length,
  );

  const observations: Observation[] = [];
  for (const team of view.match.teams) {
    const attackRounds = view.roundsOn(team.id, "attack");
    if (attackRounds.length < MIN_ELIGIBLE_ROUNDS) continue;

    const castsPerRound: IdentifiedCast[][] = attackRounds.map((round) =>
      casts
        .filter(isIdentified)
        .filter((c) => c.round === round && c.side === "attack" && c.teamId === team.id),
    );

    const candidates = new Map<string, Candidate>();
    castsPerRound.forEach((roundCasts, roundPos) => {
      for (const [id, { keys, embedding }] of enumerateSubsequences(roundCasts.map(castKey))) {
        const candidate = candidates.get(id) ?? { keys, embeddings: new Map() };
        candidate.embeddings.set(roundPos, embedding);
        candidates.set(id, candidate);
      }
    });

    const recurring = [...candidates.values()].filter((c) => c.embeddings.size >= MIN_OBSERVED_ROUNDS);
    const sameRounds = (a: Candidate, b: Candidate): boolean =>
      a.embeddings.size === b.embeddings.size && [...a.embeddings.keys()].every((r) => b.embeddings.has(r));

    // 1. Drop sequences that a longer recurring sequence contains and fully explains.
    const longest = recurring.filter((c) => c.keys.length === MAX_SEQUENCE_LENGTH);
    const unexplained = recurring.filter(
      (c) =>
        !longest.some(
          (l) => l.keys.length > c.keys.length && isSubsequence(c.keys, l.keys) && sameRounds(c, l),
        ),
    );

    // 2. Collapse overlapping sequences of one length that match in exactly the same rounds.
    const ordered = [...unexplained].sort(
      (a, b) =>
        b.keys.length - a.keys.length ||
        compareEmbeddings(firstEmbedding(a), firstEmbedding(b)) ||
        compareStrings(a.keys.join(">"), b.keys.join(">")),
    );
    const kept: { candidate: Candidate; collapsed: number }[] = [];
    for (const candidate of ordered) {
      const twin = kept.find(
        (k) =>
          k.candidate.keys.length === candidate.keys.length &&
          sameRounds(k.candidate, candidate) &&
          sharesOrderedPair(k.candidate.keys, candidate.keys),
      );
      if (twin) twin.collapsed += 1;
      else kept.push({ candidate, collapsed: 0 });
    }

    for (const { candidate, collapsed } of kept) {
      observations.push(
        toObservation(view, team.id, attackRounds.length, candidate, castsPerRound, attackRounds, collapsed),
      );
    }
  }
  return observations;
}

const firstEmbedding = (c: Candidate): Embedding => {
  const first = Math.min(...c.embeddings.keys());
  return c.embeddings.get(first) ?? [];
};

function toObservation(
  view: MatchView,
  teamId: string,
  n: number,
  candidate: Candidate,
  castsPerRound: IdentifiedCast[][],
  attackRounds: ReturnType<MatchView["roundsOn"]>,
  collapsed: number,
): Observation {
  const roundPositions = [...candidate.embeddings.keys()].sort((a, b) => a - b);
  const rounds: RoundRef[] = roundPositions.map((pos) => {
    const round = attackRounds[pos];
    const roundCasts = castsPerRound[pos] ?? [];
    return {
      round: round?.number ?? -1,
      round_index: round?.index ?? -1,
      winner_team_id: round?.winnerTeamId ?? null,
      moments: (candidate.embeddings.get(pos) ?? []).flatMap((at) => {
        const cast = roundCasts[at];
        return cast
          ? [
              {
                t_ms: cast.t_ms,
                player_id: cast.playerId,
                event_index: cast.eventIndex,
                label: `${castText(cast)} cast`,
              },
            ]
          : [];
      }),
    };
  });

  const first = castsPerRound[roundPositions[0] ?? 0];
  const sequence = (candidate.embeddings.get(roundPositions[0] ?? 0) ?? []).flatMap((at) => {
    const cast = first?.[at];
    return cast ? [{ agent: cast.agent, ability: cast.ability }] : [];
  });
  const k = roundPositions.length;
  return {
    id: `opening_utility_order:${teamId}:attack:${candidate.keys.join(">")}`,
    kind: "opening_utility_order",
    team_id: teamId,
    side: "attack",
    sentence: `${view.teamName(teamId)} cast ${sequence.map(castText).join(", then ")} in that order in the first ${OPENING_WINDOW_MS / 1000} s of ${ofRounds(k, n, "attack")}.`,
    k,
    n,
    unit: "rounds",
    rounds,
    detail: {
      sequence,
      window_ms: OPENING_WINDOW_MS,
      matching: "ordered_subsequence",
      collapsed_similar_sequences: collapsed,
    },
  };
}
