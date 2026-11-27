// Map and agent metadata, game-to-map coordinate conversion, orientation, callouts and the schematic fallback.
// The only place in the app that converts game coordinates to map pixels. See frontend/README.md ("Maps").
export {
  getAbility,
  getAgentById,
  getAgentByName,
  getMapById,
  getMapByName,
  getSnapshotSource,
  listAgents,
  listMaps,
} from "./catalog";
export { calloutDisplayName, nearestCallout } from "./callouts";
export type { NearestCallout } from "./callouts";
export { gameToNormalized, gameToPixel, normalizedToGame, pixelToGame } from "./coordinates";
export { getMapImageUrl, mapImagesEnabled } from "./mapImages";
export { getOrientation, rotateNormalized } from "./orientation";
export type { Orientation, Rotation, Side } from "./orientation";
export { getSchematic } from "./schematic";
export type { GameBounds, Schematic, SchematicPoint } from "./schematic";
export { ABILITY_SLOTS } from "./types";
export type {
  Ability,
  AbilitySlot,
  AgentInfo,
  Callout,
  GamePoint,
  ImageSize,
  MapInfo,
  NormalizedPoint,
  PixelPoint,
} from "./types";
export { useMapImage } from "./useMapImage";
export type { MapImageState, MapImageStatus } from "./useMapImage";
