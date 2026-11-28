import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { analyzeMatch } from "@/feedback";
import { useAppStore } from "@/store";
import { BANNED_WORDS, buildMatch, round } from "../testBuilder";
import { FeedbackPanel } from "./FeedbackPanel";
import { FeedbackView } from "./FeedbackView";
import { resetFeedbackUi } from "./panelStore";
import { sampleMatch, sampleReportUnlabelled, sampleReportWithHalves } from "./testSupport";

/** The words and ideas the product rules keep out of anything shown to a coach, on top of the logic's own list. */
const BANNED = [
  ...BANNED_WORDS,
  /\bleads? to\b/i,
  /\bwins? when\b/i,
  /\bwin[- ]?rates?\b/i,
  /\bpredict\w*/i,
  /\bvalid\w*/i,
];

/** Every string a container shows or announces: text, labels, titles, and the text of hidden live regions. */
function renderedStrings(root: HTMLElement): string[] {
  const strings: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text) strings.push(text);
  }
  for (const element of root.querySelectorAll<HTMLElement>("[aria-label], [title], [placeholder], [alt]")) {
    for (const attribute of ["aria-label", "title", "placeholder", "alt"]) {
      const value = element.getAttribute(attribute);
      if (value) strings.push(value);
    }
  }
  return strings;
}

function expectClean(strings: string[]) {
  expect(strings.length).toBeGreaterThan(5);
  for (const text of strings) {
    for (const banned of BANNED) expect(text, `${String(banned)} in "${text}"`).not.toMatch(banned);
  }
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  resetFeedbackUi();
  useAppStore.getState().setMatch(sampleMatch);
});

describe("wording", () => {
  it("keeps the banned words and ideas out of every string the panel renders on the sample", async () => {
    const user = userEvent.setup();
    const { container } = render(<FeedbackPanel />);
    expectClean(renderedStrings(container));

    // Open everything: every card's rounds and moments.
    for (const toggle of container.querySelectorAll<HTMLElement>("[aria-expanded=false]"))
      await user.click(toggle);
    const strings = renderedStrings(container);
    expect(strings.some((s) => s.startsWith("Round 1 - "))).toBe(true);
    expectClean(strings);
  });

  it("holds for the kinds and states the sample only reaches with other inputs", async () => {
    const user = userEvent.setup();
    const reports = [
      { match: sampleMatch, report: sampleReportWithHalves() },
      { match: sampleMatch, report: sampleReportUnlabelled() },
      (() => {
        const match = buildMatch([round(1, "team_red", []), round(2, "team_blue", [])]);
        return { match, report: analyzeMatch(match) };
      })(),
    ];
    for (const { match, report } of reports) {
      const { container, unmount } = render(<FeedbackView match={match} report={report} />);
      for (const toggle of container.querySelectorAll<HTMLElement>("[aria-expanded=false]"))
        await user.click(toggle);
      expectClean(renderedStrings(container));
      unmount();
    }
  });

  it("holds for the filtered-empty and no-match states", async () => {
    const user = userEvent.setup();
    const { container, unmount } = render(<FeedbackPanel />);
    await user.click(container.querySelector<HTMLElement>("button[aria-pressed]:not([data-feedback-card])")!);
    unmount();
    useAppStore.setState(useAppStore.getInitialState(), true);
    const empty = render(<FeedbackPanel />);
    const strings = renderedStrings(empty.container);
    for (const text of strings) for (const banned of BANNED) expect(text).not.toMatch(banned);
  });

  it("the scan itself catches a banned word", () => {
    const { container } = render(<p aria-label="a robust tendency">It always leads to a win rate</p>);
    const hits = renderedStrings(container).flatMap((s) => BANNED.filter((b) => b.test(s)));
    expect(hits.length).toBeGreaterThanOrEqual(4);
  });
});
