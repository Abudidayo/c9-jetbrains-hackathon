import { Circle, Line, Path } from "react-konva";
import type { Token } from "@/contract/board-doc";
import { HALO_COLOR, SELECTION_COLOR } from "./sideStyle";
import { ABILITY_RADIUS } from "./TokenBody";
import { HANDLE_DISTANCE_PX, handleOffset, type GamePlane } from "./tokenGeometry";

/**
 * The knob that turns a wall or cone, in screen pixels around the token (put it in a ScreenAnchor at the token). It
 * sits where the ability points, a fixed distance away, so it follows the direction when the view flips.
 */
export function RotateHandle({
  token,
  plane,
  viewRotation,
}: {
  token: Token;
  plane: GamePlane;
  viewRotation: number;
}) {
  const offset = handleOffset(plane, token, viewRotation);
  const length = HANDLE_DISTANCE_PX || 1;
  const start = {
    x: (offset.x / length) * (ABILITY_RADIUS + 8),
    y: (offset.y / length) * (ABILITY_RADIUS + 8),
  };
  return (
    <>
      <Line
        points={[start.x, start.y, offset.x, offset.y]}
        stroke={HALO_COLOR}
        strokeWidth={4}
        listening={false}
      />
      <Line
        points={[start.x, start.y, offset.x, offset.y]}
        stroke={SELECTION_COLOR}
        strokeWidth={1.5}
        listening={false}
      />
      <Circle x={offset.x} y={offset.y} radius={10} fill={HALO_COLOR} listening={false} />
      <Circle x={offset.x} y={offset.y} radius={8.5} fill="#ffffff" listening={false} />
      <Path
        x={offset.x - 5}
        y={offset.y - 5}
        data="M8.5 3.2A4.2 4.2 0 1 0 9.2 6M8.8 1v2.6H6.2"
        stroke="#1b2230"
        strokeWidth={1.4}
        lineCap="round"
        lineJoin="round"
        listening={false}
      />
    </>
  );
}
