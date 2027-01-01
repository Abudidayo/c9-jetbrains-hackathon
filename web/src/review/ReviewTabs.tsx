import type { KeyboardEvent, Ref } from "react";
import { LittleHomieFace } from "./evaluation/LittleHomieFace";

const views = ["Replay", "Utility", "Heatmap", "Stats"] as const;
const sides = ["Evaluation", "Ask"] as const;
/** What the map shows. */
export type ReviewTab = typeof views[number];
/** What the right-hand panel can show over the view's own panel. */
export type ReviewSide = typeof sides[number];
type AnyTab = ReviewTab | ReviewSide;
const all: AnyTab[] = [...views, ...sides];
const names: Record<AnyTab, string> = {
  Replay: "Replay", Utility: "Utility", Heatmap: "Heatmap", Stats: "Stats", Evaluation: "Evaluation", Ask: "Ask little homie",
};
const isView = (tab: AnyTab): tab is ReviewTab => (views as readonly string[]).includes(tab);

interface ReviewTabsProps {
  view: ReviewTab;
  side: ReviewSide | null;
  selectView: (tab: ReviewTab) => void;
  /** `byArrow`: reached with the arrow keys, so the focus stays on the tabs. */
  selectSide: (side: ReviewSide, byArrow: boolean) => void;
  evaluationButton: Ref<HTMLButtonElement>;
  askButton: Ref<HTMLButtonElement>;
}

/**
 * One row of tabs: the four views of the map on the left, the evaluation and little homie on the right. A view sets
 * the map and its panel; Evaluation and Ask take the right-hand panel and leave the map as it was.
 */
export function ReviewTabs({ view, side, selectView, selectSide, evaluationButton, askButton }: ReviewTabsProps) {
  const selected: AnyTab = side ?? view;
  const select = (tab: AnyTab, byArrow = false) => (isView(tab) ? selectView(tab) : selectSide(tab, byArrow));

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % all.length; break;
      case "ArrowLeft": next = (index + all.length - 1) % all.length; break;
      case "Home": next = 0; break;
      case "End": next = all.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(all[next], true);
    document.getElementById(`tab-${all[next]}`)?.focus();
  }

  const tab = (name: AnyTab) => {
    const index = all.indexOf(name);
    return (
      <button key={name} ref={name === "Evaluation" ? evaluationButton : name === "Ask" ? askButton : undefined}
        id={`tab-${name}`} type="button" role="tab" className="review-tab" aria-selected={name === selected}
        aria-controls="review-panel" tabIndex={name === selected ? 0 : -1}
        onClick={() => select(name)} onKeyDown={event => navigate(event, index)}>
        {name === "Ask" && <span className="review-tab-homie"><LittleHomieFace /></span>}
        {names[name]}
      </button>
    );
  };

  return (
    <div className="review-tabs" data-scrolls-sideways>
      <div className="review-tab-list" role="tablist" aria-label="Game review">
        <div className="review-tab-group">{views.map(tab)}</div>
        <span className="review-tab-gap" aria-hidden="true" />
        <div className="review-tab-group">{sides.map(tab)}</div>
      </div>
    </div>
  );
}
