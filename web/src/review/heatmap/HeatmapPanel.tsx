import { useId, useMemo, useState } from "react";
import type { components } from "../../api/schema";
import { agentPortraitUrl, getMapByName, mapImageUrl } from "../../map";
import { MAP_SIZE, mapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import type { TeamColours } from "../useCoachTeam";
import { GamesPicker } from "./GamesPicker";
import { unitWord, plural, type HeatKind } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import { drawnSpots, isThin, kindNames, pictureKey, playerName, shownOf } from "./shown";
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

function Monogram({ name }: { name: string | null | undefined }) {
  const initials = name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("");
  return <span className="review-monogram" aria-hidden="true">{initials || "?"}</span>;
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
}

/** The Heatmap's side panel: whose heat, which filters, and a small map for each player. */
export function HeatmapPanel({ game, colours, state }: HeatmapPanelProps) {
  const { data } = state.answer;
  const shown = shownOf(data, state, game.teams);
  const players = shown.team?.players ?? [];
  const [gamesAnchor, setGamesAnchor] = useState<DOMRect | null>(null);
  const several = state.otherGames.length > 0;
  const unit = shown.layer?.unit ?? (state.kind === "positions" ? "moments" : state.kind);

  return (
    <section className="heat-panel" aria-label="Heatmap">
      <div className="heat-teams" role="group" aria-label="Team">
        {game.teams.map((team) => (
          <button key={team.id} type="button" className="heat-team" data-team={colours.get(team.id)}
            aria-pressed={team.id === state.teamId} onClick={() => state.setTeamId(team.id)}>
            <Monogram name={team.name} />{team.name?.trim() || "Team unknown"}
          </button>
        ))}
      </div>
      <div className="heat-players" role="group" aria-label="Players">
        <button type="button" className="heat-player" aria-pressed={state.playerId === null}
          data-team={state.teamId && colours.get(state.teamId)} onClick={() => state.setPlayerId(null)}>
          <span className="heat-portrait heat-portrait-big heat-whole"><Monogram name={game.teams.find((team) => team.id === state.teamId)?.name} /></span>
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
      {state.picking && (
        <div className="heat-picks">
          <span><b>{state.picked.length}</b> {state.picked.length === 1 ? "round picked" : "rounds picked"}</span>
          <button type="button" onClick={() => state.setPicks(state.pickable)}>All</button>
          <button type="button" onClick={() => state.setPicks([])}>Clear</button>
        </div>
      )}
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
      <div className="heat-each-head"><h3>Each player</h3><em>{unit}</em></div>
      <EachPlayer game={game} state={state} players={players} />
    </section>
  );
}

/** A small map for each player, drawn on one scale so they can be compared. Click one to show that player. */
function EachPlayer({ game, state, players }: { game: Game; state: HeatmapState; players: HeatPlayer[] }) {
  const map = getMapByName(game.map);
  const view = useMemo(() => map && mapProjection(map, "attacker"), [map]);
  const art = useMapImage(mapImageUrl(game.map));
  const { data } = state.answer;
  const cellSize = data?.grid.cell_size ?? 400;

  const minis = useMemo(() => {
    if (!view) return [];
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    const cellSide = Math.hypot(edge.x - origin.x, edge.y - origin.y);
    const options = (layer: HeatPlayer["positions"], roundCount: number) =>
      ({ thin: isThin(layer, roundCount), radiusScale: 1.2 });
    // One scale for all: the faintest scale of the players, so the busiest player is not dimmed to match the others.
    const scales = players.map((player) => drawnSpots(player[state.kind], state.kind, cellSize, view.project, cellSide,
      options(player[state.kind], player.counted_over.round_count)).k).filter((k) => k > 0);
    const k = scales.length ? Math.min(...scales) : 0;
    return players.map((player) => ({
      player,
      spots: drawnSpots(player[state.kind], state.kind, cellSize, view.project, cellSide,
        { ...options(player[state.kind], player.counted_over.round_count), k }).spots,
    }));
  }, [view, players, state.kind, cellSize]);

  if (!players.length) {
    return <p className="heat-each-none">{state.answer.data ? "No players recorded for this team." : " "}</p>;
  }
  const viewBox = view && view.rotation % 180 ? "128 96 800 900" : "96 96 900 800";
  return (
    <div className="heat-minis">
      {minis.map(({ player, spots }) => {
        const layer = player[state.kind];
        const total = layer?.total;
        const rounds = plural(player.counted_over.round_count, "round");
        const count = total === null || total === undefined ? "Not recorded" : String(total);
        const label = `${playerName(player)}, ${total === null || total === undefined ? "not recorded" : `${unitWord(total, layer!.unit)} over ${rounds}`}`;
        return (
          <button key={player.player_id} type="button" className="heat-mini" aria-pressed={state.playerId === player.player_id}
            aria-label={label} title={total === null || total === undefined ? layer?.missing.total : `Over ${rounds}`}
            onClick={() => state.setPlayerId(state.playerId === player.player_id ? null : player.player_id)}>
            <svg viewBox={viewBox} aria-hidden="true">
              {art.image && view && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} opacity=".3"
                transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
              {view && <HeatSpots layerKey={pictureKey(data, { ...state, playerId: player.player_id })} spots={spots}
                mask={art.image ? { href: art.image.src, rotation: view.rotation } : undefined} />}
            </svg>
            <span className="heat-mini-name">
              <Portrait agent={player.agent} size="small" />
              <span>{playerName(player)}</span>
              <i data-missing={total === null || total === undefined || undefined}>{count}</i>
            </span>
          </button>
        );
      })}
    </div>
  );
}
