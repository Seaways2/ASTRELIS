import { type RefObject, useEffect, useRef, useState } from "react";

/**
 * Face-aware framing for covers shown cropped (object-fit: cover) in the
 * mosaics. The desktop player finds the faces once per cover, on this machine
 * (electron/ipc/faceDetectIpc.ts, Windows.Media.FaceAnalysis; Chromium's own
 * FaceDetector no longer starts on Windows since Electron 41). The crop then keeps them in view at any
 * tile shape. Without it, for a cover the page may not read (a CDN that
 * sends no CORS header), or a cover without faces, nothing changes.
 */

/** A box in fractions (0-1) of the image. */
export type FaceBox = { left: number; top: number; right: number; bottom: number };
/** All the faces that matter, and the biggest one for when they do not fit together. */
export type FaceFraming = { all: FaceBox; main: FaceBox };

type DetectedFace = { boundingBox: { x: number; y: number; width: number; height: number } };

// Faces under this share of the image width are crowd or background (a concert audience).
const MIN_FACE_WIDTH = .04;
// A face under this share of the biggest face's area is not one the crop has to keep.
const MIN_FACE_AREA = .25;

/** The faces worth keeping, from the detector's pixel boxes; null when there are none. */
export function faceFramingFrom(faces: readonly DetectedFace[], width: number, height: number): FaceFraming | null {
  if (!(width > 0) || !(height > 0)) return null;
  const boxes = faces.map(({ boundingBox: box }) => ({
    left: Math.max(0, box.x / width), top: Math.max(0, box.y / height),
    right: Math.min(1, (box.x + box.width) / width), bottom: Math.min(1, (box.y + box.height) / height)
  })).filter(box => box.right - box.left >= MIN_FACE_WIDTH && box.bottom > box.top);
  if (!boxes.length) return null;
  const area = (box: FaceBox) => (box.right - box.left) * (box.bottom - box.top);
  const main = boxes.reduce((best, box) => area(box) > area(best) ? box : best);
  const kept = boxes.filter(box => area(box) >= area(main) * MIN_FACE_AREA);
  const all = {
    left: Math.min(...kept.map(box => box.left)), top: Math.min(...kept.map(box => box.top)),
    right: Math.max(...kept.map(box => box.right)), bottom: Math.max(...kept.map(box => box.bottom))
  };
  return { all, main };
}

/** A window start (fraction of the image) as the object-position percentage. */
const toPosition = (window: number, visible: number) => Math.max(0, Math.min(1, window / (1 - visible))) * 100;

/**
 * Where along one axis the shown window starts, as the object-position
 * percentage, or null when the faces [start, end] do not fit at all.
 * `visible` is the share of the image the box shows on this axis; `before`
 * and `after` widen the faces (hair above, chin and shoulders below). The
 * padded faces sit in the middle of the window; when the padding does not
 * fit, the window still keeps every face whole and the padding gives way.
 */
function axisPosition(start: number, end: number, visible: number, before: number, after: number): number | null {
  if (end - start > visible) return null;
  const size = end - start;
  const from = start - size * before, to = end + size * after;
  const window = Math.max(end - visible, Math.min(start, (from + to) / 2 - visible / 2));
  return toPosition(window, visible);
}

/**
 * The object-position (percentages) that keeps the faces in a box of
 * `boxRatio` (width / height) showing an image of `imageRatio` with
 * object-fit: cover. All the faces if they fit, else the biggest; null when
 * nothing is cropped or no face fits at all (the caller keeps its own framing).
 */
export function faceObjectPosition(framing: FaceFraming, imageRatio: number, boxRatio: number): { x: number; y: number } | null {
  if (!(imageRatio > 0) || !(boxRatio > 0)) return null;
  const visibleX = imageRatio > boxRatio ? boxRatio / imageRatio : 1;
  const visibleY = imageRatio < boxRatio ? imageRatio / boxRatio : 1;
  const axis = (pick: (box: FaceBox) => [number, number], visible: number, before: number, after: number) => {
    if (visible >= .999) return null;
    for (const box of [framing.all, framing.main]) {
      const [start, end] = pick(box);
      const position = axisPosition(start, end, visible, before, after);
      if (position !== null) return position;
    }
    // Even the biggest face is bigger than the window: keep its start (forehead and eyes).
    const [start] = pick(framing.main);
    return toPosition(Math.max(0, start - .02), visible);
  };
  const x = axis(box => [box.left, box.right], visibleX, .15, .15);
  const y = axis(box => [box.top, box.bottom], visibleY, .45, .2);
  if (x === null && y === null) return null;
  return { x: x ?? 50, y: y ?? 50 };
}

/** Covers are read at most this large: enough for a face of MIN_FACE_WIDTH. */
const MAX_SIDE = 640;
/** This system finds no faces at all: not asked again for the rest of the run. */
let unavailable = false;
const canDetect = () => !unavailable && typeof window.desktop?.detectFaces === "function";

/** One byte per pixel (Rec. 601 luma) from RGBA. */
export function toGray(rgba: Uint8ClampedArray): Uint8Array {
  const gray = new Uint8Array(rgba.length / 4);
  for (let index = 0, from = 0; index < gray.length; index += 1, from += 4)
    gray[index] = (rgba[from] * 77 + rgba[from + 1] * 150 + rgba[from + 2] * 29) >> 8;
  return gray;
}

/** The faces in a cover's own pixels. */
async function detectFaces(bitmap: ImageBitmap): Promise<DetectedFace[]> {
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(bitmap, 0, 0, width, height);
  const faces = await window.desktop!.detectFaces!(toGray(context.getImageData(0, 0, width, height).data), width, height);
  if (!faces) { unavailable = true; return []; }
  const x = bitmap.width / width, y = bitmap.height / height;
  return faces.map(face => ({ boundingBox: { x: face.x * x, y: face.y * y, width: face.width * x, height: face.height * y } }));
}

// One result per cover for this run (null: looked, no face or unreadable).
const MAX_REMEMBERED = 4096;
const framings = new Map<string, FaceFraming | null>();
function remember(key: string, framing: FaceFraming | null) {
  framings.delete(key);
  framings.set(key, framing);
  while (framings.size > MAX_REMEMBERED) {
    const oldest = framings.keys().next().value;
    if (oldest === undefined) break;
    framings.delete(oldest);
  }
}
export const knownFaceFraming = (key: string) => framings.get(key);
/**
 * A cover replaced under the same address (a new artwork for a local file):
 * look again. A job already queued or running for it may read the old
 * pixels, so its result is not kept, and the next request starts a new job.
 */
export const forgetFaceFraming = (key: string) => {
  framings.delete(key);
  const job = jobs.get(key);
  if (job) { job.stale = true; jobs.delete(key); }
};

/** The image could not be read this time (not loaded yet, replaced, its tile gone). */
export class FaceImageNotReady extends Error {}

type Done = (framing: FaceFraming | null) => void;
// Each tile waiting for a cover brings its own way to read it (the media centre reads
// the tile's own <img>), so a tile that has left never decides for the others.
type Job = { key: string; waiting: Map<Done, () => Promise<ImageBitmap>>; attempts: number; stale?: boolean };
// A cover none of whose tiles could be read yet is tried again this many times (each after an idle slot).
const MAX_ATTEMPTS = 3;
const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = false;

const idle = () => new Promise<void>(resolve => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 1000 });
  else window.setTimeout(resolve, 0);
});

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift()!;
      const forget = () => { if (jobs.get(job.key) === job) jobs.delete(job.key); };
      await idle();
      // Checked after the idle wait, which is when tiles leave and covers get replaced.
      // Every card that asked has gone (paged or panned past): skip it, a later mount asks again.
      if (!job.waiting.size) { forget(); continue; }
      // Its cover was replaced while it waited: the tiles have asked again for the new one.
      if (job.stale) { job.waiting.forEach((_, done) => done(null)); continue; }
      let framing: FaceFraming | null = null, ready = false;
      let bitmap: ImageBitmap | undefined;
      if (!canDetect()) ready = true;
      else try {
        // The newest tile first: the oldest is the likeliest to have left or be reloading.
        for (const load of [...job.waiting.values()].reverse()) {
          try { bitmap = await load(); ready = true; break; }
          catch (error) {
            // A cover that will not load or may not be read (no CORS) has no faces for this run.
            if (!(error instanceof FaceImageNotReady)) { ready = true; break; }
          }
        }
        if (bitmap) {
          try { framing = faceFramingFrom(await detectFaces(bitmap), bitmap.width, bitmap.height); }
          catch { /* No faces known: the cover keeps its own framing. */ }
        }
      } finally { bitmap?.close(); }
      // No waiting tile could be read yet (all reloading a sharper thumbnail): try again later.
      if (!ready && !job.stale && ++job.attempts < MAX_ATTEMPTS && job.waiting.size) { queue.push(job); continue; }
      forget();
      // Kept only when read; a replaced cover's (stale) result goes to nobody's cache.
      if (ready && !job.stale) remember(job.key, framing);
      job.waiting.forEach((_, done) => done(ready && !job.stale ? framing : null));
    }
  } finally { running = false; }
}

/**
 * Faces of the cover `key`, read from the bitmap `load` gives (once per cover
 * and run, one cover at a time, when the page is idle). The returned function
 * withdraws the request; a cover nobody waits for any more is skipped.
 */
export function requestFaceFraming(key: string, load: () => Promise<ImageBitmap>, done: Done): () => void {
  const known = framings.get(key);
  if (known !== undefined) { done(known); return () => undefined; }
  if (!canDetect()) { done(null); return () => undefined; }
  let job = jobs.get(key);
  if (!job) {
    job = { key, waiting: new Map(), attempts: 0 };
    jobs.set(key, job);
    queue.push(job);
  }
  const current = job;
  current.waiting.set(done, load);
  void drain();
  return () => { current.waiting.delete(done); };
}

/** Covers whose CDN lets the page read the pixels (Access-Control-Allow-Origin: *, checked 2026-12-05). */
const READABLE_COVER_HOST = /(^|\.)(music\.126\.net|kugou\.com|kgimg\.com|ytimg\.com|googleusercontent\.com|ggpht\.com)$/i;
export function readableCoverUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && READABLE_COVER_HOST.test(parsed.hostname);
  } catch { return false; }
}

/** An online cover's pixels: the same address the <img> shows, asked for with CORS (no cookies, no referrer). */
export async function loadCorsBitmap(url: string): Promise<ImageBitmap> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.decoding = "async";
  image.src = url;
  await image.decode();
  return createImageBitmap(image);
}

/** A shown <img>'s pixels, when they are same-origin (the media centre's blob thumbnails). */
export async function loadShownBitmap(image: HTMLImageElement | null, source: string): Promise<ImageBitmap> {
  if (!image || !image.complete || !image.naturalWidth || !image.currentSrc) throw new FaceImageNotReady();
  try { return await createImageBitmap(image); }
  catch { throw new FaceImageNotReady(`cover not readable yet: ${source}`); }
}

/**
 * The object-position that keeps the faces of `key` in the box `imageRef`
 * shows, or undefined (no faces found, not cropped, not asked for). Follows
 * the box's shape as it resizes.
 */
export function useFaceObjectPosition(imageRef: RefObject<HTMLImageElement | null>, key: string | undefined, enabled: boolean,
  load: (image: HTMLImageElement | null) => Promise<ImageBitmap>, loadVersion: unknown): string | undefined {
  const [found, setFound] = useState<{ key: string; framing: FaceFraming | null }>();
  const [shape, setShape] = useState<{ image: number; box: number }>();
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!enabled || !key) return;
    const known = framings.get(key);
    if (known !== undefined) { setFound({ key, framing: known }); return; }
    // The local cover is read from the shown <img>: wait until it has loaded.
    const image = imageRef.current;
    if (image && !(image.complete && image.naturalWidth)) {
      let withdraw: (() => void) | undefined;
      const onLoad = () => { withdraw ??= requestFaceFraming(key, () => loadRef.current(imageRef.current), framing => setFound({ key, framing })); };
      image.addEventListener("load", onLoad, { once: true });
      return () => { image.removeEventListener("load", onLoad); withdraw?.(); };
    }
    return requestFaceFraming(key, () => loadRef.current(imageRef.current), framing => setFound({ key, framing }));
  }, [enabled, key, imageRef, loadRef, loadVersion]);

  // Not `found?.key === key`: with no key (face focus off) that is undefined === undefined.
  const framing = key !== undefined && found?.key === key ? found.framing : undefined;
  useEffect(() => {
    const image = imageRef.current;
    if (!enabled || !framing || !image) return;
    const measure = () => {
      const rect = image.getBoundingClientRect();
      if (!image.naturalWidth || !image.naturalHeight || !(rect.width > 0) || !(rect.height > 0)) return;
      // Rounded, so a resize that does not change the shape does not re-render the tile.
      const next = { image: Math.round(image.naturalWidth / image.naturalHeight * 100) / 100, box: Math.round(rect.width / rect.height * 100) / 100 };
      setShape(current => current?.image === next.image && current.box === next.box ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(image);
    image.addEventListener("load", measure);
    return () => { observer.disconnect(); image.removeEventListener("load", measure); };
  }, [enabled, framing, imageRef]);

  if (!enabled || !framing || !shape) return undefined;
  const position = faceObjectPosition(framing, shape.image, shape.box);
  return position ? `${position.x.toFixed(1)}% ${position.y.toFixed(1)}%` : undefined;
}
