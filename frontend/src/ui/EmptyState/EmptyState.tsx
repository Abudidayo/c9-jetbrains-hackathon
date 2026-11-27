import type { ReactNode } from "react";
import styles from "./EmptyState.module.css";

interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  /** Small tag under the text, for example the ticket that fills this area. */
  tag?: string;
}

/** Centered "nothing here yet" message used by placeholders and genuinely empty views. */
export function EmptyState({ title, children, tag }: EmptyStateProps) {
  return (
    <div className={styles.root}>
      <h2 className={styles.title}>{title}</h2>
      {children ? <p className={styles.text}>{children}</p> : null}
      {tag ? <span className={styles.tag}>{tag}</span> : null}
    </div>
  );
}
