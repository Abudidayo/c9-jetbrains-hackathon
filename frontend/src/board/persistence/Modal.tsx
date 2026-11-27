import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import styles from "./Modal.module.css";

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

interface Props {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** The control to focus first. Default: the first focusable control. Focus returns to whatever had it before. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** "alertdialog" for a confirmation that interrupts. */
  role?: "dialog" | "alertdialog";
  /** Dialog width in px (capped to the viewport). */
  width?: number;
  /** Text that describes the dialog, read after the title. */
  description?: string;
  /** A click on the backdrop closes. Off for dialogs with unsaved input. */
  closeOnBackdrop?: boolean;
}

/**
 * A modal dialog in the style of `MapChangeDialog`: focus moves in, Tab stays inside, Escape and a click on the
 * backdrop close it, and focus returns to the control that opened it. Drag and drop over the backdrop is swallowed so
 * a missed drop does not make the browser navigate away to the dropped file.
 */
export function Modal({
  title,
  children,
  onClose,
  initialFocus,
  role = "dialog",
  width = 480,
  description,
  closeOnBackdrop = true,
}: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    (initialFocus?.current ?? first)?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
    // Focus is placed once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On the document, not on the dialog: when the focused control goes away or is disabled, focus falls back to the page
  // and a handler on the dialog would never hear Escape or Tab again.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = dialogRef.current?.contains(active) ?? false;
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const swallow = (event: React.DragEvent) => event.preventDefault();

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) closeRef.current();
      }}
      onDragOver={swallow}
      onDrop={swallow}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        style={{ width: `min(${width}px, calc(100vw - 32px))` }}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {description ? (
          <p id={descriptionId} className={styles.description}>
            {description}
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );
}
