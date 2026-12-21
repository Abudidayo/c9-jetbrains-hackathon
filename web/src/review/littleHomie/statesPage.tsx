import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-600.css";
import { createRoot } from "react-dom/client";
import "../../theme.css";
import type { HomieSide, HomieState } from "./art";
import { LittleHomie } from "./LittleHomie";

/** Every state, and when it shows (docs/research/assistant-harness.md, section 10). */
const states: Record<HomieState, { when: string; sides?: HomieSide[] }> = {
  idle: { when: "Nothing is happening." },
  sleeping: { when: "Nothing has happened for a while." },
  hover: { when: "The pointer is over it and its two buttons show." },
  held: { when: "The coach drags it." },
  landing: { when: "The coach lets go. Plays once." },
  listening: { when: "The coach is highlighting something or typing a question.", sides: ["left"] },
  thinking: { when: "The tools are running, or a snapshot note is being written." },
  talking: { when: "Each fact appears as it is marked on the map." },
  drawing: { when: "It marks the map with the pen or arrow.", sides: ["left", "above", "above-left"] },
  writing: { when: "It writes text on the map." },
  walking: { when: "It moves across the screen to where it will mark.", sides: ["left"] },
  done: { when: "A checked answer with options is shown, or a snapshot note is ready. Plays once." },
  unsure: { when: "The answer has no options, or the data cannot answer it." },
};

createRoot(document.getElementById("root")!).render(
  <main style={{ padding: 24 }}>
    <h1>Little homie's states</h1>
    <ul style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 16, padding: 0 }}>
      {Object.entries(states).flatMap(([state, { when, sides = [] }]) => [undefined, ...sides].map((side) => (
        <li key={`${state} ${side}`} style={{ listStyle: "none" }}>
          <div style={{ padding: "44px 60px 24px" }}><LittleHomie state={state as HomieState} side={side} /></div>
          <b>{state}{side && `, ${side}`}</b>
          <p style={{ margin: 0 }}>{when}</p>
        </li>
      )))}
    </ul>
  </main>,
);
