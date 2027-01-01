import { useContext, useId, useMemo, useState } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { components } from "../../api/schema";
import { agentPortraitUrl, getMapByName, mapImageUrl } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import type { Rotation } from "../../map/orientation";
import { MAP_SIZE, mapProjection, type MapProjection } from "../../map/projection";
import { TeamLogo } from "../../teams/TeamLogo";
import { paintedMap } from "../../map/mapTheme";
import { useMapImage } from "../../map/useMapImage";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import type { TeamColours } from "../useCoachTeam";
import { GamesPicker } from "./GamesPicker";
import { heatTone, leftOutMayHold, noTeamNote, plural, type HeatKind, type HeatTone } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import type { DrawnSpot } from "./HeatSpots";
import { kindNames, miniFacts, miniPictures, miniSummary, pictureKey, playerName, shownOf } from "./shown";
import type { HeatmapState, HeatPart, HeatSide } from "./useHeatmapState";
import "./heatmap.css";

type Game = components["schemas"]["Game"];
type HeatPlayer = components["schemas"]["HeatPlayer"];

interface Option<T> {
  value: T;
  name: string;
}

function FilterRow<T extends string>({ label, options, value, select }: {
  label: string;
  options: Option<T>[];
  value: T;
  select: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="heat-filter">
      <span id={id}>{label}</span>
      <span className="heat-seg" role="group" aria-labelledby={id}>
        {options.map((option) => (
          <button key={option.value} type="button" aria-pressed={option.value === value}
            onClick={() => select(option.value)}>{option.name}</button>
        ))}
      </span>
    </div>
  );
}

function Portrait({ agent, size }: { agent: string | null; size: "big" | "small" }) {
  const [broken, setBroken] = useState(false);
  const url = agentPortraitUrl(agent);
  return url && !broken
    ? <img className={`heat-portrait heat-portrait-${size}`} src={url} alt="" draggable={false} onError={() => setBroken(true)} />
    : <span className={`heat-portrait heat-portrait-${size}`} aria-hidden="true">{(agent ?? "?").slice(0, 2)}</span>;
}

interface HeatmapPanelProps {
  game: Game;
  colours: TeamColours;
  state: HeatmapState;
  /** The ask panel lies over this panel. */
  covered?: boolean;
}

/** The Heatmap's side panel: whose heat, which filters, and a small map for each player. */
export function HeatmapPanel({ game, colours, state, covered = false }: HeatmapPanelProps) {
  const { data, roster } = state.answer;
  // Who plays can be chosen from the last answer, whatever its filters. Their numbers come only from the answer drawn.
  const players = shownOf(data ?? roster, state, game.teams).team?.players ?? [];
  const shown = shownOf(data, state, game.teams);
  const [gamesAnchor, setGamesAnchor] = useState<DOMRect | null>(null);
  // Opening Ask over the panel closes the game picker, as a click outside it does. The games chosen stay chosen.
  if (covered && gamesAnchor) setGamesAnchor(null);
  const several = state.otherGames.length > 0;
  const unit = shown.layer?.unit ?? (state.kind === "positions" ? "moments" : state.kind);

  return (
    <section className="heat-panel" aria-label="Heatmap">
      <div className="heat-teams" role="group" aria-label="Team">
        {game.teams.map((team) => (
          <button key={team.id} type="button" className="heat-team" data-team={colours.get(team.id)}
            aria-pressed={team.id === state.teamId} onClick={() => state.setTeamId(team.id)}>
            <TeamLogo name={team.name} className="review-monogram" />
            {/* A long name is cut short with an ellipsis; the whole name is the button's tooltip. */}
            <span className="heat-team-name" title={team.name?.trim() || undefined}>{team.name?.trim() || "Team unknown"}</span>
          </button>
        ))}
      </div>
      <div className="heat-players" role="group" aria-label="Players">
        <button type="button" className="heat-player" aria-pressed={state.playerId === null}
          data-team={state.teamId && colours.get(state.teamId)} onClick={() => state.setPlayerId(null)}>
          <span className="heat-portrait heat-portrait-big heat-whole"><TeamLogo name={game.teams.find((team) => team.id === state.teamId)?.name} className="review-monogram" /></span>
          <span>Whole team</span>
        </button>
        {players.map((player) => (
          <button key={player.player_id} type="button" className="heat-player" aria-pressed={state.playerId === player.player_id}
            onClick={() => state.setPlayerId(player.player_id)}>
            <Portrait agent={player.agent} size="big" />
            <span>{playerName(player)}</span>
          </button>
        ))}
      </div>
      <FilterRow<HeatSide> label="Side" value={state.side} select={state.setSide}
        options={[{ value: "attacker", name: "Attack" }, { value: "defender", name: "Defense" }]} />
      <FilterRow<HeatPart> label="Part" value={state.part} select={state.setPart}
        options={[{ value: "whole", name: "Whole round" }, { value: "before_plant", name: "Before the plant" },
          { value: "after_plant", name: "After the plant" }]} />
      <FilterRow<HeatKind> label="Show" value={state.kind} select={state.setKind}
        options={(["positions", "kills", "deaths"] as const).map((value) => ({ value, name: kindNames[value] }))} />
      <div className="heat-filter">
        <span id="heat-rounds-label">Rounds</span>
        <span className="heat-seg" role="group" aria-labelledby="heat-rounds-label">
          <button type="button" aria-pressed={!state.picking} onClick={() => state.setPicking(false)}>All rounds</button>
          <button type="button" aria-pressed={state.picking} aria-disabled={several || undefined}
            title={several ? "Only for this game" : undefined}
            onClick={() => { if (!several) state.setPicking(true); }}>
            Pick rounds{several && <span className="sr-only"> (only for this game)</span>}
          </button>
        </span>
      </div>
      <div className="heat-filter">
        <span id="heat-games-label">Games</span>
        <span className="heat-seg" role="group" aria-labelledby="heat-games-label">
          <button type="button" aria-pressed={!several} onClick={() => state.setOtherGames([])}>This game</button>
          <button type="button" className="heat-games-button" aria-pressed={several} aria-haspopup="dialog"
            aria-expanded={Boolean(gamesAnchor)}
            onClick={(event) => setGamesAnchor(gamesAnchor ? null : event.currentTarget.getBoundingClientRect())}>
            <span>{several ? `${state.otherGames.length + 1} games` : "Select games"}</span>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </span>
      </div>
      {gamesAnchor && <GamesPicker game={game} teamId={state.teamId} anchor={gamesAnchor} chosen={state.otherGames}
        choose={state.setOtherGames} close={() => setGamesAnchor(null)} />}
      <div className="heat-each" {...(shown.team?.players.length
        ? snapshotPart({ part: "heat_players", name: teamNameOf(game, state.teamId) }, "Heatmap: each player")
        : {})}>
        <EachPlayerList game={game} state={state} players={shown.team?.players ?? []} unit={unit}
          tone={heatTone(state.teamId ? colours.get(state.teamId) : undefined)} />
      </div>
    </section>
  );
}

// The small maps leave out the edges of the map picture. They show the same part of it however the map is turned.
const smallMapFrame: Record<Rotation, string> = {
  0: "96 96 900 800", 90: "128 96 800 900", 180: "28 128 900 800", 270: "96 28 800 900",
};

/** What a small map shows for one player, ready to draw: its numbers only when they can be shown. */
export interface HeatMiniProps {
  player: HeatPlayer;
  kind: HeatKind;
  spots: DrawnSpot[];
  /** Too few to read much into (D-035). Said in the small map's label and hover text, never over its picture. */
  thin: boolean;
  /** The numbers drawn are for other filters while the next answer is counted, so they are not named. */
  stale: boolean;
  /** Kills or deaths with no team, or rounds left out, could hold some: nothing placed is then not a zero. */
  unsure: boolean;
  art: HTMLImageElement | null;
  view: MapProjection | null;
  layerKey: string;
  tone: HeatTone;
}

type MiniFacts = Pick<HeatMiniProps, "player" | "kind" | "thin" | "stale" | "unsure">;

/** What the small map of a player says about it, for its label and its hover text. */
function miniWords(mini: MiniFacts, noTeamText: string | null) {
  const { layer, missing } = miniFacts(mini.player[mini.kind], mini.unsure);
  // Said only of a layer that was counted, over the rounds it was counted over.
  const rounds = layer && plural(layer.counted_over.round_count, "round");
  const label = `${playerName(mini.player)}, ${miniSummary(mini, noTeamText)}`;
  // A thin small map carries no badge over its picture, as on the board. Its hover text and label say it instead.
  const title = missing ? layer?.missing.total : mini.stale ? undefined
    : `Over ${rounds}${mini.thin ? " - too few to read much into" : ""}`;
  return { label, title };
}

/** A player's small map and name, as the Each player list draws it, and as a snapshot of it is drawn. */
export function HeatMini({ player, kind, spots, stale, unsure, art, view, layerKey, tone }: HeatMiniProps) {
  const { missing, placeless, total, unsure: noneSure } = miniFacts(player[kind], unsure);
  const picture = art && paintedMap(art);
  return (
    <>
      <span className="heat-mini-art">
        {/* zero-ok: before the map's frame loads, the small map is framed unturned; nothing is drawn on it yet. */}
        <svg viewBox={smallMapFrame[view?.rotation ?? 0]} aria-hidden="true">
          {art && view && <image href={picture ?? art.src} width={MAP_SIZE} height={MAP_SIZE} opacity={picture ? 1 : .3}
            transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
          {view && art && <HeatSpots key={view.rotation} layerKey={layerKey} spots={spots} tone={tone}
            mask={{ href: art.src, rotation: view.rotation }} />}
        </svg>
        {missing && <span className="heat-mini-missing">Not recorded</span>}
        {placeless && !stale && <span className="heat-mini-missing">Place not recorded</span>}
        {noneSure && !stale && <span className="heat-mini-missing">None placed</span>}
      </span>
      <span className="heat-mini-name">
        <Portrait agent={player.agent} size="small" />
        <span>{playerName(player)}</span>
        {!missing && !placeless && !noneSure && !stale && <i>{total}</i>}
      </span>
    </>
  );
}

const teamNameOf = (game: Game, teamId: string | undefined) =>
  game.teams.find((team) => team.id === teamId)?.name?.trim() || "This team";

/** What the Each player list needs of the Heatmap tab. A snapshot of the list gives it read-only. */
export type EachPlayerState = Pick<HeatmapState, "answer" | "kind" | "teamId" | "playerId" | "setPlayerId">;

/** The Each player heading and a small map for each player. A snapshot of the list is drawn by the same code. */
export function EachPlayerList({ game, state, players, unit, tone }: {
  game: Game; state: EachPlayerState; players: HeatPlayer[]; unit: string; tone: HeatTone;
}) {
  return (
    <>
      <div className="heat-each-head"><h3>Each player</h3><em>{unit}</em></div>
      <EachPlayer game={game} state={state} players={players} tone={tone} />
    </>
  );
}

/**
 * A small map for each player, drawn on one scale so they can be compared. Click one to show that player. Only the
 * answer drawn on the main map gives numbers here, so the small maps never show an answer the main map does not.
 */
function EachPlayer({ game, state, players, tone }: { game: Game; state: EachPlayerState; players: HeatPlayer[]; tone: HeatTone }) {
  const map = getMapByName(game.map);
  const { viewFrom } = useContext(AppearanceContext);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  const art = useMapImage(mapImageUrl(game.map));
  const { data, stale, waitingForPicks } = state.answer;
  // The size of a square comes with the answer. With no answer there are no small maps to draw.
  const cellSize = data?.grid.cell_size ?? null;
  // Kills or deaths with no recorded team, or rounds left out of the count, could be any player's: a player with
  // nothing placed is then never shown as a zero.
  const noTeam = data && state.kind !== "positions" ? noTeamNote(data.unassigned_by_kind, state.kind, data.game_ids.length > 1) : null;
  const leftOutHolds = Boolean(data && leftOutMayHold(data.excluded_rounds, state.teamId ?? "", state.kind));

  const minis = useMemo(() => {
    if (!view || cellSize === null) return [];
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    return miniPictures(players, state.kind, cellSize, view.project, Math.hypot(edge.x - origin.x, edge.y - origin.y));
  }, [view, players, state.kind, cellSize]);

  if (waitingForPicks) return <p className="heat-each-none">Pick rounds in the round bar below.</p>;
  if (!data && state.answer.loading) return <LoadingPlaceholder label="Loading player heatmaps..." variant="cards" />;
  if (!players.length) {
    return <p className="heat-each-none">{data ? "No players recorded for this team." : " "}</p>;
  }
  return (
    <div className="heat-minis" data-stale={stale || undefined}>
      {minis.map(({ player, spots, thin }) => {
        const mini = {
          player, kind: state.kind, spots, thin, stale, unsure: Boolean(noTeam || leftOutHolds),
          art: art.image ?? null, view: view ?? null, layerKey: pictureKey(data, { ...state, playerId: player.player_id }), tone,
        };
        const { label, title } = miniWords(mini, noTeam?.text ?? null);
        const name = playerName(player);
        return (
          <span key={player.player_id} className="heat-mini-wrap"
            {...snapshotPart({ part: "heat_player", playerId: player.player_id, name }, `Heatmap: ${name}`)}>
            <button type="button" className="heat-mini" aria-pressed={state.playerId === player.player_id}
              aria-label={label} title={title}
              onClick={() => state.setPlayerId(state.playerId === player.player_id ? null : player.player_id)}>
              <HeatMini {...mini} />
            </button>
            <PartCamera target={{ part: "heat_player", playerId: player.player_id, name }} label={`Heatmap: ${name}`}
              className="heat-mini-camera" />
          </span>
        );
      })}
    </div>
  );
}
