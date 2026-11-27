import { act, render } from "@testing-library/react";
import type Konva from "konva";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sample from "@fixtures/match-timeline.sample.json";
import { BoardStage } from "@/board/stage/BoardStage";
import { getStageForExport } from "@/board/stage/exportStage";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { playbackClock } from "../clock/playbackClock";
import { getRoundIndex, playerStateAt } from "../engine";
import { clearIconCache } from "./agentIcons";
import { initialsOf } from "./initials";
import playbackLayer from "./playback.layer";
import { SIDE_COLORS } from "./sideColors";

const fixture = sample as unknown as MatchTimeline;
const state = () => useAppStore.getState();
const repeat = <T,>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

/** The ring (stroke width 3) circles of the player dots, in roster order, with whether they are drawn. */
function rings(): { color: string; visible: boolean; x: number; y: number }[] {
  const stage = getStageForExport()!;
  const layer = stage.getLayers().find((l) => l.getAttr("boardLayerId") === "playback")!;
  return layer
    .find<Konva.Circle>("Circle")
    .filter((c) => c.strokeWidth() === 3)
    .map((c) => {
      const outer = c.getParent()!.getParent()!.getParent()! as Konva.Group; // the dot's positioned group
      const color = c.stroke() as string;
      const position: { x: number; y: number } = outer.position();
      return { color, visible: c.isVisible() as boolean, x: position.x, y: position.y };
    });
}

function mount() {
  return render(<BoardStage width={900} height={500} layers={[playbackLayer]} />);
}

beforeEach(() => {
  clearIconCache();
  playbackClock.pause();
  useAppStore.setState(useAppStore.getInitialState(), true);
  state().setMatch(fixture);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("playback layer", () => {
  it("draws a dot per player, coloured by side in this round, and moves it with the clock", () => {
    mount();
    act(() => state().seek(0, 1000));
    const first = rings();
    expect(first).toHaveLength(10);
    expect(first.every((r) => r.visible)).toBe(true);
    // Round 1: Team Alpha attacks. Roster order is alpha x5 then beta x5.
    expect(first.map((r) => r.color)).toEqual([
      ...repeat(5, SIDE_COLORS.attacker),
      ...repeat(5, SIDE_COLORS.defender),
    ]);
    act(() => state().seek(0, 30_000));
    const later = rings();
    expect(later[0]!.x !== first[0]!.x || later[0]!.y !== first[0]!.y).toBe(true);
  });

  it("the same team changes colour when its side changes", () => {
    const swapped: MatchTimeline = {
      ...fixture,
      rounds: fixture.rounds.map((r, i) => (i === 1 ? { ...r, attacking_team_id: "team_beta" } : r)),
    };
    act(() => state().setMatch(swapped));
    mount();
    act(() => state().seek(1, 1000));
    expect(rings().map((r) => r.color)).toEqual([
      ...repeat(5, SIDE_COLORS.defender),
      ...repeat(5, SIDE_COLORS.attacker),
    ]);
  });

  it("hides a dead player's dot after the X has faded, and an unknown player gets the hollow marker, not a live dot", () => {
    mount();
    // Round 1: player_b2 is killed at 33 s. Roster index 6 (alpha x5, then b1, b2).
    const round = getRoundIndex(fixture, 0)!;
    expect(playerStateAt(round, "player_b2", 40_000).status).toBe("dead");
    act(() => state().seek(0, 60_000)); // 27 s after the death: faded away
    expect(rings()[6]!.visible).toBe(false);

    // Round 2: player_a5 has a 12 s gap. Inside it the live ring is hidden.
    const r2 = fixture.rounds[1]!;
    const t = r2.tracks.find((tr) => tr.player_id === "player_a5")!;
    const gapAt = t.t_ms.findIndex((v, i) => i > 0 && v - t.t_ms[i - 1]! > 1000);
    act(() => state().seek(1, t.t_ms[gapAt - 1]! + 6000));
    expect(rings()[4]!.visible).toBe(false);
    const layer = getStageForExport()!
      .getLayers()
      .find((l) => l.getAttr("boardLayerId") === "playback")!;
    const question = layer.find<Konva.Text>("Text").filter((n) => n.text() === "?");
    expect(question.some((n) => n.isVisible())).toBe(true);
  });

  it("hides a team's players when the team is toggled off", () => {
    mount();
    act(() => state().seek(0, 1000));
    act(() => state().setTeamVisible("team_beta", false));
    expect(rings().map((r) => r.visible)).toEqual([...repeat(5, true), ...repeat(5, false)]);
  });

  it("shows a cast at the caster's position only when it has one; a cast without a position is not on the map", () => {
    mount();
    const layer = () =>
      getStageForExport()!
        .getLayers()
        .find((l) => l.getAttr("boardLayerId") === "playback")!;
    const castTexts = () =>
      layer()
        .find<Konva.Text>("Text")
        .map((n) => n.text())
        .filter((text) => text.endsWith("cast from here") || text.includes("position unavailable"));
    act(() => state().seek(2, 18_000)); // a cast with a position at 17 s in round 3
    expect(castTexts().some((text) => text.includes("ZERO/point"))).toBe(true);
    expect(castTexts().every((text) => text.endsWith("cast from here"))).toBe(true);
    act(() => state().seek(2, 41_500)); // the null-position cast at 41 s
    expect(castTexts().some((text) => text.includes("Trailblazer"))).toBe(false);
    expect(castTexts().some((text) => text.includes("unavailable"))).toBe(false);
  });

  /** Records every `img.src` set while the callback runs. */
  function trackImages(): string[] {
    const images: string[] = [];
    const RealImage = globalThis.Image;
    vi.stubGlobal(
      "Image",
      class extends RealImage {
        constructor() {
          super();
          const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
          Object.defineProperty(this, "src", {
            configurable: true,
            set: (value: string) => {
              images.push(value);
              desc.set!.call(this, value);
            },
            get: (): string => desc.get!.call(this) as string,
          });
        }
      },
    );
    return images;
  }

  it("requests agent icons from the Riot media host when art is on (control for the next test)", () => {
    const images = trackImages();
    mount();
    act(() => state().seek(0, 1000));
    expect(images.some((src) => src.startsWith("https://media.valorant-api.com/agents/"))).toBe(true);
  });

  it("makes no image request and draws initials when Riot art is off", () => {
    vi.stubEnv("VITE_MAP_IMAGES", "off");
    const images = trackImages();
    mount();
    act(() => state().seek(0, 1000));
    const layer = getStageForExport()!
      .getLayers()
      .find((l) => l.getAttr("boardLayerId") === "playback")!;
    const texts = layer.find<Konva.Text>("Text").map((n) => n.text());
    expect(texts).toContain("OM"); // Omen
    expect(texts).toContain("KO"); // KAY/O
    expect(images).toEqual([]);
  });

  it("renders nothing without a match", () => {
    act(() => state().clearMatch());
    mount();
    expect(rings()).toHaveLength(0);
  });
});

describe("initialsOf", () => {
  it.each([
    ["Omen", "OM"],
    ["KAY/O", "KO"],
    ["player_a1", "PA"],
    ["Sova", "SO"],
    ["", "?"],
    ["x", "X"],
  ])("%s -> %s", (name, expected) => expect(initialsOf(name)).toBe(expected));
});
