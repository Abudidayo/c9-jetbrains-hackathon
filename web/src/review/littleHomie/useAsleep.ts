import { useEffect, useState, type RefObject } from "react";

/** How long nothing happens before little homie falls asleep, and how near the pointer wakes it, as on the board. */
const sleepAfter = 25_000;
const wakeWithin = 170;

/** Asleep once the coach has done nothing for a while. Only while `resting`: little homie has nothing to do. */
export function useAsleep(homie: RefObject<HTMLElement | null>, resting: boolean) {
  const [asleep, setAsleep] = useState(false);
  useEffect(() => {
    if (!resting) return;
    let sleeping = false;
    let timer: number | undefined;
    const fall = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        sleeping = true;
        setAsleep(true);
      }, sleepAfter);
    };
    const stir = () => {
      sleeping = false;
      setAsleep(false);
      fall();
    };
    const move = (event: PointerEvent) => {
      const box = sleeping && homie.current?.getBoundingClientRect();
      if (box && Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2) > wakeWithin) return;
      stir();
    };
    fall();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", stir, true);
    window.addEventListener("keydown", stir, true);
    return () => {
      window.clearTimeout(timer);
      setAsleep(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", stir, true);
      window.removeEventListener("keydown", stir, true);
    };
  }, [homie, resting]);
  return asleep;
}
