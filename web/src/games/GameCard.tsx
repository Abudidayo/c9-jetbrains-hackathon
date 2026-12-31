import { useState } from "react";
import { Link } from "react-router-dom";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { mapImageUrl } from "../map";
import { TeamLogo } from "../teams/TeamLogo";
import { evaluationStatusWords, labelText, nameLabel, teamKey, type TeamLabel as PageLabel } from "./teamLabels";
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
  // On a Library card, the coach's team comes first and carries its teal, its opponent red (D-063).
  coachTeam?: { id: string; name?: string | null };
}

type Team = components["schemas"]["Team"];

const formatDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

// C9-37 shows the stage word on the card, with the full recorded name in the tooltip.
function stageLabel(name: string | null) {
  if (!name) return "Stage unavailable";
  const label = name.toLowerCase().replace(/[-\s]+/g, " ");
  if (/\bgrand finals?\b/.test(label)) return "Grand Finals";
  if (/\bsemi ?finals?\b/.test(label)) return "Semifinals";
  if (/\bquarter ?finals?\b/.test(label)) return "Quarterfinals";
  if (/\bplay ?offs?\b/.test(label)) return "Playoffs";
  if (/\bgroups?\b/.test(label)) return "Groups";
  return name;
}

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

// The opponent and the score from one team's side, that team's score first, as on the prototype's My team board.
// A game with two teams of the team's own ID has no opponent and no result, as the service reports it (`scored` is
// false). Its score is missing, as neither slot can be taken as the team's own.
function Versus({ own, opponent, scored, labelOf }: {
  own: Team; opponent?: Team; scored: boolean;
} & Pick<GameCardProps, "labelOf">) {
  const ownScore = scored ? own.rounds_won ?? null : null;
  const opponentScore = scored ? opponent?.rounds_won ?? null : null;
  const hasScore = ownScore !== null && opponentScore !== null;
  const name = (team?: Team) => labelText(labelOf?.(team) ?? nameLabel(team));
  const scoreLabel = `Rounds won in this game: ${name(own)} ${ownScore ?? "unknown"}, ${name(opponent)} ${
    opponentScore ?? "unknown"}`;
  return (
    <span className="game-matchup game-versus">
      <span className="game-versus-team">
        <span className="game-versus-word">vs</span>
        <TeamLabel team={opponent} labelOf={labelOf} />
      </span>
      <span className="game-score" title={scoreLabel}>
        <span className="sr-only">{scoreLabel}</span>
        <span className="game-score-value" aria-hidden="true">
          <span data-leading={hasScore && ownScore > opponentScore}>{ownScore ?? "?"}</span>
          <span className="game-score-divider">-</span>
          <span data-leading={hasScore && opponentScore > ownScore}>{opponentScore ?? "?"}</span>
        </span>
        <span className="game-score-label" aria-hidden="true">Rounds won</span>
      </span>
    </span>
  );
}

const outcomeLabels = { win: "Won", loss: "Lost" };

function cardMapName(name: string | null): string | null {
  return name?.trim() || null;
}

// Both teams as a two-row scoreboard, the winner's row stronger. With the coach's team in the game it comes first.
function Matchup({ teams, labelOf, coachTeam }: { teams: Team[] } & Pick<GameCardProps, "labelOf" | "coachTeam">) {
  const ours = coachTeam && teams.findIndex((team) => teamKey(team) === teamKey(coachTeam));
  const [first, second] = ours === 1 ? [teams[1], teams[0]] : teams;
  const firstScore = first?.rounds_won ?? null;
  const secondScore = second?.rounds_won ?? null;
  const hasScore = firstScore !== null && secondScore !== null;
  const scoreLabel = `Rounds won in this game: ${firstScore ?? "unknown"} to ${secondScore ?? "unknown"}`;
  const row = (team: Team | undefined, score: number | null, other: number | null) => (
    <span className="game-row" data-leading={hasScore && score! > other!}>
      <TeamLabel team={team} labelOf={labelOf} />
      <span className="game-row-score" aria-hidden="true">{score ?? "?"}</span>
    </span>
  );
  return (
    <span className="game-matchup" data-ours={ours === 0 || ours === 1 || undefined}>
      {row(first, firstScore, secondScore)}
      {row(second, secondScore, firstScore)}
      <span className="game-score-label" aria-hidden="true">Rounds won</span>
      <span className="sr-only">{scoreLabel}</span>
    </span>
  );
}

export function GameCard({ game, status, outcome, labelOf, linked = true, team, coachTeam }: GameCardProps) {
  const date = game.started_at ? apiDate(game.started_at) : null;
  const recordedStage = game.stage?.trim() || null;
  const stage = stageLabel(recordedStage);
  const event = game.event?.trim() || "Tournament unavailable";
  // A Library card names every evaluation status, "Not started" included, as on LibA (Abudi, 2026-12-15). A team's card
  // on My team keeps its result and shows only a status the coach has set.
  const library = !team;
  const mapName = cardMapName(game.map);
  const picture = mapImageUrl(mapName, "card");
  const own = team && game.teams.find((recorded) => teamKey(recorded) === teamKey(team));
  // The service takes the other team to be the one with a different ID. With none, the game has no opponent.
  const opponent = own && game.teams.find((recorded) => teamKey(recorded) !== teamKey(own));
  const twin = own && game.teams.some((recorded) => recorded !== own && teamKey(recorded) === teamKey(own));
  const ours = coachTeam && game.teams.find((recorded) => teamKey(recorded) === teamKey(coachTeam));
  const other = ours && game.teams.find((recorded) => recorded !== ours);
  const oursWon = ours?.rounds_won != null && other?.rounds_won != null && ours.rounds_won !== other.rounds_won
    ? ours.rounds_won > other.rounds_won : undefined;
  // The thin line under the picture says who won: the team's result on My team, or the coach's team's in the Library.
  const result = outcome !== undefined ? outcome ?? undefined
    : oursWon === undefined ? undefined : oursWon ? "win" : "loss";

  const content = (
    <>
      <span className="game-art" data-result={result}>
        <CardPicture key={picture} src={picture} />
        <span className="game-tags">
          {outcome !== undefined && (
            <span className="game-outcome game-tag" data-result={outcome ?? "unknown"}>
              {outcome ? outcomeLabels[outcome] : "Result unavailable"}
            </span>
          )}
          {/* An invented game says so on every card it appears on (AGENTS.md: samples are labelled as invented). */}
          {game.source === "invented" && <span className="game-invented game-tag">Invented game</span>}
          {(library || status !== "Not started") && (
            <span className="game-evaluation game-tag" data-status={status ?? undefined}>
              <span className="sr-only">Evaluation</span>
              {status ? evaluationStatusWords(status) : "Status unavailable"}
            </span>
          )}
        </span>
        <span className="game-map-name">{mapName ?? "Unknown map"}</span>
      </span>
      <span className="game-body">
        {own
          ? <Versus own={own} opponent={opponent} scored={!twin} labelOf={labelOf} />
          : <Matchup teams={game.teams} labelOf={labelOf} coachTeam={coachTeam} />}
        <span className="game-meta">
          {date && Number.isFinite(date.getTime())
            ? <time dateTime={game.started_at ?? undefined}>{formatDate.format(date)}</time>
            : <span>Date unavailable</span>}
          {library && (
            // C9-37 shows the stage word on the card, with the full recorded name in the tooltip.
            <span className="game-stage" title={event}>
              <span className="sr-only">{event}</span>
              <span
                className="game-stage-name"
                role="group"
                title={recordedStage ?? stage}
                aria-label={recordedStage ? `Stage: ${recordedStage}` : stage}
              >
                <span aria-hidden="true">{stage}</span>
              </span>
            </span>
          )}
        </span>
      </span>
    </>
  );

  return linked
    ? <Link className="game-card" to={`/library/games/${encodeURIComponent(game.id)}`}>{content}</Link>
    : <div className="game-card">{content}</div>;
}
