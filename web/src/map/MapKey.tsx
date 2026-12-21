import type { ReactNode } from "react";

/**
 * One line of the Appearance menu's Map key: a small drawing of the mark and a few words. What needs more words (how
 * it is estimated, what it does not say) goes in the hover title, so the key itself stays short.
 */
export interface MapKeyEntry {
  id: string;
  /** The mark, drawn on a 24 by 24 square. */
  sample: ReactNode;
  label: string;
  title?: string;
}

/** The key's entries as list items, each with its drawing. */
export function MapKeyItems({ entries }: { entries: readonly MapKeyEntry[] }) {
  return entries.map(({ id, sample, label, title }) => (
    <li key={id} title={title}>
      <svg className="map-key-sample" viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeLinecap="round"
        strokeLinejoin="round">{sample}</svg>
      <span>{label}</span>
    </li>
  ));
}
