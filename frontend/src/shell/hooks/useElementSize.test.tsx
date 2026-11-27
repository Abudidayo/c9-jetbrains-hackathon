import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useElementSize } from "./useElementSize";

type Callback = (entries: { contentRect: { width: number; height: number } }[]) => void;
let callback: Callback | null = null;
const disconnect = vi.fn();

beforeEach(() => {
  callback = null;
  disconnect.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: Callback) {
        callback = cb;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Probe() {
  const { ref, width, height } = useElementSize<HTMLDivElement>();
  return (
    <div ref={ref} data-testid="probe">
      {width}x{height}
    </div>
  );
}

const resize = (width: number, height: number) =>
  act(() => {
    callback?.([{ contentRect: { width, height } }]);
  });

describe("useElementSize", () => {
  it("is 0 x 0 until the first measurement, then follows the element in whole pixels", () => {
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveTextContent("0x0");
    resize(1024.7, 640.2);
    expect(screen.getByTestId("probe")).toHaveTextContent("1024x640");
    resize(800, 600);
    expect(screen.getByTestId("probe")).toHaveTextContent("800x600");
  });

  it("stops observing on unmount", () => {
    const { unmount } = render(<Probe />);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
