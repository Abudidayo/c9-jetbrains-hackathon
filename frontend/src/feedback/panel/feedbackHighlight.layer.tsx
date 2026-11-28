import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { FeedbackHighlight } from "./FeedbackHighlight";

/**
 * The selected feedback observation on the map (C9-21). Sits just above playback so the rings frame the events the
 * playback layer draws; it takes no pointer input, so it has no hit canvas.
 */
const feedbackHighlightLayer: BoardLayerDefinition = {
  id: "feedback-highlight",
  order: LAYER_ORDER.playback + 50,
  Component: FeedbackHighlight,
  listening: false,
};

export default feedbackHighlightLayer;
