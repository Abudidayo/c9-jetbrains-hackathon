import { useLayoutEffect, useRef } from "react";
import { Bubble } from "./Bubble";
import { useLiveRoom, useLiveTopic } from "./LiveContext";
import { bubblePlaces, inRound } from "./bubbleParts";

/**
 * On the round player, the bubble of each person in the same round on the Replay, at their moment. It runs on while
 * they play, drawn straight onto the page each frame, so the player is not drawn again. It sits on the line, clear of
 * the kills above it and beside your own handle, never under it, and only the bubble itself takes a click.
 */
export function TimelinePeople({ roundNumber, duration, width, mine, shown }: {
  roundNumber: number | undefined; duration: number; width: number; shown: boolean;
  /** Where your own handle is, in pixels. */
  mine: number;
}) {
  const room = useLiveRoom();
  useLiveTopic(room, "people");
  useLiveTopic(room, "follow");
  const row = useRef<HTMLDivElement>(null);
  const people = room && shown ? inRound(room, roundNumber) : [];
  const running = people.some((person) => person.spot?.playing);
  const key = people.map((person) => `${person.id}:${person.spotAt}`).join(" ");
  const following = room?.following ?? null;

  useLayoutEffect(() => {
    if (!room || !row.current) return;
    const element = row.current;
    let frame = 0;
    const place = () => {
      const places = bubblePlaces(inRound(room, roundNumber), performance.now(), duration, width, mine, following);
      for (const child of element.children) {
        const x = places.get((child as HTMLElement).dataset.person ?? "");
        if (x !== undefined) (child as HTMLElement).style.transform = `translateX(${x}px)`;
      }
      if (running) frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [room, roundNumber, duration, width, mine, following, running, key]);

  if (!room || !people.length) return null;
  return (
    <div ref={row} className="live-timeline" aria-label="People in this round" role="group">
      {people.map((person) => (
        <span key={person.id} className="live-timeline-person" data-person={person.id}>
          <Bubble person={person} size="timeline" tip="above" followed={room.following === person.id}
            onToggle={() => room.following === person.id ? room.stopControl() : room.takeControl(person.id)} />
        </span>
      ))}
    </div>
  );
}

/** In the list of rounds, the bubbles of the people on the Replay in that round. Clicking one takes control. */
export function RoundPeople({ roundNumber }: { roundNumber: number }) {
  const room = useLiveRoom();
  useLiveTopic(room, "people");
  useLiveTopic(room, "follow");
  if (!room) return null;
  const people = inRound(room, roundNumber);
  if (!people.length) return null;
  return (
    <span className="live-round-people">
      {people.slice(0, 2).map((person) => (
        <Bubble key={person.id} person={person} size="round" tip="above" followed={room.following === person.id}
          onToggle={() => room.following === person.id ? room.stopControl() : room.takeControl(person.id)} />
      ))}
      {people.length > 2 && <span className="live-round-more" aria-label={`${people.length - 2} more`}>+{people.length - 2}</span>}
    </span>
  );
}

/** Beside a block of the evaluation, the bubbles of the people writing in it. Clicking one takes control. */
export function BlockPeople({ block }: { block: string }) {
  const room = useLiveRoom();
  useLiveTopic(room, "typing");
  useLiveTopic(room, "follow");
  const people = room ? [...room.people.values()].filter((person) => person.typing === block) : [];
  if (!room || !people.length) return null;
  return (
    <span className="live-block-people">
      {people.slice(0, 2).map((person) => (
        <Bubble key={person.id} person={person} size="block" tip="left" followed={room.following === person.id}
          onToggle={() => room.following === person.id ? room.stopControl() : room.takeControl(person.id)} />
      ))}
      {people.length > 2 && <span className="live-round-more" aria-label={`${people.length - 2} more`}>+{people.length - 2}</span>}
    </span>
  );
}
