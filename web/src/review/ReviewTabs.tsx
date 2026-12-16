import type { KeyboardEvent, Ref } from "react";

const tabs = ["Replay", "Utility", "Stats", "Heatmap"] as const;
export type ReviewTab = typeof tabs[number];

interface ReviewTabsProps {
  active: ReviewTab;
  select: (tab: ReviewTab) => void;
  evaluationOpen: boolean;
  toggleEvaluation: () => void;
  evaluationButton: Ref<HTMLButtonElement>;
}

// Evaluations sits at the right end of the row in the same type, but it opens a page over the review instead of
// switching the view, so it is a button and not one of the tabs.
export function ReviewTabs({ active, select, evaluationOpen, toggleEvaluation, evaluationButton }: ReviewTabsProps) {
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
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  }

  return (
    <div className="review-tabs" data-scrolls-sideways>
      <div className="review-tab-list" role="tablist" aria-label="Game review">
        {tabs.map((tab, index) => (
          <button key={tab} id={`tab-${tab}`} role="tab" aria-selected={tab === active}
            aria-controls="review-panel" tabIndex={tab === active ? 0 : -1}
            onClick={() => select(tab)} onKeyDown={(event) => navigate(event, index)}>
            {tab}
          </button>
        ))}
      </div>
      <button ref={evaluationButton} type="button" className="review-evaluations" aria-haspopup="dialog"
        aria-expanded={evaluationOpen} onClick={toggleEvaluation}>
        Evaluations
      </button>
    </div>
  );
}
