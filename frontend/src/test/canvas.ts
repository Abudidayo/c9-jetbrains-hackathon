// jsdom has no canvas. Konva needs a 2D context to exist, not to draw: this one accepts every call and every
// property, measures text as 6 px per character, and reports a fully transparent pixel for every hit test.
const noop = () => undefined;

function createFakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const state: Record<string, unknown> = {};
  const overrides: Record<string, unknown> = {
    canvas,
    measureText: (text: string) => ({
      width: String(text).length * 6,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => ({}),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
  };
  return new Proxy(state, {
    get: (target, key: string) => (key in overrides ? overrides[key] : key in target ? target[key] : noop),
    set: (target, key: string, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function installFakeCanvas() {
  const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

  HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement) {
    let context = contexts.get(this);
    if (!context) {
      context = createFakeContext(this);
      contexts.set(this, context);
    }
    return context;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;

  HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,AAAA";
}

if (typeof HTMLCanvasElement !== "undefined") installFakeCanvas();
