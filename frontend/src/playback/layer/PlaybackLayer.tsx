import { useMemo } from "react";
import { Group } from "react-konva";
import { useAppStore } from "@/store";
import { getMatchIndex, getRoundIndex, sideOfTeam } from "../engine/roundIndex";
import { CastMarkers, KillLines, SpikeMarkers } from "./EventMarkers";
import { PlayerDot } from "./PlayerDots";
import { SIDE_COLORS } from "./sideColors";
import { PlayerTrail } from "./Trails";

/**
 * The playback layer: trails, kill lines, the player dots, then the spike and ability casts on top. All of it moves
 * with the clock (see `useClockFrame`); this component re-renders only when the match, the round or a toggle changes.
 */
export function PlaybackLayer() {
  const match = useAppStore((s) => s.match);
  const roundIndex = useAppStore((s) => s.roundIndex);
  const showCasts = useAppStore((s) => s.showCasts);
  const showKills = useAppStore((s) => s.showKills);
  const showSpike = useAppStore((s) => s.showSpike);
  const showLabels = useAppStore((s) => s.showPlayerLabels);
  const showTrails = useAppStore((s) => s.showTrails);
  const hiddenTeamIds = useAppStore((s) => s.hiddenTeamIds);

  const round = useMemo(() => (match ? getRoundIndex(match, roundIndex) : null), [match, roundIndex]);
  if (!match || !round) return null;
  const context = { match, round };
  const players = getMatchIndex(match).players;

  return (
    <Group listening={false}>
      {showTrails
        ? players.map((player) => (
            <PlayerTrail
              key={player.id}
              player={player}
              round={round}
              color={SIDE_COLORS[sideOfTeam(round.round, player.team_id)]}
              hidden={hiddenTeamIds.includes(player.team_id)}
            />
          ))
        : null}
      {showKills ? <KillLines context={context} /> : null}
      {players.map((player) => (
        <PlayerDot
          key={player.id}
          player={player}
          round={round}
          color={SIDE_COLORS[sideOfTeam(round.round, player.team_id)]}
          hidden={hiddenTeamIds.includes(player.team_id)}
          showLabel={showLabels}
        />
      ))}
      {showSpike ? <SpikeMarkers context={context} /> : null}
      {showCasts ? <CastMarkers context={context} /> : null}
    </Group>
  );
}
