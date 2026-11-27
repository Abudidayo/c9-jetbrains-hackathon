import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Token } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import { BoardStage } from "@/board/stage/BoardStage";
import { getStageForExport } from "@/board/stage/exportStage";
import { useAppStore } from "@/store";
import { getBoardFrame } from "./boardFrame";
import { resetIconCache } from "./iconImages";
import { TOKEN_DRAG_MIME } from "./tokenDrag";
import { createToken, placeToken } from "./placement";
import { usePaletteStore } from "./paletteStore";
import { handleScreenPosition } from "./rotateGesture";
import { TokenPalette } from "./TokenPalette";
import tokensLayer from "./tokens.layer";
import tokensTool from "./tokens.tool";

const selectTool = { id: "select", label: "Select", icon: null, allowsPan: true };

function Board() {
  return (
    <div>
      <BoardStage width={900} height={500} layers={[tokensLayer]} tools={[selectTool, tokensTool]} />
      <TokenPalette />
    </div>
  );
}

const state = () => useAppStore.getState();
const tokens = () => state().board!.items.filter((item): item is Token => item.kind === "token");
const container = () => getStageForExport()!.container();

function pointer(type: string, x: number, y: number, init: PointerEventInit = {}) {
  act(() => {
    container().dispatchEvent(
      new PointerEvent(type, {
        clientX: x,
        clientY: y,
        pointerId: 1,
        isPrimary: true,
        bubbles: true,
        ...init,
      }),
    );
  });
}
const click = (x: number, y: number) => {
  pointer("pointerdown", x, y);
  pointer("pointerup", x, y);
};

/** Every document the store holds must stay schema-valid. */
function expectValidBoard() {
  const result = validateBoardDoc(state().board);
  expect(result.ok ? [] : result.errors).toEqual([]);
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  usePaletteStore.setState(usePaletteStore.getInitialState(), true);
  resetIconCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("placing tokens", () => {
  it("creates schema-valid agent and ability tokens", () => {
    const at = { x: 1200, y: -3400 };
    const agent = createToken({ token_type: "agent", agent: "omen" }, "defense", at);
    expect(agent).toMatchObject({
      token_type: "agent",
      agent: { name: "Omen" },
      ability: null,
      side: "defense",
      ...at,
    });
    expect(agent.agent.id).toMatch(/^[0-9a-f-]{36}$/);
    const ability = createToken({ token_type: "ability", agent: "Omen", slot: "Ability2" }, "attack", at, 45);
    expect(ability.ability).toEqual({ slot: "Ability2", name: "Dark Cover" });
    expect(ability.rotation_deg).toBe(45);
    render(<Board />);
    state().addBoardItems([agent, ability]);
    expectValidBoard();
  });

  it("arms an item from the palette, places on each click until Escape, one undo step each", async () => {
    const user = userEvent.setup();
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    expect(screen.getByTestId("token-palette")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Omen" }));
    expect(usePaletteStore.getState().armed).toEqual({ token_type: "agent", agent: "Omen" });
    expect(screen.getByRole("button", { name: "Omen" })).toHaveAttribute("aria-pressed", "true");

    click(300, 200);
    click(420, 260);
    expect(tokens()).toHaveLength(2);
    expect(usePaletteStore.getState().armed).not.toBeNull(); // stays armed
    expectValidBoard();
    expect(state().selectedItemIds).toEqual([tokens()[1]!.id]);
    expect(screen.getByTestId("token-count")).toHaveTextContent("2 on the board");

    await user.keyboard("{Escape}");
    expect(usePaletteStore.getState().armed).toBeNull();
    click(500, 300);
    expect(tokens()).toHaveLength(2);

    // Each placement is one undo step.
    act(() => state().undoBoard());
    expect(tokens()).toHaveLength(1);
    act(() => state().undoBoard());
    expect(tokens()).toHaveLength(0);
    expectValidBoard();
  });

  it("places a token at the click position and uses the chosen side", async () => {
    const user = userEvent.setup();
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    await user.click(screen.getByRole("radio", { name: "Defense tokens" }));
    await user.click(screen.getByRole("button", { name: "Sage" }));
    click(330, 240);
    const [token] = tokens();
    expect(token!.side).toBe("defense");
    const expected = getBoardFrame()!.screenToGame({ x: 330, y: 240 });
    expect(token!.x).toBeCloseTo(expected.x, 6);
    expect(token!.y).toBeCloseTo(expected.y, 6);
  });

  it("ignores a drag (it pans) and a click when nothing is armed", () => {
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    click(300, 200);
    expect(tokens()).toHaveLength(0);
    act(() => usePaletteStore.getState().arm({ token_type: "agent", agent: "Jett" }));
    pointer("pointerdown", 300, 200);
    pointer("pointermove", 380, 240, { buttons: 1 });
    pointer("pointerup", 380, 240);
    expect(tokens()).toHaveLength(0);
  });

  it("shows an armed ability's name, and disarms when the palette closes", async () => {
    const user = userEvent.setup();
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    await user.click(screen.getByRole("button", { name: "Viper" }));
    const abilities = screen.getByRole("region", { name: "Viper abilities" });
    expect(within(abilities).getAllByRole("button")).toHaveLength(4);
    await user.click(within(abilities).getByRole("button", { name: /Ability 2: Toxic Screen/ }));
    expect(screen.getByText(/Placing/)).toHaveTextContent("Viper Toxic Screen");
    expect(screen.getByText(/approximate/i)).toBeInTheDocument();
    act(() => state().setActiveTool("select"));
    expect(usePaletteStore.getState().armed).toBeNull();
    expect(screen.queryByTestId("token-palette")).toBeNull();
  });

  it("filters the palette from the search box", async () => {
    const user = userEvent.setup();
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    await user.type(screen.getByTestId("token-search"), "dark cover");
    expect(screen.getByRole("button", { name: "Omen" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Jett" })).toBeNull();
    await user.clear(screen.getByTestId("token-search"));
    await user.type(screen.getByTestId("token-search"), "qqq");
    expect(screen.getByText(/No agent or ability matches/)).toBeInTheDocument();
  });

  it("places a dropped palette item at the drop point", () => {
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    const payload = JSON.stringify({ token_type: "ability", agent: "Sage", slot: "Grenade" });
    const drop = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, {
        clientX: 350,
        clientY: 210,
        dataTransfer: { types: [TOKEN_DRAG_MIME], getData: () => payload, dropEffect: "none" },
      });
      container().dispatchEvent(event);
      return event;
    };
    expect(drop("dragover").defaultPrevented).toBe(true);
    drop("drop");
    expect(tokens()).toHaveLength(1);
    expect(tokens()[0]).toMatchObject({
      token_type: "ability",
      ability: { slot: "Grenade", name: "Barrier Orb" },
    });
    const expected = getBoardFrame()!.screenToGame({ x: 350, y: 210 });
    expect(tokens()[0]!.x).toBeCloseTo(expected.x, 6);
    expectValidBoard();
  });

  it("ignores a drop that is not a palette item", () => {
    render(<Board />);
    act(() => state().setActiveTool("tokens"));
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(event, {
      clientX: 1,
      clientY: 1,
      dataTransfer: { types: ["text/plain"], getData: () => "x" },
    });
    container().dispatchEvent(event);
    expect(tokens()).toHaveLength(0);
  });
});

describe("rotating a wall", () => {
  function placeWall() {
    render(<Board />);
    const frame = getBoardFrame()!;
    const at = frame.screenToGame({ x: 450, y: 250 });
    const token = placeToken({ token_type: "ability", agent: "Sage", slot: "Grenade" }, "attack", at);
    return { token, at };
  }

  it("turns with the handle in one undo step, snapping with Shift", () => {
    const { token } = placeWall();
    const start = token.rotation_deg;
    const frame = getBoardFrame()!;
    const handle = handleScreenPosition(frame, tokens()[0]!);
    pointer("pointerdown", handle.x, handle.y);
    const centre = frame.gameToScreen({ x: token.x, y: token.y });
    pointer("pointermove", centre.x + 120, centre.y + 30, { buttons: 1 });
    const free = tokens()[0]!.rotation_deg;
    expect(free).not.toBe(start);
    pointer("pointermove", centre.x + 120, centre.y + 30, { buttons: 1, shiftKey: true });
    expect(tokens()[0]!.rotation_deg % 15).toBe(0);
    pointer("pointerup", centre.x + 120, centre.y + 30);
    expectValidBoard();

    // Exactly one history step: undo goes straight back to the placed wall at its first direction.
    act(() => state().undoBoard());
    expect(tokens()).toHaveLength(1);
    expect(tokens()[0]!.rotation_deg).toBe(start);
    act(() => state().redoBoard());
    expect(tokens()[0]!.rotation_deg % 15).toBe(0);
  });

  it("points at the pointer: dragging to a map point stores the angle to it, whatever the side", () => {
    const { token, at } = placeWall();
    const target = { x: at.x + 700, y: at.y + 700 }; // 45 degrees in game space
    for (const orientation of ["attack", "defense"] as const) {
      act(() => state().setBoardOrientation(orientation));
      const frame = getBoardFrame()!;
      const current = tokens().find((t) => t.id === token.id)!;
      const handle = handleScreenPosition(frame, current);
      pointer("pointerdown", handle.x, handle.y);
      const to = frame.gameToScreen(target);
      pointer("pointermove", to.x, to.y, { buttons: 1 });
      pointer("pointerup", to.x, to.y);
      expect(tokens().find((t) => t.id === token.id)!.rotation_deg).toBeCloseTo(45, 0);
    }
  });

  it("puts the old direction back on Escape", () => {
    const { token } = placeWall();
    const before = token.rotation_deg;
    const frame = getBoardFrame()!;
    const handle = handleScreenPosition(frame, tokens()[0]!);
    pointer("pointerdown", handle.x, handle.y);
    pointer("pointermove", handle.x + 90, handle.y + 90, { buttons: 1 });
    expect(tokens()[0]!.rotation_deg).not.toBe(before);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(tokens()[0]!.rotation_deg).toBe(before);
    expect(state().boardGestureBase).toBeNull();
    expect(state().boardPast).toHaveLength(1); // only the placement
  });

  it("offers no handle for an agent or a circle, nor for several selected tokens", () => {
    render(<Board />);
    const frame = getBoardFrame()!;
    const at = frame.screenToGame({ x: 450, y: 250 });
    placeToken({ token_type: "agent", agent: "Sage" }, "attack", at);
    const agent = tokens()[0]!;
    const handle = frame.gameToScreen({ x: agent.x, y: agent.y });
    pointer("pointerdown", handle.x, handle.y - 44);
    expect(state().boardGestureBase).toBeNull();
    pointer("pointerup", handle.x, handle.y - 44);

    placeToken({ token_type: "ability", agent: "Sage", slot: "Grenade" }, "attack", at);
    const wall = tokens()[1]!;
    act(() => state().setSelectedItems([agent.id, wall.id]));
    const h = handleScreenPosition(getBoardFrame()!, wall);
    pointer("pointerdown", h.x, h.y);
    expect(state().boardGestureBase).toBeNull();
    pointer("pointerup", h.x, h.y);
  });
});

describe("drawing tokens", () => {
  const texts = () =>
    getStageForExport()!
      .find("Text")
      .map((node) => (node as unknown as { text(): string }).text());
  const boardWith = (...items: Token[]) => {
    state().addBoardItems(items);
  };

  it("marks each token with its item id so a tool can pick it", () => {
    render(<Board />);
    const token = createToken({ token_type: "agent", agent: "Jett" }, "attack", { x: 0, y: 0 });
    act(() => boardWith(token));
    const marked = getStageForExport()!.find(
      (node: { getAttr: (k: string) => unknown }) => node.getAttr("boardItemId") === token.id,
    );
    expect(marked).toHaveLength(1);
  });

  it("still renders a token whose agent and ability are unknown, as lettered discs", () => {
    render(<Board />);
    const unknown: Token = {
      ...createToken({ token_type: "ability", agent: "Zed Nobody", slot: "Ultimate" }, "defense", {
        x: 0,
        y: 0,
      }),
      ability: { slot: "Ultimate", name: "Mystery" },
    };
    const agent: Token = {
      ...createToken({ token_type: "agent", agent: "Zed Nobody" }, "attack", { x: 500, y: 500 }),
    };
    act(() => boardWith(unknown, agent));
    expect(texts()).toEqual(expect.arrayContaining(["X", "ZN"]));
    expect(tokens()).toHaveLength(2);
  });

  it("loads icons with crossOrigin=anonymous", () => {
    const made: { src: string; crossOrigin: string | null }[] = [];
    class FakeImage {
      crossOrigin: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 64;
      naturalHeight = 64;
      set src(value: string) {
        made.push({ src: value, crossOrigin: this.crossOrigin });
      }
    }
    vi.stubGlobal("Image", FakeImage);
    render(<Board />);
    act(() => boardWith(createToken({ token_type: "agent", agent: "Omen" }, "attack", { x: 0, y: 0 })));
    const icons = made.filter((m) => m.src.includes("/agents/"));
    expect(icons.length).toBeGreaterThan(0);
    expect(icons.every((m) => m.crossOrigin === "anonymous")).toBe(true);
  });

  it("with map art switched off, requests nothing and draws lettered discs", async () => {
    vi.stubEnv("VITE_MAP_IMAGES", "off");
    const created: string[] = [];
    class FakeImage {
      constructor() {
        created.push("image");
      }
    }
    vi.stubGlobal("Image", FakeImage);
    const user = userEvent.setup();
    render(<Board />);
    act(() => {
      boardWith(
        createToken({ token_type: "agent", agent: "Omen" }, "attack", { x: 0, y: 0 }),
        createToken({ token_type: "ability", agent: "Omen", slot: "Ability2" }, "defense", {
          x: 900,
          y: 900,
        }),
      );
      state().setActiveTool("tokens");
    });
    await user.click(screen.getByRole("button", { name: "Omen" }));
    expect(created).toEqual([]);
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(texts()).toEqual(expect.arrayContaining(["OM", "E", "O"]));
  });
});
