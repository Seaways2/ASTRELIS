import { coverPalette } from "./atmosphere";
import { loadCorsBitmap, readableCoverUrl } from "./faceFraming";

/**
 * The cover flow's backdrop wash (MediaFlow): two colours taken from the
 * focused cover, painted as two soft radial gradients behind the stage. The
 * cover is the thumbnail the card already shows, read once at 24x24 and
 * remembered per address, so paging back and forth costs nothing.
 */
export type CoverWash = readonly [string, string];

const WASH_SIDE = 24;
const MAX_WASHES = 256;
/** null: read, but no usable colour (or not readable); the wash falls back to the accent. */
const washes = new Map<string, CoverWash | null>();

function remember(key: string, wash: CoverWash | null) {
  washes.delete(key);
  washes.set(key, wash);
  while (washes.size > MAX_WASHES) {
    const oldest = washes.keys().next().value;
    if (oldest === undefined) break;
    washes.delete(oldest);
  }
}

/** Two wash colours from RGBA pixels, or null when the cover is grey, black or white throughout. */
export function washFromPixels(pixels: ArrayLike<number>): CoverWash | null {
  const [first, second] = coverPalette(pixels, "");
  if (!first) return null;
  return [first, second || first];
}

/**
 * Shows `wash` (null: the accent) on the hidden one of the two layers in
 * `layers` and swaps which one is shown, so the CSS cross-fades them (an
 * opacity transition the compositor runs; the gradients are painted once per
 * change, never per frame). The same colours again change nothing.
 */
export function showCoverWash(layers: HTMLElement, wash: CoverWash | null) {
  const [first, second] = Array.from(layers.children) as HTMLElement[];
  if (!first || !second) return;
  const key = wash ? wash.join("|") : "accent";
  if (layers.dataset.wash === key) return;
  layers.dataset.wash = key;
  const front = layers.dataset.front === "1" ? second : first;
  const back = front === first ? second : first;
  if (wash) {
    back.style.setProperty("--wash-a", wash[0]);
    back.style.setProperty("--wash-b", wash[1]);
  } else {
    back.style.removeProperty("--wash-a");
    back.style.removeProperty("--wash-b");
  }
  back.classList.add("shown");
  front.classList.remove("shown");
  layers.dataset.front = back === second ? "1" : "0";
}

function pixelsOf(source: CanvasImageSource): Uint8ClampedArray | null {
  try {
    const canvas = new OffscreenCanvas(WASH_SIDE, WASH_SIDE);
    // CPU-backed: one small readback per cover, never a GPU readback.
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(source, 0, 0, WASH_SIDE, WASH_SIDE);
    return context.getImageData(0, 0, WASH_SIDE, WASH_SIDE).data;
  } catch {
    // A cross-origin <img> taints the canvas: getImageData throws.
    return null;
  }
}

/**
 * The wash for the cover an <img> shows. undefined: not loaded yet, ask again
 * on its load event; null for a broken cover. Media-centre thumbnails are same-origin blobs and read
 * straight from the <img>; an online cover is read from a CORS copy, only on
 * hosts that send Access-Control-Allow-Origin (faceFraming.readableCoverUrl);
 * others (QQ's y.gtimg.cn) get null and the accent wash.
 */
export async function sampleCoverWash(image: HTMLImageElement): Promise<CoverWash | null | undefined> {
  const key = image.currentSrc || image.getAttribute("src") || "";
  if (!key) return undefined;
  if (washes.has(key)) return washes.get(key) ?? null;
  if (!image.complete) return undefined;
  let pixels = image.naturalWidth ? pixelsOf(image) : null;
  if (!pixels && readableCoverUrl(key)) {
    try {
      const bitmap = await loadCorsBitmap(key);
      try { pixels = pixelsOf(bitmap); } finally { bitmap.close(); }
    } catch { /* Unreadable after all: the accent wash. */ }
  }
  // Complete with no pixels: the cover is broken. The accent, not remembered,
  // so a later fallback address (or a retry) is read afresh.
  if (!pixels && !image.naturalWidth) return null;
  const wash = pixels ? washFromPixels(pixels) : null;
  remember(key, wash);
  return wash;
}
