// @vitest-environment node
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildAbilityDescriptions, buildSnapshot, installAssets, installTeamLogos, isOutdated, isUsableMap, readTeamLogos, SNAPSHOT_PATH,
  withoutDate,
} from "./fetch-map-metadata";

const callout = (regionName: string, superRegionName: string, x: number, y: number) => ({
  regionName,
  superRegionName,
  location: { x, y },
});

// Invented API responses for the metadata generator.
const rawMap = (overrides: Record<string, unknown> = {}) => ({
  uuid: "m1",
  displayName: "Testmap",
  displayIcon: "https://media.valorant-api.com/maps/m1/displayicon.png",
  xMultiplier: 7e-5,
  yMultiplier: -7e-5,
  xScalarToAdd: 0.8,
  yScalarToAdd: 0.5,
  callouts: [callout("Main", "A", 5322.123456, -4710.98), callout("Lobby", "A", 4489.0, -3014.04)],
  ...overrides,
});

const rawAgent = {
  uuid: "a1",
  displayName: "KAY/O",
  displayIcon: "https://media.valorant-api.com/agents/a1/displayicon.png",
  displayIconSmall: null,
  role: { displayName: "Initiator" },
  abilities: [
    { slot: "Ultimate", displayName: "NULL/cmd", displayIcon: "https://media.valorant-api.com/agents/a1/abilities/ultimate/displayicon.png" },
    { slot: "Passive", displayName: "Passive", displayIcon: null },
    { slot: "Grenade", displayName: "FRAG/ment", displayIcon: "https://media.valorant-api.com/agents/a1/abilities/grenade/displayicon.png" },
    { slot: "Unknown", displayName: "Ignored", displayIcon: null },
  ],
};

describe("isUsableMap", () => {
  it("keeps a map with an image, callouts and a transform", () => {
    expect(isUsableMap(rawMap())).toBe(true);
  });

  it("drops ranges, modes and team-deathmatch maps", () => {
    expect(isUsableMap(rawMap({ displayIcon: null }))).toBe(false);
    expect(isUsableMap(rawMap({ callouts: null }))).toBe(false);
    expect(isUsableMap(rawMap({ callouts: [] }))).toBe(false);
    expect(isUsableMap(rawMap({ xMultiplier: 0, yMultiplier: 0, xScalarToAdd: 0, yScalarToAdd: 0 }))).toBe(
      false,
    );
  });
});

describe("buildSnapshot", () => {
  const snapshot = buildSnapshot(
    [rawMap({ uuid: "m2", displayName: "Zeta" }), rawMap(), rawMap({ uuid: "m3", displayIcon: null })],
    [rawAgent],
    "2026-11-27",
  );

  it("sorts, filters and rounds", () => {
    expect(snapshot.maps.map((m) => m.name)).toEqual(["Testmap", "Zeta"]);
    expect(snapshot.maps[0]?.callouts).toEqual([
      { region: "Lobby", superRegion: "A", x: 4489, y: -3014 },
      { region: "Main", superRegion: "A", x: 5322.1, y: -4711 },
    ]);
  });

  it("keeps ability slots in the game's order, drops unknown slots and tolerates missing icons", () => {
    const agent = snapshot.agents[0];
    expect(agent?.abilities.map((a) => a.slot)).toEqual(["Grenade", "Ultimate", "Passive"]);
    expect(agent?.abilities[2]?.iconUrl).toBeNull();
    expect(agent?.iconSmallUrl).toBe(agent?.iconUrl);
    expect(agent?.role).toBe("Initiator");
  });

  it("is deterministic and ignores the retrieval date when comparing", () => {
    const again = buildSnapshot(
      [rawMap(), rawMap({ uuid: "m2", displayName: "Zeta" })],
      [rawAgent],
      "2030-01-01",
    );
    expect(withoutDate(again)).toBe(withoutDate(snapshot));
  });
});

describe("buildAbilityDescriptions", () => {
  it("keeps each listed ability's text on one line, without the colour tags", () => {
    // Invented text, with the tags and line breaks the public list writes.
    const text = "EQUIP a <whitebold>Practice Ball</>. FIRE to throw, <debuffred>slowing</> all players.\r\n\r\nCan be recalled.";
    const agent = {
      ...rawAgent,
      abilities: rawAgent.abilities.map((ability) =>
        ability.slot === "Passive" ? { ...ability, description: " " } : { ...ability, description: text }),
    };
    const plain = "EQUIP a Practice Ball. FIRE to throw, slowing all players. Can be recalled.";
    expect(buildAbilityDescriptions([{ ...agent, uuid: "a2", displayName: "Zeta" }, agent], "2030-01-01").agents).toEqual(
      [["a1", "KAY/O"], ["a2", "Zeta"]].map(([id, name]) => ({
        id,
        name,
        abilities: [
          { slot: "Grenade", name: "FRAG/ment", description: plain },
          { slot: "Ultimate", name: "NULL/cmd", description: plain },
          { slot: "Passive", name: "Passive", description: null },
        ],
      })),
    );
  });
});

describe("committed snapshot", () => {
  it("is out of date once the public list says something else, not when only the date differs", () => {
    const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
    const later = { ...committed, source: { ...committed.source, retrievedOn: "2030-01-01" } };
    expect(isOutdated(SNAPSHOT_PATH, later)).toBe(false);
    expect(isOutdated(SNAPSHOT_PATH, { ...later, agents: committed.agents.slice(1) })).toBe(true);
    expect(isOutdated(SNAPSHOT_PATH + ".missing", later)).toBe(true);
  });

  it("stays well under the repo's 512 KB file limit", () => {
    expect(statSync(SNAPSHOT_PATH).size).toBeLessThan(200 * 1024);
  });

  it("holds metadata only: no image bytes, no data URIs, every image is a link to valorant-api.com", () => {
    const text = readFileSync(SNAPSHOT_PATH, "utf8");
    expect(text).not.toMatch(/data:/i);
    expect(text).not.toMatch(/base64/i);
    const urls = text.match(/"https?:[^"]*"/g) ?? [];
    expect(urls.length).toBeGreaterThan(100);
    for (const url of urls) {
      expect(url).toMatch(/^"https:\/\/(media\.)?valorant-api\.com\//);
    }
  });
});

it("installs the whole public catalog, including card art for a map without a minimap", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-art-"));
  const card = "https://media.valorant-api.com/maps/m1/listviewicon.png";
  const splash = "https://media.valorant-api.com/maps/m2/splash.png";
  const maps = [
    { ...rawMap(), listViewIcon: card },
    { ...rawMap(), uuid: "m2", displayIcon: null, callouts: null, splash },
  ];
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const download = vi.fn(async () => new Response(png));
  vi.stubGlobal("fetch", download);
  try {
    // Invented guns: one with a kill-feed picture, one without.
    const weapons = [
      { uuid: "w1", displayName: "Practice Rifle", killStreamIcon: "https://media.valorant-api.com/weapons/w1/killstreamicon.png" },
      { uuid: "w2", displayName: "Practice Knife", killStreamIcon: null },
    ];
    await installAssets(output, maps, [rawAgent], "2030-01-01", weapons);
    const [ultimate, , grenade] = rawAgent.abilities;
    expect(download.mock.calls).toEqual([
      [maps[0].displayIcon], [card], [splash], [rawAgent.displayIcon], [grenade.displayIcon], [ultimate.displayIcon],
      [weapons[0].killStreamIcon],
    ]);
    expect(readdirSync(join(output, "weapon"))).toEqual(["w1.png"]);
    expect(readdirSync(join(output, "card")).sort()).toEqual(["m1.png", "m2.png"]);
    expect(readdirSync(join(output, "minimap"))).toEqual(["m1.png"]);
    expect(readdirSync(join(output, "portrait"))).toEqual(["a1.png"]);
    // Ability icons are named by agent and slot. A slot the game ships no icon for is recorded as missing.
    expect(readdirSync(join(output, "ability")).sort()).toEqual(["a1-grenade.png", "a1-ultimate.png"]);
    expect(JSON.parse(readFileSync(join(output, "maps.json"), "utf8"))).toEqual(maps);
    const manifest = JSON.parse(readFileSync(join(output, "catalog.json"), "utf8"));
    expect(manifest.mapPictures).toHaveLength(2);
    expect(manifest.missingImages).toEqual(["minimap/m2.png", "ability/a1-passive.png", "weapon/w2.png"]);
    expect(manifest.weapons).toEqual([{ id: "w1", name: "Practice Rifle" }, { id: "w2", name: "Practice Knife" }]);
    expect(manifest.agents).toEqual([{
      id: "a1",
      name: "KAY/O",
      abilities: [
        { slot: "Grenade", name: "FRAG/ment" },
        { slot: "Ultimate", name: "NULL/cmd" },
        { slot: "Passive", name: "Passive" },
      ],
    }]);
  } finally {
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("records a missing image, finishes later downloads and clears the missing entry on retry", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-partial-"));
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const maps = [rawMap()];
  const agents = [rawAgent];
  const download = vi.fn(async () => new Response(png));
  download.mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", download);
  const catalog = () => JSON.parse(readFileSync(join(output, "catalog.json"), "utf8"));
  try {
    await installAssets(output, maps, agents, "2030-01-01");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/minimap\/m1\.png.*404/));
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/1 failed.*minimap\/m1\.png/));
    expect(catalog().missingImages).toContain("minimap/m1.png");
    expect(catalog().maps[0].name).toBe("Testmap");
    expect(readFileSync(join(output, "portrait/a1.png"))).toEqual(png);

    await installAssets(output, maps, agents, "2030-01-02");
    expect(catalog().missingImages).not.toContain("minimap/m1.png");
    expect(readFileSync(join(output, "minimap/m1.png"))).toEqual(png);
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rmSync(output, { recursive: true, force: true });
  }
});

it("installs every logo on the team list once, and lists the ones that fail", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  // Invented entries: one installs, one answers with something other than a PNG, one points at another site.
  const teams = [
    { name: "Practice Blue", aliases: [], vlrTeamId: 1, logoUrl: "https://owcdn.net/img/blue.png" },
    { name: "Practice Red", aliases: [], vlrTeamId: 2, logoUrl: "https://owcdn.net/img/red.png" },
    { name: "Practice Green", aliases: [], vlrTeamId: 3, logoUrl: "https://example.test/green.png" },
  ];
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const download = vi.fn(async (url: string) => new Response(url.endsWith("blue.png") ? png : "<html>"));
  vi.stubGlobal("fetch", download);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await installTeamLogos(output, teams);
    // The other site is never asked.
    expect(download.mock.calls.map(([url]) => url).sort()).toEqual([teams[0].logoUrl, teams[1].logoUrl]);
    expect(readdirSync(join(output, "team-logo"))).toEqual(["1.png"]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      "Team logos: 1 installed, 2 failed: Practice Red (team-logo/2.png), Practice Green (team-logo/3.png).",
    );
  } finally {
    log.mockRestore();
    warn.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("reads the committed team list, which only points at vlr.gg's image host", () => {
  const teams = readTeamLogos();
  expect(teams.length).toBeGreaterThan(0);
  expect(teams.every((team) => new URL(team.logoUrl).origin === "https://owcdn.net")).toBe(true);
});

// Invented logo entries, `count` of them, each at its own address.
const logoTeams = (count: number) => Array.from({ length: count }, (_, index) => ({
  name: `Practice ${index + 1}`, aliases: [], vlrTeamId: index + 1, logoUrl: `https://owcdn.net/img/${index + 1}.png`,
}));

/**
 * A logo host that accepts the connection and then never answers, until the request is given up. `most` is how many
 * logos it was asked for at once.
 */
function silentHost() {
  let waiting = 0;
  const host = Object.assign(vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    waiting += 1;
    host.most = Math.max(host.most, waiting);
    init?.signal?.addEventListener("abort", () => {
      waiting -= 1;
      reject(init.signal?.reason ?? new Error("aborted"));
    });
  })), { most: 0 });
  return host;
}

it("gives up on a logo the host never answers, so a stuck host costs seconds and not minutes", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  const host = silentHost();
  vi.stubGlobal("fetch", host);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await installTeamLogos(output, logoTeams(12), { timeoutMs: 40, concurrency: 4 });
    // Twelve silent logos, four at a time, each given up after 40ms: three rounds, not twelve waited one after the
    // other. Counted, not timed, as a busy machine can be slow.
    expect(host).toHaveBeenCalledTimes(12);
    expect(host.most).toBe(4);
    expect(warn).toHaveBeenCalledTimes(12);
    expect(log.mock.calls.at(-1)?.[0]).toMatch(/^Team logos: 0 installed, 12 failed: Practice 1 \(team-logo\/1\.png\), Practice 2/);
  } finally {
    log.mockRestore();
    warn.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("stops waiting on logos once the whole time allowed for them is spent", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  vi.stubGlobal("fetch", silentHost());
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const started = Date.now();
    // Each logo alone could wait a second, but all of them together get 60ms.
    await installTeamLogos(output, logoTeams(12), { timeoutMs: 1000, concurrency: 4, totalMs: 60 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(log.mock.calls.at(-1)?.[0]).toMatch(/^Team logos: 0 installed, 12 failed/);
  } finally {
    log.mockRestore();
    warn.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("finishes setup when an old logo can't be replaced or removed", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const teams = logoTeams(2);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png)));
    await installTeamLogos(output, teams);
    // The folder turns read-only: the new picture can't be written, and the old one can't be removed either.
    chmodSync(join(output, "team-logo"), 0o555);
    await expect(installTeamLogos(output, teams)).resolves.toBeUndefined();
    expect(log.mock.calls.at(-1)?.[0]).toMatch(/^Team logos: 0 installed, 2 failed/);
    expect(warn.mock.calls.some(([message]) => /Could not remove/.test(String(message)))).toBe(true);
  } finally {
    chmodSync(join(output, "team-logo"), 0o755);
    log.mockRestore();
    warn.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("downloads a few logos at a time, never more than the limit", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  let running = 0;
  let most = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return new Response(png);
  }));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await installTeamLogos(output, logoTeams(10), { concurrency: 3 });
    expect(most).toBe(3);
    expect(readdirSync(join(output, "team-logo")).length).toBe(10);
    expect(log).toHaveBeenCalledWith("Team logos: 10 installed, 0 failed.");
  } finally {
    log.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});

it("removes the logo it installed before when the refresh fails, so the team shows its initials", async () => {
  const output = mkdtempSync(join(tmpdir(), "scouter-invented-logos-"));
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const teams = logoTeams(3);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png)));
    await installTeamLogos(output, teams);
    expect(readdirSync(join(output, "team-logo")).sort()).toEqual(["1.png", "2.png", "3.png"]);

    // Team 1's address now answers 404, team 2's answers something that isn't a PNG, team 3's is fine.
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.endsWith("/1.png") ? new Response("", { status: 404 }) : new Response(url.endsWith("/2.png") ? "<html>" : png)));
    await installTeamLogos(output, teams);
    expect(readdirSync(join(output, "team-logo"))).toEqual(["3.png"]);

    // A leftover temporary file or another team's logo is not touched, and a first failure with nothing installed is fine.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    await installTeamLogos(output, [teams[0]]);
    expect(readdirSync(join(output, "team-logo"))).toEqual(["3.png"]);
  } finally {
    log.mockRestore();
    warn.mockRestore();
    vi.unstubAllGlobals();
    rmSync(output, { recursive: true, force: true });
  }
});
