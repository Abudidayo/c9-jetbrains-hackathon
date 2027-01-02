import type { KeyboardEvent, ReactNode, Ref } from "react";
import { ViewBoundary } from "../../ViewBoundary";
import { DuelsView } from "./DuelsView";
import { EconomyView } from "./EconomyView";
import { statsViewNames, type StatsViewName, type StatsViewProps } from "./useStatsState";
import "./stats.css";

// One entry per view. The panel heads each view with its name, as the prototype's Stats boards do.
const statsViews: Record<StatsViewName, (props: StatsViewProps) => ReactNode> = {
  Duels: (props) => <DuelsView {...props} />,
  Economy: (props) => <EconomyView {...props} />,
};

export function StatsPanel({ ref, inert, ...props }: StatsViewProps & { ref?: Ref<HTMLElement>; inert?: boolean }) {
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
    <section ref={ref} className="stats-panel" aria-label="Stats" inert={inert}>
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
        {/* The switch above names the view on screen. */}
        <h3 className="sr-only">{view}</h3>
        <ViewBoundary key={view} onRetry={view === "Economy" ? props.state.retryEconomy : props.state.retryDuels}>
          {statsViews[view](props)}
        </ViewBoundary>
      </div>
    </section>
  );
}
