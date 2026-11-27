import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import boardSample from "@fixtures/board-doc.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import { useAppStore } from "@/store";
import { useBoardHistoryShortcuts } from "./useBoardHistoryShortcuts";

const [token] = (boardSample as unknown as BoardDoc).items;
const count = () => useAppStore.getState().board!.items.length;

function Harness({ dialog = false }: { dialog?: boolean }) {
  useBoardHistoryShortcuts();
  return (
    <>
      <input aria-label="field" />
      {dialog ? <div role="dialog" aria-modal="true" /> : null}
    </>
  );
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.getState().addBoardItems([token!]);
});

describe("useBoardHistoryShortcuts", () => {
  it("undoes with Ctrl or Cmd + Z and redoes with Shift or Ctrl + Y", () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(count()).toBe(0);
    fireEvent.keyDown(window, { key: "Z", metaKey: true, shiftKey: true });
    expect(count()).toBe(1);
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(count()).toBe(1);
  });

  it("leaves the board alone while typing in a field", () => {
    const { getByLabelText } = render(<Harness />);
    fireEvent.keyDown(getByLabelText("field"), { key: "z", ctrlKey: true });
    expect(count()).toBe(1);
  });

  it("leaves the board alone while a dialog is open", () => {
    render(<Harness dialog />);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(count()).toBe(1);
  });
});
