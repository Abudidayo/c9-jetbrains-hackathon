import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { listGames } from "./api/client";
import { inventedGameList } from "./api/fixtures";
import { SampleWaitingNotice } from "./SampleWaitingNotice";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("shows the waiting message in the status region and clears it when the request settles", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  vi.useFakeTimers();
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  vi.stubGlobal("fetch", vi.fn(() => pending));
  render(<SampleWaitingNotice />);
  const status = screen.getByRole("status");
  const message = "Getting the sample game ready. This can take up to a minute when the site has been quiet.";
  const request = listGames();
  expect(status).toBeEmptyDOMElement();
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(within(status).getByText(message)).toBeVisible();
  await act(async () => {
    respond(Response.json(inventedGameList));
    await request;
  });
  expect(status).toBeEmptyDOMElement();
});
