import type { KeyboardEvent, ReactNode } from "react";
import { DuelsView } from "./DuelsView";
import { statsViewNames, type StatsViewName, type StatsViewProps } from "./useStatsState";
import "./stats.css";

// One entry per view. The Economy view replaces its placeholder by changing only its entry here.
const statsViews: Record<StatsViewName, (props: StatsViewProps) => ReactNode> = {
  Duels: (props) => <DuelsView {...props} />,
  Economy: () => <p className="stats-placeholder">Economy is coming soon.</p>,
};

export function StatsPanel(props: StatsViewProps) {
  const { view, setView } = props.state;

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = statsViewNames.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = index === last ? 0 : index + 1; break;
      case "ArrowLeft": next = index === 0 ? last : index - 1; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    setView(statsViewNames[next]);
    event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
  }

  return (
    <section className="stats-panel" aria-label="Stats">
      <div className="stats-switch" role="tablist" aria-label="Stats views">
        {statsViewNames.map((name, index) => (
          <button key={name} type="button" id={`stats-tab-${name}`} role="tab" aria-selected={name === view}
            aria-controls="stats-view" tabIndex={name === view ? 0 : -1}
            onClick={() => setView(name)} onKeyDown={(event) => navigate(event, index)}>
            {name}
          </button>
        ))}
      </div>
      <div id="stats-view" role="tabpanel" aria-labelledby={`stats-tab-${view}`}>
        {statsViews[view](props)}
      </div>
    </section>
  );
}
