// Where a finger last went down. Some browsers leave a mouse there after a tap, and whatever a scroll brings under it
// counts as hovered, and as left again when it moves on.
let tapped: { x: number; y: number } | null = null;
// A finger rolls a little between going down and the tap.
const near = 12;

document.addEventListener("pointerdown", (event) => {
  tapped = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
}, { capture: true, passive: true });

/** Whether this is a mouse or a pen: neither a finger, nor the mouse a browser leaves where the last tap was. */
export function hovers({ pointerType, clientX, clientY }: { pointerType: string; clientX: number; clientY: number }) {
  return pointerType !== "touch"
    && !(tapped && Math.abs(clientX - tapped.x) < near && Math.abs(clientY - tapped.y) < near);
}
