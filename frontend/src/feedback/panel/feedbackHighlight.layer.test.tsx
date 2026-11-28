import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type Konva from "konva";
import { BoardStage } from "@/board/stage/BoardStage";
import { stagePixelsPerGameUnit } from "@/board/stage/boardView";
import { getStageForExport } from "@/board/stage/exportStage";
import { BOARD_LAYER_ATTR, LAYER_ORDER } from "@/board/stage/layerTypes";
import selectTool from "@/board/stage/select.tool";
import { getMapById } from "@/maps";
import { playbackClock } from "@/playback/clock/playbackClock";
import { useAppStore } from "@/store";
import feedbackHighlightLayer from "./feedbackHighlight.layer";
import { resetFeedbackUi, useFeedbackUi } from "./panelStore";
import { sampleMatch, sampleReport } from "./testSupport";

const state = () => useAppStore.getState();
const layerNode = () =>
  getStageForExport()!
    .getLayers()
    .find((layer) => layer.getAttr(BOARD_LAYER_ATTR) === "feedback-highlight")!;
const circles = () => layerNode().find<Konva.Circle>("Circle");
/** The ring outlines: radius 19 screen pixels, drawn as a dark outline and a coloured stroke each. */
const rings = () => circles().filter((c) => c.radius() === 19 && c.stroke() === "#8cc4ff");

const observation = (kind: string) => sampleReport().observations.find((o) => o.kind === kind)!;

function mount() {
  render(<BoardStage width={900} height={600} layers={[feedbackHighlightLayer]} tools={[selectTool]} />);
}

beforeEach(() => {
  playbackClock.pause();
  useAppStore.setState(useAppStore.getInitialState(), true);
  resetFeedbackUi();
  state().setMatch(sampleMatch);
});

describe("the feedback highlight layer", () => {
  it("registers just above playback and takes no pointer input", () => {
    expect(feedbackHighlightLayer).toMatchObject({
      id: "feedback-highlight",
      order: 350,
      listening: false,
    });
    expect(feedbackHighlightLayer.order).toBeGreaterThan(LAYER_ORDER.playback);
    expect(feedbackHighlightLayer.order).toBeLessThan(LAYER_ORDER.tokens);
  });

  it("draws nothing with no card selected", () => {
    mount();
    expect(circles()).toHaveLength(0);
  });

  it("rings the moments of the round on screen and follows the round", () => {
    mount();
    act(() => useFeedbackUi.getState().select(observation("opening_utility_order").id));
    expect(rings()).toHaveLength(3);

    act(() => state().goToRound(1));
    expect(rings()).toHaveLength(3);

    act(() => state().goToRound(2)); // a round the observation does not include
    expect(circles()).toHaveLength(0);

    act(() => useFeedbackUi.getState().select(null));
    act(() => state().goToRound(0));
    expect(circles()).toHaveLength(0);
  });

  it("keeps the rings the same size on screen at every zoom", () => {
    mount();
    act(() => useFeedbackUi.getState().select(observation("opening_utility_order").id));
    const anchors = () => rings().map((c) => c.getParent()!.scaleX() * state().view.scale);
    expect(anchors().every((s) => Math.abs(s - 1) < 1e-9)).toBe(true);
    act(() => state().zoomBy(2));
    expect(anchors().every((s) => Math.abs(s - 1) < 1e-9)).toBe(true);
  });

  it("draws a faint circle of the grouping radius for a cast-area observation, with a constant stroke", () => {
    mount();
    act(() => useFeedbackUi.getState().select(observation("opening_cast_area").id));
    const area = circles().find((c) => c.radius() > 19)!;
    const map = getMapById(sampleMatch.match.map.id!)!;
    expect(area.radius()).toBeCloseTo(600 * stagePixelsPerGameUnit(map), 6);
    expect(area.strokeScaleEnabled()).toBe(false);
    expect(area.listening()).toBe(false);
    // Round 2 has no Spycam cast in this observation: the area stays, the rings are gone.
    act(() => state().goToRound(1));
    expect(rings()).toHaveLength(0);
    expect(circles().some((c) => c.radius() > 19)).toBe(true);
  });
});
