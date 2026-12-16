import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router-dom";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { mapImageUrl } from "../map";
import { homeTeamIn } from "../teams/cloud9";
import { TeamLogo } from "../teams/TeamLogo";
import { teamInitials } from "../teams/teamLogos";
import { labelText, nameLabel, teamKey, type TeamLabel as PageLabel } from "./teamLabels";
import "./games.css";

interface GameCardProps {
  game: components["schemas"]["Game"];
  status: components["schemas"]["EvaluationStatus"] | null;
  // The coach's saved team. Each card colours Cloud9 instead when Cloud9 played in that game (D-041).
  coachTeamId: string | null;
  outcome?: components["schemas"]["TeamGameResult"]["outcome"];
  // What the page calls a team. Without it, the card shows the name this game recorded.
  labelOf?: (team?: Team) => PageLabel;
  linked?: boolean;
  // On a team's page the card names the opponent and gives the score from that team's side, as "vs Opponent 13 - 9".
  team?: { id: string; name: string | null };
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

// The tournament's initials. The match data has no tournament logo.
function EventMonogram({ name }: { name: string | null | undefined }) {
  return <span className="game-monogram" aria-hidden="true">{teamInitials(name) || "?"}</span>;
}

function CardPicture({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false);

  return src && !failed
    ? <img className="game-art-image" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span className="game-art-empty">No map picture</span>;
}

function TeamLabel({ team, coachTeamId, labelOf }: { team?: Team } & Pick<GameCardProps, "coachTeamId" | "labelOf">) {
  const side = !coachTeamId || !team ? undefined : team.id === coachTeamId ? "coach" : "opponent";
  const label = labelOf?.(team) ?? nameLabel(team);
  return (
    <span className="game-team" data-side={side}>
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
        <TeamLabel team={opponent} coachTeamId={null} labelOf={labelOf} />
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

const outcomeLabels = { win: "Win", loss: "Loss" };

function cardMapName(name: string | null): string | null {
  return name?.trim() || null;
}

/** The width an element takes with nothing squeezing it: a team's logo and its whole name on one line. */
function naturalWidth(element: HTMLElement) {
  const { width } = element.style;
  element.style.width = "max-content";
  const natural = element.getBoundingClientRect().width;
  element.style.width = width;
  return natural;
}

/**
 * Marks the row crowded when the two names, whole and on one line, can't fit beside the score. Until then the row
 * lays them out as the board does; once crowded each name gets half the row and is cut short. It is measured again
 * when the card changes width or a font arrives.
 */
function useCrowdedMatchup(row: RefObject<HTMLElement | null>, names: string) {
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    let live = true;

    function fit() {
      if (!live || !element) return;
      const teams = [...element.querySelectorAll<HTMLElement>(":scope > .game-team")];
      const score = element.querySelector<HTMLElement>(":scope > .game-score");
      if (teams.length !== 2 || !score) return;
      const style = getComputedStyle(element);
      // zero-ok: a CSS length the browser reports as "normal" or "" takes no room, as 0 does.
      const pixels = (length: string) => parseFloat(length) || 0;
      const room = element.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight);
      const gaps = 2 * pixels(style.columnGap);
      const needed = teams.reduce((sum, team) => sum + naturalWidth(team), 0) + score.getBoundingClientRect().width + gaps;
      element.toggleAttribute("data-crowded", needed > room + .5);
    }

    fit();
    void document.fonts?.ready.then(fit);
    if (typeof ResizeObserver === "undefined") return () => { live = false; };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [row, names]);
}

// Both teams, in the order the game recorded them, with the coach's team in its colour.
function Matchup({ teams, coachTeamId, labelOf }: { teams: Team[] } & Pick<GameCardProps, "coachTeamId" | "labelOf">) {
  const [first, second] = teams;
  const firstScore = first?.rounds_won ?? null;
  const secondScore = second?.rounds_won ?? null;
  const hasScore = firstScore !== null && secondScore !== null;
  const scoreLabel = `Rounds won in this game: ${firstScore ?? "unknown"} to ${secondScore ?? "unknown"}`;
  const cardTeamId = homeTeamIn(teams, coachTeamId)?.id ?? null;
  const row = useRef<HTMLSpanElement>(null);
  useCrowdedMatchup(row, teams.map((team) => labelText(labelOf?.(team) ?? nameLabel(team))).join("\n"));
  return (
    <span className="game-matchup" ref={row}>
      <TeamLabel team={first} coachTeamId={cardTeamId} labelOf={labelOf} />
      <span className="game-score" title={scoreLabel}>
        <span className="sr-only">{scoreLabel}</span>
        <span className="game-score-value" aria-hidden="true">
          <span data-leading={hasScore && firstScore > secondScore}>{firstScore ?? "?"}</span>
          <span className="game-score-divider">-</span>
          <span data-leading={hasScore && secondScore > firstScore}>{secondScore ?? "?"}</span>
        </span>
        <span className="game-score-label" aria-hidden="true">Rounds won</span>
      </span>
      <TeamLabel team={second} coachTeamId={cardTeamId} labelOf={labelOf} />
    </span>
  );
}

export function GameCard({ game, status, coachTeamId, outcome, labelOf, linked = true, team }: GameCardProps) {
  const date = game.started_at ? apiDate(game.started_at) : null;
  const recordedStage = game.stage?.trim() || null;
  const stage = stageLabel(recordedStage);
  // A Library card names the stage and every evaluation status, "Not started" included, as on LibA (Abudi,
  // 2026-12-15). A team's card on My team keeps its result and shows only a status the coach has set.
  const library = !team;
  const mapName = cardMapName(game.map);
  const picture = mapImageUrl(mapName, "card");
  const own = team && game.teams.find((recorded) => teamKey(recorded) === teamKey(team));
  // The service takes the other team to be the one with a different ID. With none, the game has no opponent.
  const opponent = own && game.teams.find((recorded) => teamKey(recorded) !== teamKey(own));
  const twin = own && game.teams.some((recorded) => recorded !== own && teamKey(recorded) === teamKey(own));

  const content = (
    <>
      <span className="game-art">
        <CardPicture key={picture} src={picture} />
        {outcome !== undefined && (
          <span className="game-outcome" data-result={outcome ?? "unknown"}>
            {outcome ? outcomeLabels[outcome] : "Result unavailable"}
          </span>
        )}
        {/* The map name and the evaluation status share a row when both fit; otherwise the status moves above it. */}
        <span className="game-art-foot">
          <span className="game-map-name">{mapName ?? "Unknown map"}</span>
          {(library || status !== "Not started") && (
            <span className="game-chip game-evaluation" data-status={status ?? undefined}>
              <span className="sr-only">Evaluation</span>
              {status ?? "Status unavailable"}
            </span>
          )}
        </span>
        <span className="game-meta">
          {/* An invented game says so on every card it appears on (AGENTS.md: samples are labelled as invented), beside
              its date, so the art keeps its middle clear. */}
          <span className="game-meta-row">
            {game.source === "invented" && <span className="game-chip game-invented">Invented game</span>}
            {date && Number.isFinite(date.getTime()) ? (
              <time className="game-chip" dateTime={game.started_at ?? undefined}>{formatDate.format(date)}</time>
            ) : <span className="game-chip">Date unavailable</span>}
          </span>
          {library && (
            <span className="game-stage" title={game.event || "Tournament unavailable"}>
              <span className="sr-only">{game.event || "Tournament unavailable"}</span>
              <EventMonogram name={game.event} />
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
      {own
        ? <Versus own={own} opponent={opponent} scored={!twin} labelOf={labelOf} />
        : <Matchup teams={game.teams} coachTeamId={coachTeamId} labelOf={labelOf} />}
    </>
  );

  return linked
    ? <Link className="game-card" to={`/library/games/${encodeURIComponent(game.id)}`}>{content}</Link>
    : <div className="game-card">{content}</div>;
}
