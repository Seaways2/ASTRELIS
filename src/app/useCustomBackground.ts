import { useEffect, useMemo, useState } from "react";
import type { BackgroundImageMessage, BackgroundImageRequest, BackgroundImageResult } from "../workers/backgroundImage.worker";
import { backgroundPosition, type BackgroundFraming } from "../utils/backgroundDisplay";
import { faceObjectPosition, requestFaceFraming, type FaceFraming } from "../utils/faceFraming";

/**
 * The custom background as the window shows it: each picture is prepared once
 * per blur and screen size in a worker (scaled to the screen, blurred) and
 * kept as a blob URL, and the crop follows the framing choice. The slideshow
 * and the black-hole lens both use the result, so the lens matches the
 * wallpaper around it.
 */

interface Prepared {
  /** What the window shows: a blob URL of the prepared picture, or the original address. */
  url: string;
  objectUrl?: string;
  /** Width / height of the picture (0: unknown). */
  ratio: number;
  /** Small unblurred copy, for face detection. */
  face?: ImageBitmap;
  /** The worker could not prepare it (error, timeout, superseded): shown as it is and not cached. */
  failed?: boolean;
}

/** The screen the picture is prepared for, in physical and CSS pixels. */
interface ScreenPixels { width: number; height: number; cssWidth: number; cssHeight: number }

// The newest prepared pictures; a rotation through a folder keeps only a few.
const MAX_PREPARED = 4;
// A dropped picture may still be fading out in the slideshow.
const REVOKE_DELAY_MS = 3000;
// How long a new picture waits for its faces before it shows centred.
const FACE_WAIT_MS = 1500;
const BLUR_SETTLE_MS = 250;
const PREPARE_TIMEOUT_MS = 15000;
// A window moved to another screen settles before the picture is prepared again.
const SCREEN_SETTLE_MS = 500;

const screenKey = (target: ScreenPixels) => `${target.width}x${target.height}/${target.cssWidth}x${target.cssHeight}`;
function screenPixels(): ScreenPixels {
  return {
    width: Math.round(screen.width * devicePixelRatio), height: Math.round(screen.height * devicePixelRatio),
    cssWidth: screen.width, cssHeight: screen.height
  };
}

/** A preparation still in progress; a newer request drops it. */
interface Job { id: number; cancelled: boolean }

const prepared = new Map<string, Promise<Prepared>>();
const settled = new Map<string, Prepared>();
const running = new Map<string, Job>();
// The picture on screen and the one fading out are never dropped.
const inUse: string[] = [];
const pictureKey = (url: string, blur: number, target: ScreenPixels) => `${url}|${blur}|${screenKey(target)}`;
function markInUse(key: string) {
  if (inUse.at(-1) === key) return;
  inUse.push(key);
  if (inUse.length > 2) inUse.shift();
}

function forget(key: string) {
  const job = running.get(key);
  if (job) cancelJob(job);
  const entry = settled.get(key);
  prepared.delete(key);
  settled.delete(key);
  if (!entry) return;
  window.setTimeout(() => {
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    entry.face?.close();
  }, REVOKE_DELAY_MS);
}

let worker: Worker | null | undefined;
let nextRequest = 1;
const waiting = new Map<number, (result: BackgroundImageResult) => void>();
const post = (message: BackgroundImageMessage) => worker?.postMessage(message);
function backgroundWorker() {
  if (worker !== undefined) return worker;
  try {
    if (typeof OffscreenCanvas !== "function") throw new Error("no OffscreenCanvas");
    const created = new Worker(new URL("../workers/backgroundImage.worker.ts", import.meta.url), { type: "module" });
    created.onmessage = ({ data }: MessageEvent<BackgroundImageResult>) => {
      const done = waiting.get(data.id);
      waiting.delete(data.id);
      if (done) done(data);
      else data.face?.close();
    };
    created.onerror = event => {
      console.warn("[background] worker failed, showing pictures unprocessed:", event.message);
      // The worker catches its own errors, so this is a load failure: stop using
      // it, and the waiting pictures (and every later one) show their originals.
      created.terminate();
      worker = null;
      waiting.forEach((done, id) => done({ id, blob: null, width: 0, height: 0, error: "worker failed" }));
      waiting.clear();
    };
    worker = created;
  } catch (error) {
    console.warn("[background] showing pictures unprocessed:", error);
    worker = null;
  }
  return worker;
}

function cancelJob(job: Job) {
  job.cancelled = true;
  const done = waiting.get(job.id);
  if (!done) return;
  waiting.delete(job.id);
  // Dropped from the worker's queue if it has not started yet.
  post({ cancel: job.id });
  done({ id: job.id, blob: null, width: 0, height: 0, error: "superseded" });
}

async function prepare(url: string, blur: number, target: ScreenPixels, job: Job): Promise<Prepared> {
  // No worker at all: the original is the result, for good.
  if (!backgroundWorker()) return { url, ratio: 0 };
  try {
    // auralis-media:// answers with Access-Control-Allow-Origin: *, so the pixels are readable.
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (job.cancelled) throw new Error("superseded");
    const active = backgroundWorker();
    if (!active) return { url, ratio: 0 };
    const id = job.id = nextRequest++;
    const request: BackgroundImageRequest = {
      id, blob, blur,
      animated: blob.type === "image/gif" || /\.gif$/i.test(url),
      screenWidth: target.width, screenHeight: target.height,
      screenCssWidth: target.cssWidth, screenCssHeight: target.cssHeight
    };
    const result = await new Promise<BackgroundImageResult>(resolve => {
      // A picture that takes this long (or never answers) shows unprocessed.
      const timer = window.setTimeout(() => {
        if (!waiting.delete(id)) return;
        post({ cancel: id });
        resolve({ id, blob: null, width: 0, height: 0, error: "timed out" });
      }, PREPARE_TIMEOUT_MS);
      waiting.set(id, value => { window.clearTimeout(timer); resolve(value); });
      active.postMessage(request);
    });
    if (result.error || !(result.width > 0)) {
      result.face?.close();
      throw new Error(result.error || "unreadable picture");
    }
    const objectUrl = result.blob ? URL.createObjectURL(result.blob) : undefined;
    return { url: objectUrl ?? url, objectUrl, ratio: result.width / result.height, face: result.face };
  } catch (error) {
    // A picture the worker cannot read (an animated GIF still shows, unblurred) shows its original;
    // it is tried again the next time it is asked for.
    if (!job.cancelled) console.warn("[background] showing the original picture:", error instanceof Error ? error.message : error);
    return { url, ratio: 0, failed: true };
  }
}

function preparedPicture(url: string, blur: number, target: ScreenPixels) {
  const key = pictureKey(url, blur, target);
  let job = prepared.get(key);
  if (job) {
    // Most recently used last.
    prepared.delete(key);
    prepared.set(key, job);
    return job;
  }
  // Only the newest picture is wanted (one window, one background): the ones
  // still being prepared for an older blur, picture or screen are dropped.
  for (const pendingJob of running.values()) cancelJob(pendingJob);
  running.clear();
  const control: Job = { id: 0, cancelled: false };
  running.set(key, control);
  job = prepare(url, blur, target, control).then(entry => {
    if (running.get(key) === control) running.delete(key);
    if (prepared.get(key) !== job) {
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      entry.face?.close();
    } else if (entry.failed) prepared.delete(key);
    else settled.set(key, entry);
    return entry;
  });
  prepared.set(key, job);
  const drop = [...prepared.keys()].filter(candidate => candidate !== key && !inUse.includes(candidate));
  for (let index = 0; prepared.size > MAX_PREPARED && index < drop.length; index++) forget(drop[index]);
  return job;
}

/** The screen's size; changes when the window moves to another screen or the scaling changes. */
function useScreenPixels(active: boolean) {
  const [target, setTarget] = useState(screenPixels);
  useEffect(() => {
    if (!active) return;
    let timer = 0;
    let query: MediaQueryList | undefined;
    function update() {
      const next = screenPixels();
      setTarget(current => screenKey(current) === screenKey(next) ? current : next);
    }
    function check() {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, SCREEN_SETTLE_MS);
    }
    function watchRatio() {
      query?.removeEventListener("change", ratioChanged);
      query = window.matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      query.addEventListener("change", ratioChanged);
    }
    function ratioChanged() {
      watchRatio();
      check();
    }
    watchRatio();
    // The screen may have changed while no background was shown.
    update();
    window.addEventListener("resize", check);
    return () => {
      window.clearTimeout(timer);
      query?.removeEventListener("change", ratioChanged);
      window.removeEventListener("resize", check);
    };
  }, [active]);
  return target;
}

// Rounded so a window drag-resize re-renders only when the crop can visibly move.
const measureViewportRatio = () => Math.round(window.innerWidth / Math.max(1, window.innerHeight) * 100) / 100;
function useViewportRatio(active: boolean) {
  const [ratio, setRatio] = useState(measureViewportRatio);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRatio(measureViewportRatio()));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", measure); };
  }, [active]);
  return ratio;
}

export interface CustomBackgroundView {
  /** The address to show ("" while none is ready). */
  url: string;
  /** background-position in percentages. */
  position: { x: number; y: number };
}

export function useCustomBackground(url: string, blur: number, framing: BackgroundFraming): CustomBackgroundView {
  // Dragging the blur slider prepares the picture once it rests.
  const [settledBlur, setSettledBlur] = useState(blur);
  useEffect(() => {
    if (blur === settledBlur) return;
    const timer = window.setTimeout(() => setSettledBlur(blur), BLUR_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [blur, settledBlur]);
  const target = useScreenPixels(Boolean(url));

  const [shown, setShown] = useState<{ source: string; entry: Prepared; faces: FaceFraming | null } | null>(null);
  const wantsFaces = framing === "face";
  useEffect(() => {
    if (!url) { setShown(null); return; }
    let cancelled = false;
    let withdraw: (() => void) | undefined;
    let timer = 0;
    void preparedPicture(url, settledBlur, target).then(entry => {
      if (cancelled) return;
      if (!entry.failed) markInUse(pictureKey(url, settledBlur, target));
      const face = entry.face;
      if (!wantsFaces || !face) { setShown({ source: url, entry, faces: null }); return; }
      // Wait a moment for the faces so the picture fades in already framed.
      let published = false;
      const publish = (faces: FaceFraming | null) => {
        if (cancelled) return;
        if (!published || faces) setShown({ source: url, entry, faces });
        published = true;
      };
      timer = window.setTimeout(() => publish(null), FACE_WAIT_MS);
      withdraw = requestFaceFraming(`background:${url}`, () => createImageBitmap(face), faces => {
        window.clearTimeout(timer);
        publish(faces);
      });
    });
    return () => { cancelled = true; window.clearTimeout(timer); withdraw?.(); };
  }, [url, settledBlur, target, wantsFaces]);

  const viewportRatio = useViewportRatio(wantsFaces && Boolean(shown?.faces));
  const entry = shown?.entry;
  const faces = shown?.faces;
  const position = useMemo(() => {
    const facePosition = wantsFaces && faces && entry?.ratio ? faceObjectPosition(faces, entry.ratio, viewportRatio) : null;
    return backgroundPosition(framing, facePosition);
  }, [framing, wantsFaces, faces, entry, viewportRatio]);
  return { url: url && shown ? shown.entry.url : "", position };
}
