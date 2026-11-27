import type { Token } from "@/contract/board-doc";
import { getAbility, getAgentByName, type GamePoint } from "@/maps";
import { useAppStore } from "@/store";
import { getBoardFrame } from "./boardFrame";
import { SLOT_LETTERS } from "./sideStyle";
import { gameAngleForScreenDirection, storedRotation, tokenShape } from "./tokenGeometry";
import type { PlaceableItem } from "./paletteModel";

/** A new schema-valid token. `rotationDeg` is in game space. */
export function createToken(item: PlaceableItem, side: Token["side"], at: GamePoint, rotationDeg = 0): Token {
  const agent = getAgentByName(item.agent);
  const agentRef = { id: agent?.id ?? null, name: agent?.name ?? item.agent };
  if (item.token_type === "agent") {
    return {
      kind: "token",
      id: crypto.randomUUID(),
      token_type: "agent",
      agent: agentRef,
      ability: null,
      side,
      x: at.x,
      y: at.y,
      rotation_deg: 0,
      pin: null,
    };
  }
  const ability = agent ? getAbility(agent, item.slot) : undefined;
  return {
    kind: "token",
    id: crypto.randomUUID(),
    token_type: "ability",
    agent: agentRef,
    ability: { slot: item.slot, name: ability?.name ?? SLOT_LETTERS[item.slot] },
    side,
    x: at.x,
    y: at.y,
    rotation_deg: rotationDeg,
    pin: null,
  };
}

/**
 * Where a new wall or cone points by default: a wall lies across the screen, a cone points up the screen (away from
 * the viewer's own spawn), whatever side the map is drawn from. Stored in game space.
 */
function defaultRotation(item: PlaceableItem, side: Token["side"], at: GamePoint): number {
  if (item.token_type !== "ability") return 0;
  const probe = createToken(item, side, at);
  const shape = tokenShape(probe).shape;
  const frame = getBoardFrame();
  if (!frame || (shape !== "line" && shape !== "cone")) return 0;
  const screen = shape === "line" ? { x: 1, y: 0 } : { x: 0, y: -1 };
  return storedRotation(gameAngleForScreenDirection(frame, at, screen, frame.viewRotation));
}

/** Place one token as one undo step, select it, and return it. */
export function placeToken(item: PlaceableItem, side: Token["side"], at: GamePoint): Token {
  const token = createToken(item, side, at, defaultRotation(item, side, at));
  const state = useAppStore.getState();
  state.addBoardItems([token]);
  state.setSelectedItems([token.id]);
  return token;
}

/** The game point at the middle of the visible board, for placing without a pointer. */
export function viewCentreInGame(): GamePoint | null {
  const frame = getBoardFrame();
  if (!frame) return null;
  const { width, height } = useAppStore.getState().view.viewport;
  return frame.screenToGame({ x: width / 2, y: height / 2 });
}
