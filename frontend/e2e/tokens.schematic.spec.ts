import { expect, test } from "@playwright/test";
import { watchExternalHosts } from "./fakeMapImage";

// Runs against the build made with VITE_MAP_IMAGES=off: tokens are lettered discs and nothing is requested.
test("tokens place as lettered discs and make no external request at all", async ({ page, baseURL }) => {
  const external = watchExternalHosts(page, baseURL);
  await page.goto("/");
  const stage = page.getByTestId("board-stage");
  await expect(stage).toBeVisible();
  await page.getByRole("button", { name: "Tokens" }).click();
  await expect(page.getByTestId("token-palette")).toBeVisible();
  await expect(page.getByTestId("token-palette").locator("img")).toHaveCount(0);

  await page.getByRole("button", { name: "Omen", exact: true }).click();
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 + 100, box.y + box.height / 2 - 40);
  await expect(page.getByTestId("token-count")).toHaveText("1 on the board");
  await expect
    .poll(() =>
      page.evaluate(
        ([x, y]) => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            "[data-testid=board-stage] canvas[data-board-layer=tokens]",
          )!;
          const ratio = canvas.width / canvas.getBoundingClientRect().width;
          const data = canvas
            .getContext("2d")!
            .getImageData(Math.round(x! * ratio), Math.round(y! * ratio), 1, 1).data;
          return data[3];
        },
        [box.width / 2 + 100, box.height / 2 - 40],
      ),
    )
    .toBeGreaterThan(0);
  expect(external).toEqual([]);
});
