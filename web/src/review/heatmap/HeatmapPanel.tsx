import { useContext, useId, useMemo, useState } from "react";
import type { components } from "../../api/schema";
import { agentPortraitUrl, getMapByName, mapImageUrl } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import type { Rotation } from "../../map/orientation";
import { MAP_SIZE, mapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import type { TeamColours } from "../useCoachTeam";
import { GamesPicker } from "./GamesPicker";
import { leftOutMayHold, noTeamNote, placeNotRecorded, unitWord, plural, type HeatKind } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import { kindNames, miniPictures, pictureKey, playerName, shownOf } from "./shown";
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
      <EachPlayer game={game} state={state} players={shown.team?.players ?? []} />
    </section>
  );
}

// The small maps leave out the edges of the map picture. They show the same part of it however the map is turned.
const smallMapFrame: Record<Rotation, string> = {
  0: "96 96 900 800", 90: "128 96 800 900", 180: "28 128 900 800", 270: "96 28 800 900",
};

/**
 * A small map for each player, drawn on one scale so they can be compared. Click one to show that player. Only the
 * answer drawn on the main map gives numbers here, so the small maps never show an answer the main map does not.
 */
function EachPlayer({ game, state, players }: { game: Game; state: HeatmapState; players: HeatPlayer[] }) {
  const map = getMapByName(game.map);
  const { viewFrom } = useContext(AppearanceContext);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  const art = useMapImage(mapImageUrl(game.map));
  const { data, stale, waitingForPicks } = state.answer;
  const cellSize = data?.grid.cell_size ?? 400;
  // Kills or deaths with no recorded team, or rounds left out of the count, could be any player's: a player with
  // nothing placed is then never shown as a zero.
  const noTeam = data && state.kind !== "positions" ? noTeamNote(data.unassigned_by_kind, state.kind, data.game_ids.length > 1) : null;
  const leftOutHolds = Boolean(data && leftOutMayHold(data.excluded_rounds, state.teamId ?? "", state.kind));

  const minis = useMemo(() => {
    if (!view) return [];
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    return miniPictures(players, state.kind, cellSize, view.project, Math.hypot(edge.x - origin.x, edge.y - origin.y));
  }, [view, players, state.kind, cellSize]);

  if (waitingForPicks) return <p className="heat-each-none">Pick rounds in the round bar below.</p>;
  if (!players.length) {
    return <p className="heat-each-none">{data ? "No players recorded for this team." : " "}</p>;
  }
  return (
    <div className="heat-minis" data-stale={stale || undefined}>
      {minis.map(({ player, spots, thin }) => {
        const layer = player[state.kind];
        const total = layer?.total;
        const missing = total === null || total === undefined;
        // Counted, but none of it could be placed on the map: said so, never drawn as an empty map with a 0.
        const placeless = total === 0 && (layer?.unplaced ?? 0) > 0;
        // Nothing placed, but some could be in kills or deaths with no team or in rounds left out: not a zero.
        const unsure = total === 0 && !placeless && Boolean(noTeam || leftOutHolds);
        const rounds = plural(layer?.counted_over.round_count ?? 0, "round");
        // While a new answer is counted the numbers drawn are for other filters, so they are not named.
        const label = `${playerName(player)}, ${stale ? "updating"
          : missing ? "not recorded"
            : placeless ? `${unitWord(layer!.unplaced!, layer!.unit)} over ${rounds}, ${placeNotRecorded(layer!.unplaced!)}`
              : unsure ? `no ${layer!.unit} placed over ${rounds}. ${noTeam ? noTeam.text : "Rounds left out may hold some"}`
                : `${unitWord(total, layer!.unit)} over ${rounds}${thin ? ", too few to read much into" : ""}`}`;
        return (
          <button key={player.player_id} type="button" className="heat-mini" aria-pressed={state.playerId === player.player_id}
            aria-label={label} title={missing ? layer?.missing.total : stale ? undefined : `Over ${rounds}`}
            onClick={() => state.setPlayerId(state.playerId === player.player_id ? null : player.player_id)}>
            <span className="heat-mini-art">
              <svg viewBox={smallMapFrame[view?.rotation ?? 0]} aria-hidden="true">
                {art.image && view && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} opacity=".3"
                  transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
                {view && art.image && <HeatSpots key={view.rotation} layerKey={pictureKey(data, { ...state, playerId: player.player_id })}
                  spots={spots} mask={{ href: art.image.src, rotation: view.rotation }} />}
              </svg>
              {missing && <span className="heat-mini-missing">Not recorded</span>}
              {placeless && !stale && <span className="heat-mini-missing">Place not recorded</span>}
              {unsure && !stale && <span className="heat-mini-missing">None placed</span>}
              {thin && !missing && !stale && <span className="heat-mini-thin">Too few</span>}
            </span>
            <span className="heat-mini-name">
              <Portrait agent={player.agent} size="small" />
              <span>{playerName(player)}</span>
              {!missing && !placeless && !unsure && !stale && <i>{total}</i>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
