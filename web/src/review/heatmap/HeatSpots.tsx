import { useId, useState } from "react";
import type { Rotation } from "../../map/orientation";
import { MAP_SIZE } from "../../map/projection";
import { heatTables, type HeatTone } from "./heatDrawing";

/** One spot as drawn: where, how far it reaches and how opaque its centre is. */
export interface DrawnSpot {
  x: number;
  y: number;
  r: number;
  o: number;
}

interface HeatSpotsProps {
  /**
   * Names what is drawn. A new name cross-fades from the old picture to the new one. The old spots don't turn with the
   * map, so give the component the map's rotation as its React key.
   */
  layerKey: string;
  spots: DrawnSpot[];
  /**
   * The map picture, turned as the map is. The heat is kept to the map's floor, as the picture shows it. Without a
   * picture nothing says where the floor is, so heat is never drawn without one (DECISIONS D-035).
   */
  mask: { href: string; rotation: Rotation };
  /** Whose heat it is, which gives its colours. */
  tone: HeatTone;
}

type Slot = { key: string; spots: DrawnSpot[] } | null;

/**
 * Two slots that take turns, so a filter change fades the old picture out while the new one fades in. The slots stay
 * mounted, so the change of opacity is a transition. Reduced motion turns the fade off in the stylesheet.
 */
function useCrossFade(key: string, spots: DrawnSpot[]) {
  const [state, setState] = useState<{ active: 0 | 1; slots: [Slot, Slot] }>({ active: 0, slots: [{ key, spots }, null] });
  if (state.slots[state.active]?.key !== key) {
    const active = state.active === 0 ? 1 : 0;
    const slots: [Slot, Slot] = [...state.slots];
    slots[active] = { key, spots };
    setState({ active, slots });
    return { active, slots };
  }
  return state;
}

/**
 * Smooth heat, drawn the way the prototype draws it: each counted square is a soft white spot, the spots add up as
 * they overlap, and a filter turns how much has added up into the tone's colours, from a deep shade to near white.
 */
export function HeatSpots({ layerKey, spots, mask, tone }: HeatSpotsProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const table = heatTables(tone);
  const { active, slots } = useCrossFade(layerKey, spots);
  const box = { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE };
  return (
    <g className="heat-spots" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}-spot`}>
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset=".4" stopColor="#fff" stopOpacity=".55" />
          <stop offset=".75" stopColor="#fff" stopOpacity=".15" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <filter id={`${id}-ramp`} filterUnits="userSpaceOnUse" {...box} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values="0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 1 0" />
          <feComponentTransfer>
            <feFuncR type="table" tableValues={table.r} />
            <feFuncG type="table" tableValues={table.g} />
            <feFuncB type="table" tableValues={table.b} />
            <feFuncA type="table" tableValues={table.a} />
          </feComponentTransfer>
        </filter>
        <mask id={`${id}-floor`} maskUnits="userSpaceOnUse" {...box} style={{ maskType: "alpha" }}>
          <image href={mask.href} width={MAP_SIZE} height={MAP_SIZE}
            transform={`rotate(${mask.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />
        </mask>
      </defs>
      <g mask={`url(#${id}-floor)`}>
        {slots.map((slot, index) => (
          <g key={index} className="heat-slot" data-on={index === active} filter={`url(#${id}-ramp)`}>
            {slot?.spots.map((spot) => (
              <circle key={`${spot.x},${spot.y}`} cx={spot.x} cy={spot.y} r={spot.r}
                fill={`url(#${id}-spot)`} fillOpacity={spot.o} />
            ))}
          </g>
        ))}
      </g>
    </g>
  );
}
