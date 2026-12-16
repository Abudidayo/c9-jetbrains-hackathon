import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import { GameCard } from "./GameCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom lays nothing out. A team takes 8px a character and 30px for its logo when nothing squeezes it, the score 41px
// and the row 290px, about a Library card at 1440px.
function layOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains("game-score") ? 41
      : this.classList.contains("game-team") && this.style.width === "max-content"
        ? 30 + 8 * (this.querySelector(".game-team-name")?.textContent?.length ?? 0) : 0;
    return new DOMRect(0, 0, width, 20);
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("game-matchup") ? 290 : 0;
  });
}

function card(first: string, second: string) {
  const game = {
    ...inventedGame,
    teams: [
      { id: "invented-a", name: first, rounds_won: 13, missing: {} },
      { id: "invented-b", name: second, rounds_won: 9, missing: {} },
    ],
  };
  const { container } = render(
    <MemoryRouter><GameCard game={game} status="Not started" coachTeamId={null} /></MemoryRouter>,
  );
  return container.querySelector(".game-matchup") as HTMLElement;
}

it("keeps both names whole on one line, as the board does, while they fit beside the score", () => {
  layOut();
  const row = card("Invented North", "South");
  expect(row).not.toHaveAttribute("data-crowded");
  expect([...row.querySelectorAll(".game-team-label")].map((label) => label.getAttribute("title")))
    .toEqual(["Invented North", "South"]);
});

it("shares the row between two names too long to fit side by side, each keeping its full name in its title", () => {
  layOut();
  const row = card("Invented Northern Lights", "Invented Southern Cross");
  expect(row).toHaveAttribute("data-crowded");
  expect([...row.querySelectorAll(".game-team-label")].map((label) => label.getAttribute("title")))
    .toEqual(["Invented Northern Lights", "Invented Southern Cross"]);
  expect(row).toHaveTextContent("Invented Northern Lights");
});

it("labels an invented game as invented, and only an invented one", () => {
  const { container, rerender } = render(
    <MemoryRouter><GameCard game={inventedGame} status="Not started" coachTeamId={null} /></MemoryRouter>,
  );
  expect(container).toHaveTextContent("Invented game");
  rerender(
    <MemoryRouter><GameCard game={{ ...inventedGame, source: "local" }} status="Not started" coachTeamId={null} /></MemoryRouter>,
  );
  expect(container).not.toHaveTextContent("Invented game");
});

it("labels an invented game on a team's card on My team too", () => {
  const { container } = render(
    <MemoryRouter>
      <GameCard game={inventedGame} status={null} coachTeamId={null} team={{ id: "invented-a", name: "North" }} />
    </MemoryRouter>,
  );
  expect(container).toHaveTextContent("Invented game");
});
