import { useId, useRef, useState, type KeyboardEvent } from "react";
import { FeedbackPanel } from "@/feedback/panel/FeedbackPanel";
import { NotesPanel } from "@/notes/NotesPanel";
import { useNotesCount } from "@/notes/useNotesCount";
import styles from "./RightPanel.module.css";

const TABS = [
  { id: "notes", label: "Notes", Panel: NotesPanel, useCount: useNotesCount },
  { id: "feedback", label: "Feedback", Panel: FeedbackPanel, useCount: null },
] as const;

type TabId = (typeof TABS)[number]["id"];

/**
 * How many things a tab holds, beside its label. Decorative: the panel itself states the count in words, and the tab
 * keeps its plain name for assistive technology.
 */
function TabCount({ useCount }: { useCount: () => number }) {
  const count = useCount();
  if (count === 0) return null;
  return (
    <span className={styles.count} aria-hidden="true" data-testid="tab-count">
      {count}
    </span>
  );
}

/** Tabbed side panel (WAI-ARIA tabs pattern: arrow keys, Home and End move between tabs). */
export function RightPanel() {
  const [active, setActive] = useState<TabId>("notes");
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = TABS.findIndex((t) => t.id === active);
    const next =
      event.key === "ArrowRight"
        ? index + 1
        : event.key === "ArrowLeft"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? TABS.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    const tab = TABS[(next + TABS.length) % TABS.length];
    if (!tab) return;
    setActive(tab.id);
    tabRefs.current[tab.id]?.focus();
  }

  return (
    <aside className={styles.panel} aria-label="Side panel">
      <div className={styles.tabs} role="tablist" aria-label="Side panel sections" onKeyDown={onKeyDown}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            ref={(node) => {
              tabRefs.current[tab.id] = node;
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${tab.id}`}
            aria-selected={tab.id === active}
            aria-controls={`${baseId}-panel-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1}
            className={styles.tab}
            onClick={() => setActive(tab.id)}
          >
            {tab.label}
            {tab.useCount ? <TabCount useCount={tab.useCount} /> : null}
          </button>
        ))}
      </div>
      {TABS.map(({ id, Panel }) => (
        <div
          key={id}
          role="tabpanel"
          id={`${baseId}-panel-${id}`}
          aria-labelledby={`${baseId}-tab-${id}`}
          className={styles.body}
          hidden={id !== active}
        >
          <Panel />
        </div>
      ))}
    </aside>
  );
}
