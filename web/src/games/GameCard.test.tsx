import "@testing-library/jest-dom/vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { inventedGame } from "../api/fixtures";
import { GameCard } from "./GameCard";

afterEach(cleanup);

const game = {
  ...inventedGame,
  teams: [
    { id: "invented-a", name: "Invented North", rounds_won: 9, missing: {} },
    { id: "invented-b", name: "Invented South", rounds_won: 13, missing: {} },
  ],
};

function card(props: Partial<ComponentProps<typeof GameCard>> = {}) {
  return render(<MemoryRouter><GameCard game={game} status="Not started" {...props} /></MemoryRouter>).container;
}

const scoreOf = (container: HTMLElement) => container.querySelector(".game-score-value")?.textContent;

it("reads a Library card from the coach's side, as My team does: result, vs the opponent, the coach's score first", () => {
  const container = card({ coachTeam: { id: "invented-b" } });
  expect(container.querySelector(".game-versus")).not.toHaveAttribute("data-neutral");
  expect(container.querySelector(".game-versus-team")).toHaveTextContent(/^vsINInvented North$/);
  expect(scoreOf(container)).toBe("13-9");
  expect(container.querySelector(".game-outcome")).toHaveTextContent("Won");
  expect(container.querySelector(".game-art")).toHaveAttribute("data-result", "win");
  // What the score counts is said on hover and to a screen reader, not on the card's face.
  expect(container.querySelector(".game-score")).toHaveAttribute("title", "Rounds won in this game: Invented South 13, Invented North 9");
  expect(container).toHaveTextContent("Rounds won in this game: Invented South 13, Invented North 9");
});

it("matches the My team card for the same game and team", () => {
  const library = card({ coachTeam: { id: "invented-a" } }).querySelector(".game-card")!.innerHTML;
  cleanup();
  const myTeam = card({ team: { id: "invented-a", name: "Invented North" }, outcome: "loss" });
  expect(myTeam.querySelector(".game-card")!.innerHTML).toBe(library);
});

it("names both teams in the same layout, without a side or a result, for a game without the coach's team", () => {
  const container = card();
  const versus = container.querySelector(".game-versus")!;
  expect(versus).toHaveAttribute("data-neutral");
  expect([...versus.querySelectorAll(".game-team-label")].map((name) => name.getAttribute("title")))
    .toEqual(["Invented North", "Invented South"]);
  expect(container.querySelector(".game-versus-team")).toHaveTextContent(/^INInvented NorthvsISInvented South$/);
  expect(scoreOf(container)).toBe("9-13");
  expect(container.querySelector(".game-outcome")).toBeNull();
  expect(container.querySelector(".game-art")).not.toHaveAttribute("data-result");
  expect(container).not.toHaveTextContent("Result unavailable");
});

it("keeps the face to the map, result, opponent, score and date", () => {
  const container = card({ coachTeam: { id: "invented-b" } });
  for (const words of ["Invented game", "Not started", "Full match", "Two-round drill"]) {
    expect(container).not.toHaveTextContent(words);
  }
  expect(container.querySelector(".game-score-label")).toBeNull();
  // The tournament is on hover over the date and read to a screen reader.
  expect(container.querySelector(".game-meta")).toHaveAttribute("title", "Invented scrim");
  expect(container.querySelector(".game-meta")).toHaveTextContent("1 Jan 2030, Invented scrim");
});

it("says a drawn game's missing result only to a screen reader; the score already shows it", () => {
  const drawn = { ...game, teams: game.teams.map((team) => ({ ...team, rounds_won: 1 })) };
  const { container } = render(
    <MemoryRouter><GameCard game={drawn} status="Not started" team={{ id: "invented-a", name: null }} outcome={null} /></MemoryRouter>,
  );
  expect(container.querySelector(".game-outcome")).toBeNull();
  expect(container.querySelector(".game-tags .sr-only")).toHaveTextContent("Result unavailable");
  expect(scoreOf(container)).toBe("1-1");
});

it("tags a draft evaluation as Drafting, and says a status that can't be read", () => {
  expect(card({ status: "In progress" }).querySelector(".game-evaluation")).toHaveTextContent("Evaluation Drafting");
  cleanup();
  expect(card({ status: null }).querySelector(".game-evaluation")).toHaveTextContent("Status unavailable");
  cleanup();
  expect(card({ status: "Not started" }).querySelector(".game-evaluation")).toBeNull();
});

it("lays Locked in across the whole card once the evaluation is done, and the card still opens the game", () => {
  const container = card({ status: "Done", coachTeam: { id: "invented-b" } });
  const link = container.querySelector("a.game-card")!;
  expect(link).toHaveAttribute("data-locked");
  expect(link).toHaveAttribute("href", `/library/games/${encodeURIComponent(game.id)}`);
  expect(link.querySelector(".game-evaluation")).toBeNull();
  // A screen reader hears it with the rest of the card.
  expect(link.querySelector(".game-locked")).toHaveTextContent("Evaluation Locked in");
  // The teams and the score stay under it, to tell the game from the others.
  expect(link).toHaveTextContent(/vs.*Invented North/);
  expect(scoreOf(container)).toBe("13-9");
  cleanup();
  expect(card({ status: "In progress" }).querySelector("[data-locked], .game-locked")).toBeNull();
});

// jsdom draws no CSS, so the Locked in look is read from the stylesheets.
it("draws Locked in in VALORANT's red over the whole card, with its own token and the motion left to those who want it", () => {
  const theme = readFileSync(resolve(process.cwd(), "src/theme.css"), "utf8");
  const css = readFileSync(resolve(process.cwd(), "src/games/games.css"), "utf8");
  expect(theme).toMatch(/--color-lock:\s*#ff4655;/);
  const locked = css.match(/\.game-locked \{([^}]*)\}/)![1];
  expect(locked).toMatch(/inset:\s*0;/);
  const word = css.match(/\.game-locked-word \{([^}]*)\}/)![1];
  expect(word).toMatch(/color:\s*var\(--color-lock\)/);
  expect(word).toMatch(/font:\s*800 .*var\(--font-display\)/);
  expect(word).toMatch(/text-transform:\s*uppercase/);
  // The token means Locked in and nothing else.
  const uses = [...`${theme}\n${css}`.matchAll(/var\(--color-lock\)/g)].length;
  expect(uses).toBe([...css.matchAll(/var\(--color-lock\)/g)].length);
  const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
  expect(motion).toContain("game-lock-in");
  expect(css.slice(0, css.indexOf("@media (prefers-reduced-motion: no-preference)"))).not.toMatch(/animation:/);
});
