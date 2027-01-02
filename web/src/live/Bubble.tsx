import { useState, type CSSProperties, type Ref } from "react";
import { colourOf, lettersOf } from "./bubbleParts";
import { useLiveRoom } from "./LiveContext";
import type { Person } from "./room";
import { spotWords } from "./spot";
import "./live.css";

/**
 * Someone's bubble: the first letter of their name in their colour, or two where others here start with the same one.
 * Pointing at it shows their name and where they are, right beside it. A click takes control; while you follow them it
 * shows an X, and a click ends it.
 */
export function Bubble({ person, followed, onToggle, size = "header", tip = "below", style, buttonRef, tabIndex }: {
  person: Person;
  followed: boolean;
  onToggle: () => void;
  size?: "header" | "timeline" | "round" | "block";
  tip?: "below" | "above" | "left";
  style?: CSSProperties;
  buttonRef?: Ref<HTMLButtonElement>;
  tabIndex?: number;
}) {
  const [pointed, setPointed] = useState(false);
  const room = useLiveRoom();
  const where = spotWords(person.spot);
  const letters = lettersOf(person.name, [...room?.people.values() ?? []].map(({ name }) => name));
  const label = followed ? `Stop taking control of ${person.name}` : `Take control: ${person.name}, ${where}`;
  return (
    <span className="live-bubble-place" data-size={size} style={style}>
      <button ref={buttonRef} type="button" className="live-bubble" aria-label={label} aria-pressed={followed}
        tabIndex={tabIndex} data-followed={followed || undefined}
        style={{ "--person": colourOf(person) } as CSSProperties}
        onPointerEnter={() => setPointed(true)} onPointerLeave={() => setPointed(false)}
        onFocus={() => setPointed(true)} onBlur={() => setPointed(false)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}>
        {followed && pointed
          ? <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          : <span aria-hidden="true" data-two={letters.length > 1 || undefined}>{letters}</span>}
      </button>
      {pointed && (
        <span className="live-tip" data-side={tip} aria-hidden="true">
          <b>{person.name}</b>
          <span>{followed ? "Stop taking control" : where}</span>
        </span>
      )}
    </span>
  );
}
