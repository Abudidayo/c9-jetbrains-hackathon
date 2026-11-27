import { memo } from "react";
import { Circle, Group, Image as KonvaImage, Text } from "react-konva";
import type { Token } from "@/contract/board-doc";
import { abilityIconUrl, agentIconUrl, useIcon } from "./iconImages";
import { rasterizeIcon } from "./rasterIcon";
import {
  DISC_COLOR,
  HALO_COLOR,
  SELECTION_COLOR,
  SIDE_STYLES,
  SLOT_LETTERS,
  discColor,
  initials,
} from "./sideStyle";
import { useDeviceRatio } from "./useDeviceRatio";

const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Screen-pixel sizes. A token is the same size at every zoom (see ScreenAnchor). */
export const AGENT_RADIUS = 19;
export const ABILITY_RADIUS = 15;
const AGENT_RING = 3.5;
const ABILITY_RING = 3;
const BADGE_RADIUS = 8;
const BADGE_RING = 1.75;

/** A dash pattern that closes evenly around a ring (a plain `[7, 4]` leaves a stub where it meets itself). */
function ringDash(base: readonly number[], radius: number): number[] {
  if (base.length === 0) return [];
  const circumference = 2 * Math.PI * radius;
  const period = base.reduce((sum, n) => sum + n, 0);
  const count = Math.max(4, Math.round(circumference / period));
  const unit = circumference / count / period;
  return base.map((n) => n * unit);
}

interface DiscProps {
  /** Name behind the picture: the agent for an agent token, the agent too for an ability badge. */
  name: string;
  radius: number;
  ring: number;
  side: Token["side"];
  iconUrl: string | null;
  /** Shown when there is no picture (images off, unknown name, loading failed). */
  label: string;
  fontSize: number;
  background?: string;
}

/** A round token face: dark halo, ring in the side's colour and style, picture or lettered fallback. */
function Disc({ name, radius, ring, side, iconUrl, label, fontSize, background }: DiscProps) {
  const icon = useIcon(iconUrl);
  const ratio = useDeviceRatio();
  const style = SIDE_STYLES[side];
  const inner = radius - ring;
  const raster = icon.image ? rasterizeIcon(icon.image, inner * 2, ratio, { circle: true }) : null;
  const ringRadius = radius - ring / 2;
  return (
    <>
      <Circle radius={radius + 1.5} fill={HALO_COLOR} />
      <Circle radius={radius} fill={iconUrl === null ? (background ?? discColor(name)) : DISC_COLOR} />
      {raster ? (
        <KonvaImage
          image={raster}
          x={-inner}
          y={-inner}
          width={inner * 2}
          height={inner * 2}
          listening={false}
        />
      ) : iconUrl === null || icon.status === "failed" ? (
        <Text
          text={label}
          x={-radius}
          y={-radius}
          width={radius * 2}
          height={radius * 2}
          align="center"
          verticalAlign="middle"
          fontFamily={FONT}
          fontStyle="700"
          fontSize={fontSize}
          fill="#f4f6fa"
          listening={false}
        />
      ) : null}
      <Circle
        radius={ringRadius}
        stroke={style.color}
        strokeWidth={ring}
        dash={ringDash(style.dash, ringRadius)}
        listening={false}
      />
    </>
  );
}

export interface TokenBodyProps {
  token: Token;
  selected: boolean;
}

/**
 * What one token looks like, in screen pixels around (0, 0). Agent: a round portrait with a ring in the side's colour
 * (solid for attack, dashed for defense). Ability: a smaller round icon with the same ring and a small badge of the
 * owning agent. Unknown names and `VITE_MAP_IMAGES=off` give lettered discs (no Riot art is loaded).
 */
export const TokenBody = memo(function TokenBody({ token, selected }: TokenBodyProps) {
  const agentName = token.agent.name;
  if (token.token_type === "agent") {
    return (
      <Group>
        {selected ? <Selection radius={AGENT_RADIUS} /> : null}
        <Disc
          name={agentName}
          radius={AGENT_RADIUS}
          ring={AGENT_RING}
          side={token.side}
          iconUrl={agentIconUrl(agentName)}
          label={initials(agentName)}
          fontSize={14}
        />
      </Group>
    );
  }
  const slot = token.ability?.slot ?? null;
  const label = slot ? SLOT_LETTERS[slot] : initials(token.ability?.name ?? "?");
  const badgeAt = ABILITY_RADIUS * 0.74;
  return (
    <Group>
      {selected ? <Selection radius={ABILITY_RADIUS} /> : null}
      <Disc
        name={`${agentName}:${slot ?? ""}`}
        radius={ABILITY_RADIUS}
        ring={ABILITY_RING}
        side={token.side}
        iconUrl={abilityIconUrl(agentName, slot)}
        label={label}
        fontSize={13}
      />
      <Group x={badgeAt} y={badgeAt}>
        <Disc
          name={agentName}
          radius={BADGE_RADIUS}
          ring={BADGE_RING}
          side={token.side}
          iconUrl={agentIconUrl(agentName)}
          label={initials(agentName).slice(0, 1)}
          fontSize={9}
        />
      </Group>
    </Group>
  );
});

function Selection({ radius }: { radius: number }) {
  return (
    <>
      <Circle radius={radius + 7} stroke={HALO_COLOR} strokeWidth={5} listening={false} />
      <Circle radius={radius + 6} stroke={SELECTION_COLOR} strokeWidth={2} listening={false} />
    </>
  );
}
