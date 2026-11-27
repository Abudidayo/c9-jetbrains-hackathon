import type { AbilitySlot } from "@/maps";

/**
 * How an ability covers the ground, so a token can show its area on the map.
 *
 *  - `circle`: a round area around the token (smokes, mollies, stuns). `sizeGameUnits` is the RADIUS.
 *  - `line`:   a wall or straight beam CENTRED on the token. `sizeGameUnits` is the full LENGTH. Direction: rotation_deg.
 *  - `cone`:   a wedge that starts at the token and points along rotation_deg. `sizeGameUnits` is its LENGTH,
 *              `angleDeg` (default {@link DEFAULT_CONE_ANGLE_DEG}) its opening.
 *  - `none`:   no area is drawn (the icon alone marks the spot).
 */
export type AbilityShapeKind = "circle" | "line" | "cone" | "none";

export interface AbilityShape {
  shape: AbilityShapeKind;
  /** In game units (1 unit = 1 cm, so 100 = 1 m). Radius for a circle, length for a line or cone. */
  sizeGameUnits: number;
  /** Cone opening in degrees. Only for `cone`. */
  angleDeg?: number;
}

export const DEFAULT_CONE_ANGLE_DEG = 60;

const NONE: AbilityShape = { shape: "none", sizeGameUnits: 0 };

const circle = (radius: number): AbilityShape => ({ shape: "circle", sizeGameUnits: radius });
const line = (length: number): AbilityShape => ({ shape: "line", sizeGameUnits: length });
const cone = (length: number, angleDeg?: number): AbilityShape => ({
  shape: "cone",
  sizeGameUnits: length,
  ...(angleDeg === undefined ? {} : { angleDeg }),
});

/**
 * Area of the abilities a scout most often needs to see, keyed by agent name and slot (slots are the ones
 * valorant-api.com uses: Grenade = C, Ability1 = Q, Ability2 = E, Ultimate = X).
 *
 * THE SIZES ARE APPROXIMATE. They are rounded from public community numbers (1 game unit = 1 cm), they ignore patches
 * and they ignore that a real smoke or wall is cut off by geometry. They are there so a coach can judge "does this
 * smoke cover the doorway", not to the centimetre. The palette says so too (`APPROXIMATE_SIZE_NOTE`). An ability
 * that is missing here, or that this table is not sure about, draws no area (`none`).
 *
 * Model limits: a token has one point and one rotation. Walls that bend or that are placed between two points (Viper
 * Toxic Screen, Harbor High Tide, Phoenix Blaze) are drawn straight, centred on the token, at a typical length.
 */
const TABLE: Readonly<Record<string, Readonly<Partial<Record<AbilitySlot, AbilityShape>>>>> = {
  Astra: { Ability2: circle(410) }, // Nebula
  Breach: { Ability1: cone(1200) }, // Flashpoint: a flash that points through a wall
  Brimstone: {
    Ability1: circle(450), // Incendiary
    Ability2: circle(410), // Sky Smoke
  },
  Clove: { Ability2: circle(410) }, // Ruse
  Harbor: { Ability1: line(2000) }, // High Tide (a curved wall in game)
  "KAY/O": { Grenade: circle(500) }, // FRAG/ment
  Killjoy: { Grenade: circle(450) }, // Nanoswarm
  Omen: { Ability2: circle(410) }, // Dark Cover
  Phoenix: {
    Grenade: line(1000), // Blaze (a curved wall in game)
    Ability1: circle(450), // Hot Hands
  },
  Sage: { Grenade: line(600) }, // Barrier Orb
  Viper: {
    Ability1: circle(450), // Poison Cloud
    Ability2: line(3000), // Toxic Screen (a long wall placed between emitters)
  },
};

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const byAgent = new Map(Object.entries(TABLE).map(([agent, slots]) => [key(agent), slots]));

/** The area of an ability, or `none` when unknown. Agent names compare without case or punctuation. */
export function getAbilityShape(agentName: string, slot: AbilitySlot | null | undefined): AbilityShape {
  if (!slot) return NONE;
  return byAgent.get(key(agentName))?.[slot] ?? NONE;
}

/** True when the shape has a direction the user can turn (walls and cones). */
export function isDirectional(shape: AbilityShape): boolean {
  return shape.shape === "line" || shape.shape === "cone";
}

/** Every entry of the table, for tests and documentation. */
export function listAbilityShapes(): { agent: string; slot: AbilitySlot; shape: AbilityShape }[] {
  return Object.entries(TABLE).flatMap(([agent, slots]) =>
    Object.entries(slots).map(([slot, shape]) => ({ agent, slot: slot as AbilitySlot, shape })),
  );
}

export const APPROXIMATE_SIZE_NOTE = "Area sizes are approximate and ignore walls and patches.";
