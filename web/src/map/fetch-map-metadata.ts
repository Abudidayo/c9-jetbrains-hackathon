// npm run fetch:assets installs public catalog metadata, minimaps, card art and portraits locally.
// Running the script without --assets refreshes the tracked metadata-only fallback.
// Only setup and maintenance contact VALORANT API.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Callout, MapInfo } from "./types";

/** Ability slots as valorant-api.com names them, in the order the snapshot lists them. */
const ABILITY_SLOTS = ["Grenade", "Ability1", "Ability2", "Ultimate", "Passive"] as const;
type AbilitySlot = (typeof ABILITY_SLOTS)[number];

interface Ability {
  slot: AbilitySlot;
  name: string;
  /** `null` when the game ships no icon for the slot (some passives). */
  iconUrl: string | null;
}

interface AgentInfo {
  id: string;
  name: string;
  role: string;
  iconUrl: string;
  iconSmallUrl: string;
  abilities: readonly Ability[];
}

/** The committed file `src/map/data/map-metadata.json`, written by `fetch-map-metadata.ts`. */
interface MapMetadataSnapshot {
  source: { mapsUrl: string; agentsUrl: string; retrievedOn: string };
  maps: readonly MapInfo[];
  agents: readonly AgentInfo[];
}

export const MAPS_URL = "https://valorant-api.com/v1/maps";
export const AGENTS_URL = "https://valorant-api.com/v1/agents?isPlayableCharacter=true";
export const SNAPSHOT_PATH = fileURLToPath(new URL("./data/map-metadata.json", import.meta.url));

interface RawCallout {
  regionName: string;
  superRegionName: string;
  location: { x: number; y: number };
}

interface RawMap {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  listViewIcon?: string | null;
  splash?: string | null;
  xMultiplier: number;
  yMultiplier: number;
  xScalarToAdd: number;
  yScalarToAdd: number;
  callouts: RawCallout[] | null;
}

interface RawAbility {
  slot: string;
  displayName: string;
  displayIcon: string | null;
}

interface RawAgent {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  displayIconSmall: string | null;
  role: { displayName: string } | null;
  abilities: RawAbility[] | null;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Game units to one decimal: well below a pixel on every map, and keeps the file small and stable. */
const round1 = (n: number) => Math.round(n * 10) / 10;
/** Multipliers and scalars to 6 decimals (the API's own precision). */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Maps the app can draw: a minimap image, callouts, and a real coordinate transform. This drops the ranges, the
 * non-competitive modes and the team-deathmatch maps, which have a null image, null callouts or all-zero multipliers.
 */
export function isUsableMap(map: RawMap): boolean {
  return (
    typeof map.displayIcon === "string" &&
    map.displayIcon !== "" &&
    Array.isArray(map.callouts) &&
    map.callouts.length > 0 &&
    map.xMultiplier !== 0 &&
    map.yMultiplier !== 0
  );
}

export function toMapInfo(map: RawMap): MapInfo & { imageUrl: string } {
  const callouts: Callout[] = (map.callouts ?? [])
    .map((c) => ({
      region: c.regionName,
      superRegion: c.superRegionName,
      x: round1(c.location.x),
      y: round1(c.location.y),
    }))
    .sort((a, b) => byText(a.superRegion, b.superRegion) || byText(a.region, b.region));
  return {
    id: map.uuid,
    name: map.displayName,
    imageUrl: map.displayIcon ?? "",
    xMultiplier: round6(map.xMultiplier),
    yMultiplier: round6(map.yMultiplier),
    xScalarToAdd: round6(map.xScalarToAdd),
    yScalarToAdd: round6(map.yScalarToAdd),
    callouts,
  };
}

const isAbilitySlot = (slot: string): slot is AbilitySlot =>
  (ABILITY_SLOTS as readonly string[]).includes(slot);

export function toAgentInfo(agent: RawAgent): AgentInfo {
  const abilities = (agent.abilities ?? [])
    .filter((a): a is RawAbility & { slot: AbilitySlot } => isAbilitySlot(a.slot))
    .map((a) => ({ slot: a.slot, name: a.displayName, iconUrl: a.displayIcon ?? null }))
    .sort((a, b) => ABILITY_SLOTS.indexOf(a.slot) - ABILITY_SLOTS.indexOf(b.slot));
  const iconUrl = agent.displayIcon ?? agent.displayIconSmall ?? "";
  return {
    id: agent.uuid,
    name: agent.displayName,
    role: agent.role?.displayName ?? "Unknown",
    iconUrl,
    iconSmallUrl: agent.displayIconSmall ?? iconUrl,
    abilities,
  };
}

export function buildSnapshot(
  rawMaps: RawMap[],
  rawAgents: RawAgent[],
  retrievedOn: string,
): MapMetadataSnapshot {
  return {
    source: { mapsUrl: MAPS_URL, agentsUrl: AGENTS_URL, retrievedOn },
    maps: rawMaps
      .filter(isUsableMap)
      .map(toMapInfo)
      .sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)),
    agents: rawAgents.map(toAgentInfo).sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)),
  };
}

/** The same snapshot with the retrieval date blanked, to tell "data changed" from "only the date changed". */
export function withoutDate(snapshot: MapMetadataSnapshot): string {
  return JSON.stringify({ ...snapshot, source: { ...snapshot.source, retrievedOn: "" } });
}

async function fetchData<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const body = (await response.json()) as { status: number; data: T };
  if (body.status !== 200) throw new Error(`${url} returned status ${body.status} in its body`);
  return body.data;
}

function readCommitted(): MapMetadataSnapshot | null {
  try {
    return JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MapMetadataSnapshot;
  } catch {
    return null;
  }
}

function writeAtomic(file: string, contents: string | Buffer) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = file + "." + randomUUID();
  try {
    writeFileSync(temporary, contents);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function downloadImage(url: string, id: string, file: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(id) || new URL(url).origin !== "https://media.valorant-api.com") {
    throw new Error("Invalid public game asset in catalog");
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    throw new Error("Expected a PNG image");
  }
  writeAtomic(file, bytes);
}

// Setup uses only the two complete public responses. It takes no game, map or roster input.
export async function installAssets(directory: string, rawMaps: RawMap[], rawAgents: RawAgent[], date: string) {
  const assets = [
    ...rawMaps.flatMap(map => [
      { folder: "minimap", id: map.uuid, url: map.displayIcon },
      { folder: "card", id: map.uuid, url: map.listViewIcon || map.splash },
    ]),
    ...rawAgents.flatMap(agent => [
      { folder: "portrait", id: agent.uuid, url: agent.displayIcon || agent.displayIconSmall },
      // Named by agent and slot, the way the Utility screen looks an ability up.
      ...toAgentInfo(agent).abilities.map(ability =>
        ({ folder: "ability", id: `${agent.uuid}-${ability.slot.toLowerCase()}`, url: ability.iconUrl })),
    ]),
  ];
  const missingImages: string[] = [];
  const failures: string[] = [];
  let installed = 0;
  for (const { folder, id, url } of assets) {
    const path = `${folder}/${id}.png`;
    if (!url) {
      missingImages.push(path);
      continue;
    }
    try {
      await downloadImage(url, id, join(directory, path));
      installed++;
    } catch (error) {
      missingImages.push(path);
      failures.push(path);
      console.warn(`Skipping ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const catalog = buildSnapshot(rawMaps, rawAgents, date);
  // Keep the raw map metadata for every mode, including maps without playable geometry.
  const files = {
    "maps.json": rawMaps,
    "catalog.json": {
      maps: catalog.maps,
      agents: catalog.agents.map(({ id, name, abilities }) =>
        ({ id, name, abilities: abilities.map(ability => ({ slot: ability.slot, name: ability.name })) })),
      mapPictures: rawMaps.map(map => ({ id: map.uuid, name: map.displayName })),
      missingImages,
    },
  };
  for (const [name, data] of Object.entries(files)) {
    try {
      writeAtomic(join(directory, name), JSON.stringify(data));
    } catch (error) {
      failures.push(name);
      console.warn(`Could not save ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const examples = failures.slice(0, 3).join(", ") + (failures.length > 3 ? ", ..." : "");
  console.log(`Game art: ${installed} images installed, ${failures.length} failed${examples ? " (" + examples + ")" : ""}.`);
}

async function main() {
  const [rawMaps, rawAgents] = await Promise.all([
    fetchData<RawMap[]>(MAPS_URL),
    fetchData<RawAgent[]>(AGENTS_URL),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  if (process.argv.includes("--assets")) {
    await installAssets(fileURLToPath(new URL("./game-assets/", import.meta.url)), rawMaps, rawAgents, today);
    return;
  }
  const fresh = buildSnapshot(rawMaps, rawAgents, today);
  const committed = readCommitted();
  if (committed && withoutDate(committed) === withoutDate(fresh)) {
    console.log(`Snapshot already up to date (retrieved ${committed.source.retrievedOn}); left untouched.`);
    return;
  }
  writeFileSync(SNAPSHOT_PATH, JSON.stringify(fresh, null, 2) + "\n");
  console.log(
    `wrote ${fresh.maps.length} maps and ${fresh.agents.length} agents to src/map/data/map-metadata.json`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
