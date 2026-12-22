import { facePicture } from "../littleHomie/art";
import { Picture } from "../littleHomie/Picture";

/** Little homie's face, standing still (32 x 26 pixels). */
export function LittleHomieFace() {
  return (
    <svg className="little-homie-face" viewBox="-16 -24 32 26" width="32" height="26" aria-hidden="true"
      shapeRendering="crispEdges">
      <Picture name={facePicture} />
    </svg>
  );
}
