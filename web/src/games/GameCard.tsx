import { useState } from "react";
import { Link } from "react-router-dom";
import type { components } from "../api/schema";
import { mapArtUrl } from "./mapArt";
import type { EvaluationStatus } from "./useCoachGames";
import "./games.css";

interface GameCardProps {
  game: components["schemas"]["Game"];
  status: EvaluationStatus;
  coachTeamId: string | null;
}

type Team = components["schemas"]["Team"];

const formatDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function stageLabel(stage: string | null) {
  const label = stage?.toLowerCase().replace(/[-\s]+/g, " ") ?? "";
  if (/\bgrand finals?\b/.test(label)) return "Grand Finals";
  if (/\bsemi ?finals?\b/.test(label)) return "Semifinals";
  if (/\bquarter ?finals?\b/.test(label)) return "Quarterfinals";
  if (/\bplay ?offs?\b/.test(label)) return "Playoffs";
  if (/\bgroups?\b/.test(label)) return "Groups";
  return "Stage unavailable";
}

function Monogram({ name }: { name: string | null | undefined }) {
  const words = name?.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.slice(0, 2).map((word) => Array.from(word)[0]).join("");
  return <span className="game-monogram" aria-hidden="true">{initials || "?"}</span>;
}

function MapArt({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="game-art-empty">No map picture</span>;
  }
  return (
    <img
      className="game-art-image"
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function TeamLabel({ team, coachTeamId }: { team?: Team; coachTeamId: string | null }) {
  const name = team?.name || "Unknown team";
  const side = !coachTeamId || !team ? undefined : team.id === coachTeamId ? "coach" : "opponent";
  return (
    <span className="game-team" data-side={side}>
      <Monogram name={team?.name} />
      <span className="game-team-name" title={name}>{name}</span>
    </span>
  );
}

export function GameCard({ game, status, coachTeamId }: GameCardProps) {
  const [first, second] = game.teams;
  const firstScore = first?.rounds_won ?? null;
  const secondScore = second?.rounds_won ?? null;
  const hasScore = firstScore !== null && secondScore !== null;
  const date = game.started_at ? new Date(game.started_at) : null;
  const art = mapArtUrl(game.map);
  const scoreLabel = `Rounds won in this game: ${firstScore ?? "unknown"} to ${secondScore ?? "unknown"}`;
  const cardTeamId = game.teams.some((team) => team.id === coachTeamId) ? coachTeamId : null;

  return (
    <Link className="game-card" to={`/library/games/${encodeURIComponent(game.id)}`}>
      <span className="game-art">
        <MapArt key={art} src={art} />
        <span className="game-map-name">{game.map || "Unknown map"}</span>
        <span className="game-meta">
          {date && Number.isFinite(date.getTime()) ? (
            <time className="game-chip" dateTime={game.started_at ?? undefined}>{formatDate.format(date)}</time>
          ) : <span className="game-chip">Date unavailable</span>}
          <span className="game-stage" title={game.event || "Tournament unavailable"}>
            <span className="sr-only">{game.event || "Tournament unavailable"}</span>
            <Monogram name={game.event} />
            {stageLabel(game.stage)}
          </span>
        </span>
        <span className="game-chip game-evaluation" data-status={status}>
          <span className="sr-only">Evaluation</span>
          {status}
        </span>
      </span>
      <span className="game-matchup">
        <TeamLabel team={first} coachTeamId={cardTeamId} />
        <span className="game-score" title={scoreLabel}>
          <span className="sr-only">{scoreLabel}</span>
          <span aria-hidden="true" data-leading={hasScore && firstScore > secondScore}>{firstScore ?? "?"}</span>
          <span className="game-score-divider" aria-hidden="true">-</span>
          <span aria-hidden="true" data-leading={hasScore && secondScore > firstScore}>{secondScore ?? "?"}</span>
        </span>
        <TeamLabel team={second} coachTeamId={cardTeamId} />
      </span>
    </Link>
  );
}
