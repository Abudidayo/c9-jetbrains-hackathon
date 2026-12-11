import { useId, useMemo, useState } from "react";
import type { components } from "../../api/schema";
import { agentPortraitUrl, getMapByName, mapImageUrl } from "../../map";
import { MAP_SIZE, mapProjection, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { PartCamera } from "../snapshot/PartCamera";
import { snapshotPart } from "../snapshot/snapshotParts";
import type { TeamColours } from "../useCoachTeam";
import { GamesPicker } from "./GamesPicker";
import { leftOutMayHold, noTeamNote, placeNotRecorded, unitWord, plural, type HeatKind } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import type { DrawnSpot } from "./HeatSpots";
import { kindNames, miniFacts, miniPictures, pictureKey, playerName, shownOf } from "./shown";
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
  const { data, roster } = state.answer;
  // Who plays can be chosen from the last answer, whatever its filters. Their numbers come only from the answer drawn.
  const players = shownOf(data ?? roster, state, game.teams).team?.players ?? [];
  const shown = shownOf(data, state, game.teams);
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
      <EachPlayer game={game} state={state} players={shown.team?.players ?? []} />
    </section>
  );
}

/** What a small map shows for one player, ready to draw: its numbers only when they can be shown. */
export interface HeatMiniProps {
  player: HeatPlayer;
  kind: HeatKind;
  spots: DrawnSpot[];
  thin: boolean;
  /** The numbers drawn are for other filters while the next answer is counted, so they are not named. */
  stale: boolean;
  /** Kills or deaths with no team, or rounds left out, could hold some: nothing placed is then not a zero. */
  unsure: boolean;
  art: HTMLImageElement | null;
  view: MapProjection | null;
  layerKey: string;
}

/** What the small map of a player says about it, for its label and its hover text. */
function miniWords({ player, kind, thin, stale, unsure }: Pick<HeatMiniProps, "player" | "kind" | "thin" | "stale" | "unsure">,
  noTeamText: string | null) {
  const facts = miniFacts(player[kind], unsure);
  const { layer } = facts;
  const rounds = plural(layer?.counted_over.round_count ?? 0, "round");
  const label = `${playerName(player)}, ${stale ? "updating"
    : facts.missing ? "not recorded"
      : facts.placeless ? `${unitWord(layer!.unplaced!, layer!.unit)} over ${rounds}, ${placeNotRecorded(layer!.unplaced!)}`
        : facts.unsure ? `no ${layer!.unit} placed over ${rounds}. ${noTeamText ?? "Rounds left out may hold some"}`
          : `${unitWord(facts.total!, layer!.unit)} over ${rounds}${thin ? ", too few to read much into" : ""}`}`;
  const title = facts.missing ? layer?.missing.total : stale ? undefined : `Over ${rounds}`;
  return { label, title };
}

/** A player's small map and name, as the Each player list draws it, and as a snapshot of it is drawn. */
export function HeatMini({ player, kind, spots, thin, stale, unsure, art, view, layerKey }: HeatMiniProps) {
  const { missing, placeless, total, unsure: noneSure } = miniFacts(player[kind], unsure);
  const viewBox = view && view.rotation % 180 ? "128 96 800 900" : "96 96 900 800";
  return (
    <>
      <span className="heat-mini-art">
        <svg viewBox={viewBox} aria-hidden="true">
          {art && view && <image href={art.src} width={MAP_SIZE} height={MAP_SIZE} opacity=".3"
            transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
          {view && art && <HeatSpots layerKey={layerKey} spots={spots} mask={{ href: art.src, rotation: view.rotation }} />}
        </svg>
        {missing && <span className="heat-mini-missing">Not recorded</span>}
        {placeless && !stale && <span className="heat-mini-missing">Place not recorded</span>}
        {noneSure && !stale && <span className="heat-mini-missing">None placed</span>}
        {thin && !missing && !stale && <span className="heat-mini-thin">Too few</span>}
      </span>
      <span className="heat-mini-name">
        <Portrait agent={player.agent} size="small" />
        <span>{playerName(player)}</span>
        {!missing && !placeless && !noneSure && !stale && <i>{total}</i>}
      </span>
    </>
  );
}

/**
 * A small map for each player, drawn on one scale so they can be compared. Click one to show that player. Only the
 * answer drawn on the main map gives numbers here, so the small maps never show an answer the main map does not.
 */
function EachPlayer({ game, state, players }: { game: Game; state: HeatmapState; players: HeatPlayer[] }) {
  const map = getMapByName(game.map);
  const view = useMemo(() => map && mapProjection(map, "attacker"), [map]);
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
        const mini = {
          player, kind: state.kind, spots, thin, stale, unsure: Boolean(noTeam || leftOutHolds),
          art: art.image ?? null, view: view ?? null, layerKey: pictureKey(data, { ...state, playerId: player.player_id }),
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
