import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { GameCard } from "../games/GameCard";
import { TeamBadge } from "../games/TeamGames";
import { TeamName } from "../review/TeamName";
import { TeamLogo } from "./TeamLogo";

// Cloud9's and Evil Geniuses' logos are installed; Team Liquid's is not.
vi.mock(import("./installedLogos"), () => ({
  installedTeamLogos: { "188": "/logos/cloud9.png", "5248": "/logos/eg.png" },
}));

afterEach(cleanup);

type Team = components["schemas"]["Team"];
// Invented game between real team names, as the public sample has.
const cloud9: Team = { id: "c9", name: "Cloud9", rounds_won: 1, missing: {} };
const liquid: Team = { id: "tl", name: "Team Liquid", rounds_won: 1, missing: {} };

const logo = (container: HTMLElement) => container.querySelector("img.team-logo");

it("shows the installed logo of a team on the list, in the size class of the place", () => {
  const { container } = render(<TeamLogo name="cloud 9" className="review-monogram" />);
  expect(logo(container)).toHaveAttribute("src", "/logos/cloud9.png");
  // The box takes the size class, as the initials' box does, and holds the picture.
  expect(logo(container)?.parentElement).toHaveClass("review-monogram", "team-logo-frame");
  expect(logo(container)).toHaveAttribute("alt", "");
  expect(container).not.toHaveTextContent("C");
});

it("draws a dark logo light", () => {
  const { container } = render(<TeamLogo name="Evil Geniuses" className="game-monogram" />);
  expect(logo(container)).toHaveAttribute("data-invert", "true");
  cleanup();
  expect(logo(render(<TeamLogo name="Cloud9" className="game-monogram" />).container)).not.toHaveAttribute("data-invert");
});

it("keeps the initials for a team not on the list, a logo not installed, and no name", () => {
  for (const [name, initials] of [["Practice Red", "PR"], ["Team Liquid", "TL"], [null, "?"]] as const) {
    const { container } = render(<TeamLogo name={name} className="review-monogram" />);
    expect(logo(container)).toBeNull();
    expect(container.querySelector(".review-monogram")).toHaveTextContent(initials);
    cleanup();
  }
});

it("goes back to the initials when the logo doesn't load", () => {
  const { container } = render(<TeamLogo name="Cloud9" className="review-monogram" />);
  fireEvent.error(logo(container)!);
  expect(logo(container)).toBeNull();
  expect(container.querySelector(".review-monogram")).toHaveTextContent("C");
});

it("shows the logo beside a team's name in the review: top bar, round bar, Economy and roster", () => {
  // These four places all draw the team with TeamName.
  const colours = new Map([["c9", "coach" as const], ["tl", "opponent" as const]]);
  const { container } = render(<><TeamName team={cloud9} colours={colours} /><TeamName team={liquid} colours={colours} /></>);
  const [coach, opponent] = container.querySelectorAll(".review-team");
  expect(coach).toHaveAttribute("data-team", "coach");
  expect(coach).toHaveTextContent("Cloud9");
  expect(coach.querySelector(".team-logo-frame.review-monogram img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
  expect(opponent).toHaveAttribute("data-team", "opponent");
  expect(opponent.querySelector("img")).toBeNull();
  expect(opponent.querySelector(".review-monogram")).toHaveTextContent("TL");
});

it("shows each team's logo on the game card, and the opponent's in the vs row", () => {
  const game = { ...inventedGame, teams: [cloud9, liquid] };
  const card = render(<MemoryRouter><GameCard game={game} status={null} coachTeamId="c9" /></MemoryRouter>).container;
  const [first, second] = card.querySelectorAll(".game-team");
  expect(first.querySelector(".team-logo-frame.game-monogram img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
  expect(second.querySelector(".game-monogram")).toHaveTextContent("TL");
  cleanup();

  const versus = render(
    <MemoryRouter><GameCard game={game} status={null} coachTeamId="tl" team={liquid} /></MemoryRouter>,
  ).container.querySelector(".game-versus")!;
  expect(versus.querySelector(".team-logo-frame.game-monogram img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
  // The tournament has no logo, so it keeps its initials.
  expect(document.querySelector(".game-stage .game-monogram")).toHaveTextContent("Is");
});

it("shows a team's logo on My team, or its initials", () => {
  const { container } = render(<><TeamBadge team={cloud9} /><TeamBadge team={liquid} /></>);
  const [withLogo, without] = container.querySelectorAll(".my-team-initials");
  expect(withLogo.querySelector("img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
  expect(without).toHaveTextContent("TL");
});

// jsdom draws no CSS, so the ring is read from the stylesheet itself.
const rule = (css: string, selector: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, "").match(new RegExp(`${selector.replace(/[.[\]]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

it("rings a logo in its team's colour, on the box and not on the picture a dark logo's filter turns white", () => {
  const css = readFileSync(resolve(process.cwd(), "src/teams/team-logo.css"), "utf8");
  // Where the screen has a team colour (D-027) the ring takes it; elsewhere there is no ring.
  expect(rule(css, "span.team-logo-frame")).toMatch(/outline:\s*[\d.]+px solid var\(--team-colour, transparent\)/);
  // A filter would paint the ring white too, so the picture must be the only thing filtered.
  expect(rule(css, "span.team-logo-frame")).not.toMatch(/filter/);
  expect(rule(css, "img.team-logo[data-invert]")).toMatch(/filter:\s*brightness\(0\) invert\(1\)/);
  expect(rule(css, "img.team-logo")).not.toMatch(/outline|border/);

  // Each place that names a team's colour gives its logo that colour: the review's ancestors set it by `data-team`,
  // My team's crest by its side.
  const review = readFileSync(resolve(process.cwd(), "src/review/review.css"), "utf8");
  expect(review).toMatch(/\.game-review \[data-team="coach"\][^{]*\{\s*--team-colour: var\(--color-team-coach\)/);
  const myTeam = readFileSync(resolve(process.cwd(), "src/games/my-team.css"), "utf8");
  expect(rule(myTeam, '.my-team-identity[data-side="coach"] > .my-team-initials')).toMatch(/--team-colour: var\(--color-team-coach\)/);
  expect(rule(myTeam, '.my-team-identity[data-side="opponent"] > .my-team-initials'))
    .toMatch(/--team-colour: var\(--color-team-opponent\)/);
});
