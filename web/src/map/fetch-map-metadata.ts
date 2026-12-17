// npm run fetch:assets installs public catalog metadata, minimaps, card art, portraits, gun pictures and team logos
// locally.
// Running the script without --assets refreshes the tracked metadata-only fallback and the tracked ability text.
// Only setup and maintenance contact VALORANT API and the vlr.gg image host.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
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

/**
 * The committed file `src/map/data/ability-descriptions.json`: what each ability does, in Riot's own words (D-049).
 * Only the Python service reads it, so it has its own file and never becomes part of the web app's code.
 */
interface AbilityDescriptions {
  source: { agentsUrl: string; retrievedOn: string };
  agents: readonly {
    id: string;
    name: string;
    abilities: readonly { slot: AbilitySlot; name: string; description: string | null }[];
  }[];
}

export const MAPS_URL = "https://valorant-api.com/v1/maps";
export const AGENTS_URL = "https://valorant-api.com/v1/agents?isPlayableCharacter=true";
/** Every gun, for its kill-feed picture. Prices are a fixed table in the app, not taken from here. */
export const WEAPONS_URL = "https://valorant-api.com/v1/weapons";
export const SNAPSHOT_PATH = fileURLToPath(new URL("./data/map-metadata.json", import.meta.url));
export const DESCRIPTIONS_PATH = fileURLToPath(new URL("./data/ability-descriptions.json", import.meta.url));
/** The committed list of public team names and their vlr.gg logos (`src/teams/README.md`, D-039). */
export const TEAM_LOGOS_PATH = fileURLToPath(new URL("../teams/team-logos.json", import.meta.url));
const ASSETS_DIRECTORY = fileURLToPath(new URL("./game-assets/", import.meta.url));
const TEAM_LOGO_ORIGIN = "https://owcdn.net";

/** One team in `src/teams/team-logos.json`. */
export interface TeamLogoEntry {
  name: string;
  aliases: readonly string[];
  vlrTeamId: number;
  logoUrl: string;
}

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
  description?: string | null;
}

interface RawAgent {
  uuid: string;
  displayName: string;
  displayIcon: string | null;
  displayIconSmall: string | null;
  role: { displayName: string } | null;
  abilities: RawAbility[] | null;
}

/** A gun as valorant-api.com lists it. Only its ID, name and kill-feed picture are used. */
export interface RawWeapon {
  uuid: string;
  displayName: string;
  killStreamIcon: string | null;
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

const listedAbilities = (agent: RawAgent) =>
  (agent.abilities ?? [])
    .filter((a): a is RawAbility & { slot: AbilitySlot } => isAbilitySlot(a.slot))
    .sort((a, b) => ABILITY_SLOTS.indexOf(a.slot) - ABILITY_SLOTS.indexOf(b.slot));

export function toAgentInfo(agent: RawAgent): AgentInfo {
  const abilities = listedAbilities(agent)
    .map((a) => ({ slot: a.slot, name: a.displayName, iconUrl: a.displayIcon ?? null }));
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

/** Riot's text without its colour tags, such as `<whitebold>Haunt</>`, and on one line. */
export const plainText = (text: string) => text.replace(/<[^<>]*>/g, "").replace(/\s+/g, " ").trim();

export function buildAbilityDescriptions(rawAgents: RawAgent[], retrievedOn: string): AbilityDescriptions {
  return {
    source: { agentsUrl: AGENTS_URL, retrievedOn },
    agents: rawAgents
      .map((agent) => ({
        id: agent.uuid,
        name: agent.displayName,
        abilities: listedAbilities(agent).map((a) => ({
          slot: a.slot, name: a.displayName, description: plainText(a.description ?? "") || null,
        })),
      }))
      .sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id)),
  };
}

type Dated = { source: { retrievedOn: string } };

/** The same file with the retrieval date blanked, to tell "data changed" from "only the date changed". */
export function withoutDate(file: Dated): string {
  return JSON.stringify({ ...file, source: { ...file.source, retrievedOn: "" } });
}

async function fetchData<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const body = (await response.json()) as { status: number; data: T };
  if (body.status !== 200) throw new Error(`${url} returned status ${body.status} in its body`);
  return body.data;
}

function readCommitted(path: string): Dated | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Dated;
  } catch {
    return null;
  }
}

/** Whether a committed file is missing or says something else than the public list does now. */
export function isOutdated(path: string, fresh: Dated): boolean {
  const committed = readCommitted(path);
  return !committed || withoutDate(committed) !== withoutDate(fresh);
}

/** The committed files, as the public list has them now. The data service reads both. */
const committedFiles = (rawMaps: RawMap[], rawAgents: RawAgent[], date: string): [path: string, fresh: Dated][] => [
  [SNAPSHOT_PATH, buildSnapshot(rawMaps, rawAgents, date)],
  [DESCRIPTIONS_PATH, buildAbilityDescriptions(rawAgents, date)],
];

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

async function downloadPng(url: string, file: string, signal?: AbortSignal) {
  const response = await (signal ? fetch(url, { signal }) : fetch(url));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    throw new Error("Expected a PNG image");
  }
  writeAtomic(file, bytes);
}

async function downloadImage(url: string, id: string, file: string) {
  if (!/^[a-zA-Z0-9-]+$/.test(id) || new URL(url).origin !== "https://media.valorant-api.com") {
    throw new Error("Invalid public game asset in catalog");
  }
  await downloadPng(url, file);
}

export function readTeamLogos(): TeamLogoEntry[] {
  return (JSON.parse(readFileSync(TEAM_LOGOS_PATH, "utf8")) as { teams: TeamLogoEntry[] }).teams;
}

/**
 * How long one logo may take, how long all of them together may take, and how many are fetched at once. A stuck host
 * costs seconds, not minutes, and the logos install alongside the game art, so they never hold it up.
 */
const LOGO_TIMEOUT_MS = 15_000;
const LOGO_TOTAL_MS = 45_000;
const LOGO_CONCURRENCY = 6;

// Every logo on the committed list, once, at setup (D-039). Like the game art, it takes no game or team from the
// match data, so the downloads say nothing about which games the coach has. A logo that fails, or is not answered
// within the timeout, is listed and skipped, and a logo installed by an earlier run is removed, so the team shows its
// initials and not an out-of-date picture. The app reads the folder itself (`installedLogos.ts`), so no index is kept.
export async function installTeamLogos(
  directory: string,
  teams: readonly TeamLogoEntry[],
  { timeoutMs = LOGO_TIMEOUT_MS, totalMs = LOGO_TOTAL_MS, concurrency = LOGO_CONCURRENCY }:
    { timeoutMs?: number; totalMs?: number; concurrency?: number } = {},
) {
  const failed: (string | undefined)[] = [];
  const allowed = AbortSignal.timeout(totalMs);
  let next = 0;
  async function install(index: number) {
    const team = teams[index];
    const path = `team-logo/${team.vlrTeamId}.png`;
    const validId = Number.isInteger(team.vlrTeamId) && team.vlrTeamId > 0;
    try {
      if (!validId || new URL(team.logoUrl).origin !== TEAM_LOGO_ORIGIN) {
        throw new Error("Invalid team logo in team-logos.json");
      }
      // Once the time for all logos is spent, the rest are skipped without asking the host.
      allowed.throwIfAborted();
      await downloadPng(team.logoUrl, join(directory, path), AbortSignal.any([AbortSignal.timeout(timeoutMs), allowed]));
    } catch (error) {
      failed[index] = `${team.name} (${path})`;
      console.warn(`Skipping ${team.name}'s logo: ${error instanceof Error ? error.message : String(error)}`);
      // A logo is optional: a folder that can't be written to is reported, never a reason to stop the rest of setup.
      try {
        if (validId) rmSync(join(directory, path), { force: true });
      } catch (removeError) {
        console.warn(`Could not remove ${team.name}'s old logo (${path}), so it may be out of date: ${
          removeError instanceof Error ? removeError.message : String(removeError)}`);
      }
    }
  }
  async function worker() {
    while (next < teams.length) await install(next++);
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, teams.length) }, worker));
  const failures = failed.filter((entry): entry is string => entry !== undefined);
  console.log(
    `Team logos: ${teams.length - failures.length} installed, ${failures.length} failed${failures.length ? ": " + failures.join(", ") : ""}.`,
  );
}

// Setup uses only the complete public responses. It takes no game, map or roster input.
export async function installAssets(
  directory: string, rawMaps: RawMap[], rawAgents: RawAgent[], date: string, rawWeapons: RawWeapon[] = [],
) {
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
    // The gun's kill-feed picture: a flat side view, as the Economy rows show it.
    ...rawWeapons.map(weapon => ({ folder: "weapon", id: weapon.uuid, url: weapon.killStreamIcon })),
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
      weapons: rawWeapons.map(weapon => ({ id: weapon.uuid, name: weapon.displayName })),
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
  const assets = process.argv.includes("--assets");
  // Logos come from their own host and install alongside the game art: a slow logo host never delays the art, and the
  // logos still install when VALORANT API can't be reached.
  const logos = assets ? installTeamLogos(ASSETS_DIRECTORY, readTeamLogos()) : undefined;
  try {
    await fetchAndInstall(assets);
  } finally {
    await logos;
  }
}

async function fetchAndInstall(assets: boolean) {
  const [rawMaps, rawAgents] = await Promise.all([
    fetchData<RawMap[]>(MAPS_URL),
    fetchData<RawAgent[]>(AGENTS_URL),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const files = committedFiles(rawMaps, rawAgents, today);
  if (assets) {
    // Setup never changes a committed file. The app takes ability names from the art it installs and the data service
    // from these files, so after a game update renames one, the two differ until someone refreshes the files.
    for (const [path] of files.filter(([path, fresh]) => isOutdated(path, fresh))) {
      console.warn(`${basename(path)} is out of date. To refresh it, run node src/map/fetch-map-metadata.ts in web/.`);
    }
    // Gun pictures are optional: without them the app names the gun, so a failure never stops the rest of the art.
    const rawWeapons = await fetchData<RawWeapon[]>(WEAPONS_URL).catch((error: unknown) => {
      console.warn(`Skipping gun pictures: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });
    await installAssets(ASSETS_DIRECTORY, rawMaps, rawAgents, today, rawWeapons);
    return;
  }
  for (const [path, fresh] of files) {
    if (isOutdated(path, fresh)) {
      writeFileSync(path, JSON.stringify(fresh, null, 2) + "\n");
      console.log(`wrote src/map/data/${basename(path)}`);
    } else {
      console.log(`${basename(path)} is already up to date; left untouched.`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
