import type { Side } from "../types";
import { SIDE_NAMES, type FilterOptions } from "./grouping";
import { KIND_LABELS, type PanelKind } from "./kinds";
import { useFeedbackUi } from "./panelStore";
import styles from "./FeedbackPanel.module.css";

function Group<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T | null) => void;
}) {
  if (options.length < 2) return null;
  return (
    <div className={styles.filterRow} role="group" aria-label={`Filter by ${label.toLowerCase()}`}>
      <span className={styles.filterLabel} aria-hidden="true">
        {label}
      </span>
      <div className={styles.filterChips}>
        <button
          type="button"
          className={styles.filterChip}
          aria-pressed={value === null}
          onClick={() => onChange(null)}
        >
          All
        </button>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={styles.filterChip}
            aria-pressed={value === option.value}
            onClick={() => onChange(value === option.value ? null : option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Team, side and kind chips. A group only appears when it has a choice to make. Kept while the app runs. */
export function FilterBar({ options }: { options: FilterOptions }) {
  const filters = useFeedbackUi((s) => s.filters);
  const setFilter = useFeedbackUi((s) => s.setFilter);
  return (
    <div className={styles.filters}>
      <Group<string>
        label="Team"
        options={options.teams.map((t) => ({ value: t.id, label: t.name }))}
        value={filters.teamId}
        onChange={(v) => setFilter("teamId", v)}
      />
      <Group<Side>
        label="Side"
        options={options.sides.map((s) => ({ value: s, label: SIDE_NAMES[s] }))}
        value={filters.side}
        onChange={(v) => setFilter("side", v)}
      />
      <Group<PanelKind>
        label="Kind"
        options={options.kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        value={filters.kind}
        onChange={(v) => setFilter("kind", v)}
      />
    </div>
  );
}
