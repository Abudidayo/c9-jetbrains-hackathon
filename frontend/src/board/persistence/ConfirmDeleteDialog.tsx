import { useRef } from "react";
import { Modal } from "./Modal";
import buttons from "./dialogButtons.module.css";

interface Props {
  name: string;
  itemCount: number;
  onChoose: (confirmed: boolean) => void;
}

/** "Delete board" always names the board and says it cannot be undone. Focus starts on Cancel, the safe choice. */
export function ConfirmDeleteDialog({ name, itemCount, onChoose }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      title={`Delete "${name}"?`}
      role="alertdialog"
      width={440}
      initialFocus={cancelRef}
      onClose={() => onChoose(false)}
      description={`This removes the board${itemCount > 0 ? ` and its ${itemCount} ${itemCount === 1 ? "item" : "items"}` : ""} from this browser. It cannot be undone. Export it to a file first if you may want it back.`}
    >
      <div className={buttons.actions}>
        <button type="button" className={buttons.button} ref={cancelRef} onClick={() => onChoose(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={`${buttons.button} ${buttons.danger}`}
          onClick={() => onChoose(true)}
        >
          Delete board
        </button>
      </div>
    </Modal>
  );
}
