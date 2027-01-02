import "./loading.css";

type Variant = "line" | "rows" | "cards" | "map" | "review" | "document" | "players";

const blocks: Record<Exclude<Variant, "review">, number> = {
  line: 1, rows: 3, cards: 5, map: 1, document: 6, players: 5,
};

/**
 * A game while it opens, laid out in the review's own boxes (review.css, which the review pages load): the match on a
 * phone, the tabs, the map with the round player under it and the panel beside or below it. Nothing moves when the
 * game comes in.
 */
function ReviewShape({ label }: { label: string }) {
  return (
    <div className="game-review loading-review" role="status">
      <span className="sr-only">{label}</span>
      <div className="loading-review-match review-match-bar" aria-hidden="true"><span /></div>
      <div className="review-tabs" aria-hidden="true">
        <div className="review-tab-list">
          <div className="review-tab-group"><span /><span /><span /><span /></div>
          <div className="review-tab-gap" />
          <div className="review-tab-group"><span /><span /></div>
        </div>
      </div>
      <div className="review-body" aria-hidden="true">
        <div className="review-grid">
          <div className="review-mapcol">
            <div className="review-map"><div className="review-map-stage"><span className="loading-review-board" /></div></div>
            <div className="loading-review-player"><span /><span /></div>
          </div>
          <div className="review-side-column">
            <div className="review-side loading-shapes loading-rows"><span /><span /><span /></div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LoadingPlaceholder({ label, variant = "rows", className = "" }: {
  label: string;
  variant?: Variant;
  className?: string;
}) {
  if (variant === "review") return <ReviewShape label={label} />;
  return (
    <div className={`loading-placeholder ${className}`} role="status">
      <span className="sr-only">{label}</span>
      <div className={`loading-shapes loading-${variant}`} aria-hidden="true">
        {Array.from({ length: blocks[variant] }, (_, index) => <span key={index} />)}
      </div>
    </div>
  );
}
