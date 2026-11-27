import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { PlaybackLayer } from "./PlaybackLayer";

/** Player dots, trails and the round's events on the map (C9-18). Takes no pointer input, so it has no hit canvas. */
const playbackLayer: BoardLayerDefinition = {
  id: "playback",
  order: LAYER_ORDER.playback,
  Component: PlaybackLayer,
  listening: false,
};

export default playbackLayer;
