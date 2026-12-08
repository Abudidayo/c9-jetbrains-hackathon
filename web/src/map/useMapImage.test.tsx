import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import snapshot from "./data/map-metadata.json";
import { useMapImage } from "./useMapImage";
import type { MapInfo } from "./types";

class FakeImage {
  static instances: FakeImage[] = [];
  crossOrigin: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  constructor() {
    FakeImage.instances.push(this);
  }
}

function mapAt(index: number): MapInfo {
  const map = snapshot.maps[index];
  if (!map) throw new Error("not enough maps");
  return map;
}

describe("useMapImage", () => {
  beforeEach(() => {
    FakeImage.instances = [];
    vi.stubGlobal("Image", FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("requests nothing until the hook is used, then loads with crossOrigin anonymous", () => {
    expect(FakeImage.instances).toHaveLength(0);
    const map = mapAt(0);
    const { result } = renderHook(() => useMapImage(map));
    expect(result.current).toEqual({ image: null, status: "loading" });
    expect(FakeImage.instances).toHaveLength(1);
    const [image] = FakeImage.instances;
    expect(image?.crossOrigin).toBe("anonymous");
    expect(image?.src).toBe(map.imageUrl);
    // crossOrigin is set before src, or the browser would fetch the image without CORS.
    expect(Object.keys(image ?? {}).indexOf("crossOrigin")).toBeLessThan(
      Object.keys(image ?? {}).indexOf("src"),
    );

    act(() => image?.onload?.());
    expect(result.current.status).toBe("loaded");
    expect(result.current.image).toBe(image);
  });

  it("reports failed when the image cannot load", () => {
    const map = mapAt(1);
    const { result } = renderHook(() => useMapImage(map));
    act(() => FakeImage.instances[0]?.onerror?.());
    expect(result.current).toEqual({ image: null, status: "failed" });
  });

  it("reuses a loaded image instead of requesting it again", () => {
    const map = mapAt(2);
    const first = renderHook(() => useMapImage(map));
    act(() => FakeImage.instances[0]?.onload?.());
    expect(first.result.current.status).toBe("loaded");
    first.unmount();
    const second = renderHook(() => useMapImage(map));
    expect(second.result.current.status).toBe("loaded");
    expect(FakeImage.instances).toHaveLength(1);
  });

  it("goes back to loading when the map changes", () => {
    const [a, b] = [mapAt(3), mapAt(4)];
    const { result, rerender } = renderHook(({ map }) => useMapImage(map), { initialProps: { map: a } });
    act(() => FakeImage.instances[0]?.onload?.());
    expect(result.current.status).toBe("loaded");
    rerender({ map: b });
    expect(result.current).toEqual({ image: null, status: "loading" });
    expect(FakeImage.instances[1]?.src).toBe(b.imageUrl);
  });

  it("makes no request and reports failed (use the schematic) when images are switched off", () => {
    vi.stubEnv("VITE_MAP_IMAGES", "off");
    const { result } = renderHook(() => useMapImage(mapAt(5)));
    expect(result.current).toEqual({ image: null, status: "failed" });
    expect(FakeImage.instances).toHaveLength(0);
  });

  it("makes no request and reports failed when there is no map", () => {
    const { result } = renderHook(() => useMapImage(undefined));
    expect(result.current).toEqual({ image: null, status: "failed" });
    expect(FakeImage.instances).toHaveLength(0);
  });
});
