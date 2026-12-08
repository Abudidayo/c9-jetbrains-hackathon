import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMapImage } from "./useMapImage";

class FakeImage {
  static instances: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  constructor() {
    FakeImage.instances.push(this);
  }
}

// Invented local image URLs for the loader's cache and error paths.
const mapAt = (index: number) => `/game-assets/invented-map-${index}.png`;

describe("useMapImage", () => {
  beforeEach(() => {
    FakeImage.instances = [];
    vi.stubGlobal("Image", FakeImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("requests the supplied local image when mounted", () => {
    expect(FakeImage.instances).toHaveLength(0);
    const map = mapAt(0);
    const { result } = renderHook(() => useMapImage(map));
    expect(result.current).toEqual({ image: null, status: "loading" });
    expect(FakeImage.instances).toHaveLength(1);
    const [image] = FakeImage.instances;
    expect(image?.src).toBe(map);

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
    expect(FakeImage.instances[1]?.src).toBe(b);
  });

  it("makes no request and reports failed when there is no map", () => {
    const { result } = renderHook(() => useMapImage(undefined));
    expect(result.current).toEqual({ image: null, status: "failed" });
    expect(FakeImage.instances).toHaveLength(0);
  });
});
