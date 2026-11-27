import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useAppStore } from "@/store";
import { LEGAL_NOTICE } from "@/shell/Footer/Footer";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  // The board area measures itself; jsdom has no layout, so report a fixed size.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      cb: (entries: { contentRect: { width: number; height: number } }[]) => void;
      constructor(cb: (entries: { contentRect: { width: number; height: number } }[]) => void) {
        this.cb = cb;
      }
      observe() {
        this.cb([{ contentRect: { width: 900, height: 500 } }]);
      }
      disconnect = vi.fn();
    },
  );
});

describe("App", () => {
  it("loads the synthetic sample and shows proof in the shell", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("match-map")).toHaveTextContent("Ascent"));
    expect(screen.getByTestId("match-teams")).toHaveTextContent("Team Alpha");
    expect(screen.getByTestId("match-teams")).toHaveTextContent("Team Beta");
    expect(screen.getByTestId("match-rounds")).toHaveTextContent("3 rounds");
    expect(screen.getByTestId("synthetic-badge")).toHaveTextContent("Synthetic sample");
    expect(screen.getByTestId("playback-round")).toHaveTextContent("Round 1 of 3");
    expect(useAppStore.getState().matchStatus).toBe("ready");
  });

  it("gives the board stage the measured size of the board area", async () => {
    render(<App />);
    expect(await screen.findByTestId("board-stage")).toBeInTheDocument();
    expect(useAppStore.getState().view.viewport).toEqual({ width: 900, height: 500 });
  });

  it("lays out every region", () => {
    render(<App />);
    expect(screen.getByRole("banner")).toHaveTextContent("Motif Scout");
    expect(screen.getByRole("navigation", { name: "Tools" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Board" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Timeline" })).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toHaveTextContent(LEGAL_NOTICE);
  });

  it("starts with a clear empty state before the match arrives", () => {
    render(<App />);
    expect(screen.getByTestId("match-map")).toHaveTextContent("Loading match");
  });
});
