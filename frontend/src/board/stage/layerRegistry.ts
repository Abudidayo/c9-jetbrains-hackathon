import type { BoardLayerDefinition } from "./layerTypes";

/**
 * Layers register themselves by adding a file named `*.layer.tsx` anywhere under `src/` with a default export of type
 * `BoardLayerDefinition`. The stage picks them up here and renders each inside its own Konva layer, so two tickets
 * adding layers never edit the same file. The map and the callouts register the same way.
 */
const modules = import.meta.glob<{ default: BoardLayerDefinition }>("/src/**/*.layer.tsx", { eager: true });

/** Sorted by `order`, then id. The first of two layers with the same id wins (the other is reported and dropped). */
export function sortLayers(layers: readonly BoardLayerDefinition[]): BoardLayerDefinition[] {
  const seen = new Set<string>();
  const unique = layers.filter((layer) => {
    if (seen.has(layer.id)) {
      console.warn(`Board layer id "${layer.id}" is registered twice; the second one is ignored.`);
      return false;
    }
    seen.add(layer.id);
    return true;
  });
  return unique.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export const registeredLayers: BoardLayerDefinition[] = sortLayers(
  Object.values(modules).map((m) => m.default),
);
