// Konva draws an image by scaling it in one step, which is blurry or jagged when a 1024 px portrait becomes a 36 px
// disc. Tokens keep a constant on-screen size, so each icon is scaled once to exactly the device pixels it needs
// (halving step by step) and clipped to its circle; Konva then draws it 1:1.

const cache = new WeakMap<CanvasImageSource, Map<string, HTMLCanvasElement>>();

function newCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  return [canvas, canvas.getContext("2d")];
}

/** The image scaled to `cssSize` x `cssSize` CSS pixels at `ratio` device pixels per CSS pixel, as a circle. */
export function rasterizeIcon(
  image: HTMLImageElement,
  cssSize: number,
  ratio: number,
  options: { circle?: boolean } = {},
): HTMLCanvasElement {
  const target = Math.max(1, Math.round(cssSize * ratio));
  const key = `${target}:${options.circle ? "c" : "s"}`;
  const perImage = cache.get(image) ?? new Map<string, HTMLCanvasElement>();
  cache.set(image, perImage);
  const hit = perImage.get(key);
  if (hit) return hit;

  // Halve until the next halving would go below the target, then do the final draw.
  let source: CanvasImageSource = image;
  let width = image.naturalWidth || image.width || target;
  let height = image.naturalHeight || image.height || target;
  const side = Math.min(width, height);
  while (side > 0 && width / 2 >= target && height / 2 >= target) {
    width = Math.max(target, Math.floor(width / 2));
    height = Math.max(target, Math.floor(height / 2));
    const [step, context] = newCanvas(Math.max(width, height));
    if (!context) break;
    step.width = width;
    step.height = height;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, width, height);
    source = step;
  }

  const [out, context] = newCanvas(target);
  if (context) {
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    if (options.circle) {
      context.beginPath();
      context.arc(target / 2, target / 2, target / 2, 0, Math.PI * 2);
      context.clip();
    }
    context.drawImage(source, 0, 0, width, height, 0, 0, target, target);
  }
  perImage.set(key, out);
  return out;
}
