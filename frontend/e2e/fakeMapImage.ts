import { deflateSync, crc32 } from "node:zlib";
import type { Page } from "@playwright/test";

/** The only external host the app may request. */
export const MAP_IMAGE_HOST = "media.valorant-api.com";

/** The colour of the generated map image, so a test can tell it was drawn. */
export const FAKE_MAP_RGB = [200, 40, 160] as const;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A solid-colour square PNG made here, in code. Not a Riot image. */
export function solidPng(size: number, [r, g, b]: readonly [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bit, truecolour, no interlace
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Answers every request to the map image host with a generated PNG (with the CORS header the canvas needs), and
 * records what was asked. Call before `page.goto`.
 */
export async function fakeMapImages(page: Page): Promise<{ requested: string[] }> {
  const requested: string[] = [];
  const body = solidPng(64, FAKE_MAP_RGB);
  await page.route(`https://${MAP_IMAGE_HOST}/**`, (route) => {
    requested.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      headers: { "access-control-allow-origin": "*" },
      body,
    });
  });
  return { requested };
}

/** Hosts of every request the page makes that does not go to the app itself. */
export function watchExternalHosts(page: Page, baseURL: string | undefined): string[] {
  const hosts: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith(baseURL ?? "")) return;
    hosts.push(new URL(url).host);
  });
  return hosts;
}
