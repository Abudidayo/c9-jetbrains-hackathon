import { useContext, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { HeaderPeopleSlot } from "../headerSlot";
import { Popover } from "../review/Popover";
import { Bubble } from "./Bubble";
import { colourOf, lettersOf } from "./bubbleParts";
import { useLiveTopic } from "./LiveContext";
import type { LiveRoom, Person } from "./room";
import { spotWords } from "./spot";

/** Four bubbles show, and one on a phone, where the top bar is short; the rest are behind "+2". */
const shownAtMost = 4;
const shownOnPhone = 1;
const phone = "(max-width: 42rem)";

function onWidth(changed: () => void) {
  const query = window.matchMedia?.(phone);
  query?.addEventListener?.("change", changed);
  return () => query?.removeEventListener?.("change", changed);
}
const useBubbleCount = () =>
  useSyncExternalStore(onWidth, () => window.matchMedia?.(phone)?.matches) ? shownOnPhone : shownAtMost;

const leaveMs = 160;

type Shown = Person & { leaving?: boolean };

/** Everyone else in the room, with the ones who just left kept a moment so they can go with a short animation. */
function usePeopleShown(room: LiveRoom): Shown[] {
  const [shown, setShown] = useState<Shown[]>(() => [...room.people.values()]);
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const update = () => setShown((before) => {
      const now = [...room.people.values()];
      const here = new Set(now.map((person) => person.id));
      const leaving = before.filter((person) => !here.has(person.id)).map((person) => ({ ...person, leaving: true }));
      if (leaving.some((person) => !before.find((item) => item.id === person.id)?.leaving)) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          setShown((list) => list.filter((person) => !person.leaving || room.people.has(person.id)));
        }, leaveMs);
        timers.add(timer);
      }
      // Each keeps its place in the row while others come and go.
      const order = new Map(before.map((person, index) => [person.id, index]));
      return [...now, ...leaving].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    });
    update();
    const stop = room.subscribe("people", update);
    return () => {
      stop();
      timers.forEach(clearTimeout);
    };
  }, [room]);
  return shown;
}

function LettersOf({ person, room }: { person: Person; room: LiveRoom }) {
  const letters = lettersOf(person.name, room.names());
  return <span data-two={letters.length > 1 || undefined}>{letters}</span>;
}

/** The rest of the people, after the first ones: a list to take control from. */
function MorePeople({ people, room }: { people: Shown[]; room: LiveRoom }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={button} type="button" className="live-more" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${people.length} more`} onClick={() => setOpen(!open)}>+{people.length}</button>
      {open && (
        <Popover anchor={button} close={(refocus) => { setOpen(false); if (refocus) button.current?.focus(); }}
          label="More people" side="down" className="live-more-pop">
          <ul className="live-more-list">
            {people.map((person) => {
              const followed = room.following === person.id;
              return (
                <li key={person.id}>
                  <button type="button" className="live-more-row" aria-pressed={followed}
                    onClick={() => {
                      if (followed) room.stopControl();
                      else room.takeControl(person.id);
                      setOpen(false);
                    }}>
                    <span className="live-bubble" aria-hidden="true" style={{ "--person": colourOf(person) } as CSSProperties}>
                      <LettersOf person={person} room={room} />
                    </span>
                    <b title={person.name}>{person.name}</b>
                    <span>{followed ? "Stop taking control" : spotWords(person.spot)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Popover>
      )}
    </>
  );
}

/** Whether most of the element is in the window. Where it can't be told, it is taken to be. */
function useInSight(element: HTMLElement | null) {
  const [inSight, setInSight] = useState(true);
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setInSight(entry.intersectionRatio >= .5), { threshold: .5 });
    observer.observe(element);
    return () => {
      observer.disconnect();
      setInSight(true);
    };
  }, [element]);
  return inSight;
}

/**
 * The bubbles of everyone else in the game at the right of the top bar, before Share. A thin frame in the colour of the
 * person whose page you follow goes round the page, and a short notice says when take control ended by itself. Where
 * the top bar scrolls away, as on a phone, their bubble stays in the frame's corner, so the way out is always there.
 * Someone arriving is said to a screen reader only.
 */
export function LivePeople({ room }: { room: LiveRoom }) {
  const slot = useContext(HeaderPeopleSlot);
  useLiveTopic(room, "follow");
  useLiveTopic(room, "people");
  const people = usePeopleShown(room);
  const followed = room.following ? room.people.get(room.following) : undefined;
  const { notice } = room;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => room.clearNotice(), 4_000);
    return () => clearTimeout(timer);
  }, [notice, room]);
  const { arrival } = room;
  useEffect(() => {
    if (!arrival) return;
    const timer = setTimeout(() => room.clearArrival(), 4_000);
    return () => clearTimeout(timer);
  }, [arrival, room]);
  const [group, setGroup] = useState<HTMLDivElement | null>(null);
  const barInSight = useInSight(followed ? group : null);
  const count = useBubbleCount();
  const first = people.slice(0, count);
  const rest = people.slice(count).filter((person) => !person.leaving);
  const bubbles = people.length > 0 && (
    <div ref={setGroup} className="live-people" role="group" aria-label="People here">
      {first.map((person) => (
        <span key={person.id} className="live-person" data-leaving={person.leaving || undefined}>
          <Bubble person={person} followed={room.following === person.id}
            onToggle={() => room.following === person.id ? room.stopControl() : room.takeControl(person.id)} />
        </span>
      ))}
      {rest.length > 0 && <MorePeople people={rest} room={room} />}
    </div>
  );
  return (
    <>
      {bubbles && (slot ? createPortal(bubbles, slot) : bubbles)}
      {followed && createPortal(
        <div className="live-frame" aria-hidden="true" style={{ "--person": colourOf(followed) } as CSSProperties} />,
        document.body,
      )}
      {followed && !barInSight && createPortal(
        <span className="live-way-out">
          <Bubble person={followed} followed onToggle={() => room.stopControl()} />
        </span>,
        document.body,
      )}
      <p className="live-notice" role="status" data-shown={notice ? true : undefined}>{notice}</p>
      <p className="live-arrival" role="status">{arrival}</p>
    </>
  );
}
