import "./loading.css";

type Variant = "line" | "rows" | "cards" | "map" | "review" | "document" | "players";

const blocks: Record<Variant, number> = {
  line: 1, rows: 3, cards: 5, map: 1, review: 3, document: 6, players: 5,
};

export function LoadingPlaceholder({ label, variant = "rows", className = "" }: {
  label: string;
  variant?: Variant;
  className?: string;
}) {
  return (
    <div className={`loading-placeholder ${className}`} role="status">
      <span className="sr-only">{label}</span>
      <div className={`loading-shapes loading-${variant}`} aria-hidden="true">
        {Array.from({ length: blocks[variant] }, (_, index) => <span key={index} />)}
      </div>
    </div>
  );
}
