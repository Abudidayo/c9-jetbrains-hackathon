import { useState } from "react";
import { Link } from "react-router-dom";
import "@fontsource/barlow-condensed/latin-800.css";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { mapImageUrl } from "../map";
import { OwnerBubble } from "../share/OwnerBubble";
import { TeamLogo } from "../teams/TeamLogo";
import { labelText, nameLabel, teamKey, type TeamLabel as PageLabel } from "./teamLabels";
import "./games.css";

interface GameCardProps {
  game: components["schemas"]["Game"];
  status: components["schemas"]["EvaluationStatus"] | null;
  outcome?: components["schemas"]["TeamGameResult"]["outcome"];
  // What the page calls a team. Without it, the card shows the name this game recorded.
  labelOf?: (team?: Team) => PageLabel;
  linked?: boolean;
  // On a team's page the card names the opponent and gives the score from that team's side, as "vs Opponent 13 - 9".
  team?: { id: string; name: string | null };
  // In the Library the card reads from the coach's team's side, as on My team (D-063).
  coachTeam?: { id: string; name?: string | null };
  // Someone else shared this game with the coach: their name, for their bubble on the card.
  sharedBy?: string;
  // Where the card opens, when not the game's own review, such as the copy someone shared.
  to?: string;
}

type Team = components["schemas"]["Team"];
type Outcome = "win" | "loss" | null;

const formatDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function CardPicture({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false);

  return src && !failed
    ? <img className="game-art-image" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span className="game-art-empty">No map picture</span>;
}

function TeamLabel({ team, labelOf }: { team?: Team } & Pick<GameCardProps, "labelOf">) {
  const label = labelOf?.(team) ?? nameLabel(team);
  return (
    <span className="game-team">
      <TeamLogo name={label.unnamed ? null : label.name} className="game-monogram" />
      <span className="game-team-label" title={labelText(label)}>
        <span className="game-team-name">{label.name}</span>
        {label.note && <small className="game-team-note"> ({label.note})</small>}
      </span>
    </span>
  );
}

// "vs Opponent" and the score. From one team's side, that team's score comes first and the card names only its
// opponent. A game without the coach's team names both, first team first, with no side taken.
function Versus({ first, second, firstScore, secondScore, own, labelOf }: {
  first?: Team; second?: Team; firstScore: number | null; secondScore: number | null; own: boolean;
} & Pick<GameCardProps, "labelOf">) {
  const hasScore = firstScore !== null && secondScore !== null;
  const name = (team?: Team) => labelText(labelOf?.(team) ?? nameLabel(team));
  // What the numbers count goes to hover and to a screen reader; on the card the score speaks for itself.
  const scoreLabel = `Rounds won in this game: ${name(first)} ${firstScore ?? "unknown"}, ${name(second)} ${
    secondScore ?? "unknown"}`;
  return (
    <span className="game-versus" data-neutral={!own || undefined}>
      <span className="game-versus-team">
        {!own && <TeamLabel team={first} labelOf={labelOf} />}
        <span className="game-versus-word">vs</span>
        <TeamLabel team={second} labelOf={labelOf} />
      </span>
      <span className="game-score" title={scoreLabel}>
        <span className="sr-only">{scoreLabel}</span>
        <span className="game-score-value" aria-hidden="true">
          <span data-leading={hasScore && firstScore > secondScore}>{firstScore ?? "?"}</span>
          <span className="game-score-divider">-</span>
          <span data-leading={hasScore && secondScore > firstScore}>{secondScore ?? "?"}</span>
        </span>
      </span>
    </span>
  );
}

const outcomeLabels = { win: "Won", loss: "Lost" };

// A game two teams of one ID played has no opponent and no result, as the service reports it (`scored` is false).
function sideOf(teams: Team[], side: { id: string; name?: string | null }) {
  const own = teams.find((recorded) => teamKey(recorded) === teamKey(side));
  if (!own) return null;
  // The service takes the other team to be the one with a different ID. With none, the game has no opponent.
  const opponent = teams.find((recorded) => teamKey(recorded) !== teamKey(own));
  const scored = !teams.some((recorded) => recorded !== own && teamKey(recorded) === teamKey(own));
  return { own, opponent, scored };
}

function resultOf(own: number | null, opponent: number | null): Outcome {
  return own === null || opponent === null || own === opponent ? null : own > opponent ? "win" : "loss";
}

export function GameCard({ game, status, outcome, labelOf, linked = true, team, coachTeam, sharedBy, to }: GameCardProps) {
  const date = game.started_at ? apiDate(game.started_at) : null;
  const mapName = game.map?.trim() || null;
  const picture = mapImageUrl(mapName, "card");
  // My team reads the card from the page's team; the Library from the coach's team, when it played.
  const side = team ? sideOf(game.teams, team) : coachTeam ? sideOf(game.teams, coachTeam) : null;
  const firstScore = side ? (side.scored ? side.own.rounds_won ?? null : null) : game.teams[0]?.rounds_won ?? null;
  const secondScore = side
    ? (side.scored ? side.opponent?.rounds_won ?? null : null)
    : game.teams[1]?.rounds_won ?? null;
  // My team has the service's result; the Library works it out from the score. A game without the coach's team has
  // no side, so no result.
  const result: Outcome | undefined = outcome !== undefined ? outcome
    : side ? resultOf(firstScore, secondScore) : undefined;
  const locked = status === "Done";
  const stage = game.stage?.trim();
  const played = `${game.event?.trim() || "Tournament unavailable"}${stage ? `, ${stage}` : ""}`;

  const content = (
    <>
      <span className="game-art" data-result={result ?? undefined}>
        <CardPicture key={picture} src={picture} />
        <span className="game-tags">
          {/* A drawn or unscored game has no result to show; the score already says so, and a screen reader hears it. */}
          {result === null && <span className="sr-only">Result unavailable</span>}
          {result && <span className="game-outcome game-tag" data-result={result}>{outcomeLabels[result]}</span>}
          {status === "In progress" && (
            <span className="game-evaluation game-tag"><span className="sr-only">Evaluation </span>Drafting</span>
          )}
          {status === null && (
            <span className="game-evaluation game-tag" title="The saved evaluation could not be read">
              <span className="sr-only">Evaluation </span>Status unavailable
            </span>
          )}
        </span>
        <span className="game-map-name">{mapName ?? "Unknown map"}</span>
        {sharedBy !== undefined && <OwnerBubble name={sharedBy} />}
      </span>
      <span className="game-body">
        <Versus
          first={side ? side.own : game.teams[0]}
          second={side ? side.opponent : game.teams[1]}
          firstScore={firstScore}
          secondScore={secondScore}
          own={Boolean(side)}
          labelOf={labelOf}
        />
        {/* The tournament and stage are off the card's face; pointing at the date shows them, and a screen reader hears them. */}
        <span className="game-meta" title={played}>
          {date && Number.isFinite(date.getTime())
            ? <time dateTime={game.started_at ?? undefined}>{formatDate.format(date)}</time>
            : <span>Date unavailable</span>}
          <span className="sr-only">, {played}</span>
        </span>
      </span>
      {/* A finished evaluation takes the whole card, as agent select says it once a pick is final. */}
      {locked && (
        <span className="game-locked">
          <span className="sr-only">Evaluation </span>
          <span className="game-locked-word">Locked in</span>
        </span>
      )}
    </>
  );

  return linked
    ? <Link className="game-card" data-locked={locked || undefined} to={to ?? `/library/games/${encodeURIComponent(game.id)}`}>{content}</Link>
    : <div className="game-card" data-locked={locked || undefined}>{content}</div>;
}
