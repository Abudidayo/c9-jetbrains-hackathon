import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { expect, test } from "vitest";

import { useGameListAddress } from "./gameListAddress";

const list = (entries: string[]) => renderHook(
  () => ({ ...useGameListAddress(), search: useLocation().search, go: useNavigate() }),
  { wrapper: ({ children }) => <MemoryRouter initialEntries={entries}>{children}</MemoryRouter> },
);

test("two choices made one right after the other are both kept", () => {
  const { result } = list(["/library"]);
  act(() => {
    result.current.update({ map: "ascent" });
    result.current.update({ evaluation: "Not started" });
  });
  expect(result.current.search).toBe("?map=ascent&evaluation=Not+started");
  act(() => result.current.update({ map: undefined }));
  expect(result.current.search).toBe("?evaluation=Not+started");
});

test("a choice taken back at once leaves nothing behind for the page that Back opens", () => {
  const { result } = list(["/library?order=oldest", "/library"]);
  act(() => {
    result.current.update({ map: "ascent" });
    result.current.update({ map: undefined });
  });
  expect(result.current.search).toBe("");
  act(() => { result.current.go(-1); });
  act(() => result.current.update({ evaluation: "Not started" }));
  expect(result.current.search).toBe("?order=oldest&evaluation=Not+started");
});
