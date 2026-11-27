import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import matchSample from "@fixtures/match-timeline.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { validateBoardDoc } from "@/contract/validate";
import { getMapByName } from "@/maps";
import { useAppStore } from "@/store";
import { MapPicker } from "./MapPicker";
import { SideSwitch } from "./SideSwitch";

const { synthetic: _synthetic, ...withItems } = boardSample as unknown as BoardDoc;
const bind = getMapByName("Bind")!;
const ascent = getMapByName("Ascent")!;

const picker = () => screen.getByRole("combobox", { name: "Map" });
const board = () => useAppStore.getState().board!;
const expectValid = () => expect(validateBoardDoc(board()).ok).toBe(true);

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("MapPicker", () => {
  it("lists every map and shows the board's map", () => {
    render(<MapPicker />);
    expect(picker()).toHaveValue(ascent.id);
    expect(within(picker()).getAllByRole("option")).toHaveLength(13);
  });

  it("switches an empty board at once, without asking", async () => {
    render(<MapPicker />);
    await userEvent.selectOptions(picker(), bind.id);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(board().map).toEqual({ id: bind.id, name: "Bind" });
    expectValid();
  });

  describe("with items on the board", () => {
    beforeEach(() => {
      useAppStore.getState().replaceBoard(withItems);
    });

    it("asks first, as an accessible modal dialog, with the safe button focused", async () => {
      render(<MapPicker />);
      await userEvent.selectOptions(picker(), bind.id);
      const dialog = screen.getByRole("dialog", { name: "Switch to Bind?" });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveAccessibleDescription(/5 items placed on Ascent/);
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
      expect(board().map.name).toBe("Ascent");
    });

    it("Keep items: changes the map and keeps the items", async () => {
      render(<MapPicker />);
      await userEvent.selectOptions(picker(), bind.id);
      await userEvent.click(screen.getByRole("button", { name: "Keep items" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(board().map.name).toBe("Bind");
      expect(board().items).toHaveLength(withItems.items.length);
      expectValid();
    });

    it("Clear items: changes the map and empties the board", async () => {
      render(<MapPicker />);
      await userEvent.selectOptions(picker(), bind.id);
      await userEvent.click(screen.getByRole("button", { name: "Clear items" }));
      expect(board().map.name).toBe("Bind");
      expect(board().items).toEqual([]);
      expectValid();
    });

    it("Cancel (button, Escape) leaves everything as it was and the picker on the current map", async () => {
      render(<MapPicker />);
      await userEvent.selectOptions(picker(), bind.id);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(board().map.name).toBe("Ascent");
      expect(board().items).toHaveLength(withItems.items.length);
      expect(picker()).toHaveValue(ascent.id);

      await userEvent.selectOptions(picker(), bind.id);
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(board().map.name).toBe("Ascent");
      expect(picker()).toHaveFocus();
    });

    it("keeps Tab inside the dialog", async () => {
      render(<MapPicker />);
      await userEvent.selectOptions(picker(), bind.id);
      await userEvent.tab();
      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Clear items" })).toHaveFocus();
      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(screen.getByRole("button", { name: "Clear items" })).toHaveFocus();
    });
  });

  describe("when a match is loaded", () => {
    const match = { ...(matchSample as unknown as MatchTimeline) };
    const bindMatch = {
      ...match,
      match: { ...match.match, map: { ...match.match.map, id: bind.id, name: "Bind" } },
    };

    it("defaults to the match's map while the board is empty", async () => {
      render(<MapPicker />);
      useAppStore.getState().setMatch(bindMatch);
      await waitFor(() => expect(picker()).toHaveValue(bind.id));
      expect(board().map.name).toBe("Bind");
      expectValid();
    });

    it("leaves a board that already has items alone", async () => {
      useAppStore.getState().replaceBoard(withItems);
      render(<MapPicker />);
      useAppStore.getState().setMatch(bindMatch);
      await Promise.resolve();
      expect(board().map.name).toBe("Ascent");
    });
  });

  it("recreates a board if it was cleared", async () => {
    render(<MapPicker />);
    useAppStore.getState().replaceBoard(null);
    await waitFor(() => expect(useAppStore.getState().board).not.toBeNull());
    expectValid();
  });
});

describe("SideSwitch", () => {
  it("flips the board's orientation", async () => {
    render(<SideSwitch />);
    const attack = screen.getByRole("radio", { name: "Attack" });
    const defense = screen.getByRole("radio", { name: "Defense" });
    expect(attack).toBeChecked();
    await userEvent.click(defense);
    expect(board().orientation).toBe("defense");
    expect(defense).toBeChecked();
    expectValid();
    await userEvent.click(attack);
    expect(board().orientation).toBe("attack");
  });

  it("is disabled for a map without spawn callouts", () => {
    useAppStore.getState().setBoardMap({ id: "unknown-map", name: "Nowhere" });
    render(<SideSwitch />);
    expect(screen.getByRole("radio", { name: "Defense" })).toBeDisabled();
  });
});
