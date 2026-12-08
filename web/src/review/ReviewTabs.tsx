import type { KeyboardEvent } from "react";

const tabs = ["Replay", "Utility", "Stats", "Heatmap", "Evaluations"] as const;
export type ReviewTab = typeof tabs[number];

export function ReviewTabs({ active, select }: { active: ReviewTab; select: (tab: ReviewTab) => void }) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(tabs[next]);
    event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
  }

  return (
    <div className="review-tabs" role="tablist" aria-label="Game review">
      {tabs.map((tab, index) => (
        <button key={tab} id={`tab-${tab}`} role="tab" aria-selected={tab === active}
          aria-controls="review-panel" tabIndex={tab === active ? 0 : -1}
          onClick={() => select(tab)} onKeyDown={(event) => navigate(event, index)}>
          {tab}
        </button>
      ))}
    </div>
  );
}
