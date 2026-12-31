import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { inventedGame } from "../api/fixtures";
import { GameCard } from "./GameCard";

afterEach(cleanup);

function card(first: string, second: string, coachTeam?: { id: string }) {
  const game = {
    ...inventedGame,
    teams: [
      { id: "invented-a", name: first, rounds_won: 9, missing: {} },
      { id: "invented-b", name: second, rounds_won: 13, missing: {} },
    ],
  };
  const { container } = render(
    <MemoryRouter><GameCard game={game} status="Not started" coachTeam={coachTeam} /></MemoryRouter>,
  );
  return container;
}

const rows = (container: HTMLElement) => [...container.querySelectorAll(".game-row")];

it("lists both teams as a scoreboard, the winner's row marked, each name whole in its title", () => {
  const container = card("Invented Northern Lights", "Invented Southern Cross");
  expect(rows(container).map((row) => row.querySelector(".game-team-label")?.getAttribute("title")))
    .toEqual(["Invented Northern Lights", "Invented Southern Cross"]);
  expect(rows(container).map((row) => row.getAttribute("data-leading"))).toEqual(["false", "true"]);
  expect(container.querySelector(".game-matchup")).not.toHaveAttribute("data-ours");
  // The score says what it counts, on screen and to a screen reader.
  expect(container).toHaveTextContent("Rounds won");
  expect(container).toHaveTextContent("Rounds won in this game: 9 to 13");
});

it("puts the coach's team first and gives the picture its result, as D-063 colours it", () => {
  const container = card("Invented North", "Invented South", { id: "invented-b" });
  // Each row: the initials standing in for a logo, the name, the score.
  expect(rows(container).map((row) => row.textContent)).toEqual(["ISInvented South13", "INInvented North9"]);
  expect(container.querySelector(".game-matchup")).toHaveAttribute("data-ours");
  expect(container.querySelector(".game-art")).toHaveAttribute("data-result", "win");
  expect(container).toHaveTextContent("Rounds won in this game: 13 to 9");
});

it("shows the evaluation status in the coach's words", () => {
  const { container, rerender } = render(<MemoryRouter><GameCard game={inventedGame} status="In progress" /></MemoryRouter>);
  expect(container.querySelector(".game-evaluation")).toHaveTextContent("EvaluationDrafting");
  rerender(<MemoryRouter><GameCard game={inventedGame} status="Done" /></MemoryRouter>);
  expect(container.querySelector(".game-evaluation")).toHaveTextContent("EvaluationLocked in");
  rerender(<MemoryRouter><GameCard game={inventedGame} status={null} /></MemoryRouter>);
  expect(container.querySelector(".game-evaluation")).toHaveTextContent("Status unavailable");
});

it("labels an invented game as invented, and only an invented one", () => {
  const { container, rerender } = render(
    <MemoryRouter><GameCard game={inventedGame} status="Not started" /></MemoryRouter>,
  );
  expect(container).toHaveTextContent("Invented game");
  rerender(
    <MemoryRouter><GameCard game={{ ...inventedGame, source: "local" }} status="Not started" /></MemoryRouter>,
  );
  expect(container).not.toHaveTextContent("Invented game");
});

it("labels an invented game on a team's card on My team too", () => {
  const { container } = render(
    <MemoryRouter>
      <GameCard game={inventedGame} status={null} team={{ id: "invented-a", name: "North" }} />
    </MemoryRouter>,
  );
  expect(container).toHaveTextContent("Invented game");
});
