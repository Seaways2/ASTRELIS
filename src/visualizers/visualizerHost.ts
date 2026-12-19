import { audioEngine } from "../audio/AudioEngine";
import { physicalModes } from "../utils/visualizerMode";
import finishesUrl from "../assets/physical-finishes.webp";
import lockupMaskUrl from "../assets/astrelis-lockup-mask.png";
import panelArtUrl from "../assets/studio-vu-panel.webp";
import panelArtLargeUrl from "../assets/studio-vu-panel@2x.webp";
import musicBoxArt from "../assets/mb05.webp";
import vesselArt from "../assets/physical-fluid.webp";
import capArtUrl from "../assets/studio-vu-cap.webp";
import { frameIsDue, nextFrameDue } from "./framePacing";
import type { VisualizerWorkerEvent, VisualizerWorkerRequest } from "./visualizerProtocol";
import {
  createVisualizerScene, DEFAULT_VISUALIZER_BUDGET, visualizerTargetFps,
  type VisualizerBudget, type VisualizerLayout, type VisualizerPanelArt, type VisualizerPointer, type VisualizerScene, type VisualizerSceneOptions
} from "./visualizerScene";

// The canvas size comes from ResizeObserver; this periodic re-read is only a
// safety net and must not run every frame (it forces a synchronous layout).
const CANVAS_SIZE_RECHECK_MS = 1000;

/**
 * Device pixels per CSS pixel for the backing store: the display's own ratio,
 * capped by the visual quality budget, and lower again when the canvas would
 * exceed the budget's pixel count. Never below one (or the display's ratio
 * when that is lower), so a large window is softer but never coarse.
 */
/**
 * Studio VU is cached layers copied each frame, so it can afford the
 * display's full ratio (up to 3, at most a 4K backing store): its printed
 * scales and LED segments go soft when a 4K screen at 225% is drawn at 1.6
 * and stretched. The low and eco budgets keep their caps.
 */
export function sceneBudget(options: Pick<VisualizerSceneOptions, "mode" | "budget"> | undefined): VisualizerBudget {
  const budget = options?.budget ?? DEFAULT_VISUALIZER_BUDGET;
  if (options?.mode !== "studioVu" || budget.maxBackingRatio < 1.6) return budget;
  return { ...budget, maxBackingRatio: 3, maxBackingPixels: Math.min(budget.maxBackingPixels, 3840 * 2160) };
}

export function visualizerBackingRatio(deviceRatio: number, cssWidth: number, cssHeight: number, budget: VisualizerBudget = DEFAULT_VISUALIZER_BUDGET) {
  const device = Number.isFinite(deviceRatio) && deviceRatio > 0 ? deviceRatio : 1;
  const byPixels = Math.sqrt(Math.max(1, budget.maxBackingPixels) / Math.max(1, cssWidth * cssHeight));
  return Math.max(Math.min(device, 1), Math.min(device, budget.maxBackingRatio, byPixels));
}

const sameLayout = (a: VisualizerLayout | undefined, b: VisualizerLayout) => Boolean(a)
  && (Object.keys(b) as (keyof VisualizerLayout)[]).every(key => a![key] === b[key]);

// One worker draws every visualizer canvas: a mode switch mounts a new canvas
// for its transition, and starting a worker each time would delay its first frame.
let sharedWorker: Worker | null | undefined;
const fpsListeners = new Map<number, (fps: number) => void>();
const restListeners = new Map<number, (resting: boolean) => void>();
const readyListeners = new Map<number, () => void>();
const failureListeners = new Map<number, (reason: string) => void>();
let nextSurfaceId = 1;
let lastAudioPost = -1;

/**
 * The ASTRELIS lockup mask for Studio VU, decoded once on the page (a worker
 * cannot load an image from the packaged app's file:// pages); each canvas
 * gets its own ImageBitmap, since a transferred bitmap belongs to the worker.
 * Resolves to undefined if the image fails, and the scene prints the name instead.
 */
const pictures = new Map<string, Promise<HTMLImageElement | undefined>>();
const loadPicture = (url: string) => {
  let picture = pictures.get(url);
  if (!picture) {
    picture = new Promise(resolve => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => resolve(image);
      image.onerror = () => resolve(undefined);
      image.src = url;
    });
    pictures.set(url, picture);
  }
  return picture;
};
const loadLockupMask = () => loadPicture(lockupMaskUrl);
/**
 * Studio VU's painted panel: the 1536×1024 picture, or the 3072×2048 one for
 * a canvas wider than 1600 device pixels. Without it the scene draws the
 * panel in code.
 */
const panelArtUrlFor = (canvasPixels: number) => canvasPixels > 1600 ? panelArtLargeUrl : panelArtUrl;
/** Scenes that show the lockup. */
const showsLogo = (options: VisualizerSceneOptions) => physicalModes.includes(options.mode) || options.mode === "ferrofluid";

function visualizerWorker() {
  if (sharedWorker !== undefined) return sharedWorker;
  try {
    const worker = new Worker(new URL("../workers/visualizer.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<VisualizerWorkerEvent>) => {
      if (data.type === "fps") fpsListeners.get(data.id)?.(data.fps);
      else if (data.type === "rest") restListeners.get(data.id)?.(data.resting);
      else if (data.type === "ready") readyListeners.get(data.id)?.();
      else if (data.type === "failed") failureListeners.get(data.id)?.(data.reason);
      // The main process copies "[visualizer]" console lines into the application log.
      else if (data.type === "note") console.warn(`[visualizer] ${data.message}`);
    };
    worker.onerror = event => {
      if (worker !== sharedWorker) return;
      sharedWorker = null;
      worker.terminate();
      for (const fail of failureListeners.values()) fail(event.message || "Worker stopped");
    };
    sharedWorker = worker;
  } catch (error) {
    console.warn("[visualizer] drawing on the page:", error);
    sharedWorker = null;
  }
  return sharedWorker;
}

/**
 * Drives one visualizer canvas. The drawing runs in a worker on an
 * OffscreenCanvas, so library scrolling, mosaic layout and React renders no
 * longer share a thread with the particle effects; the page only measures the
 * canvas and posts the analyser frames. Without OffscreenCanvas support the
 * same scene draws on the page.
 */
export class VisualizerHost {
  onFps?: (fps: number) => void;
  /** The scene cannot draw on this canvas (see VisualizerScene.failure); reported once. */
  onFailed?: (reason: string) => void;
  private failed = false;
  onReady?: () => void;
  onFirstFrame?: () => void;
  get hasFrame() { return this.ready; }
  private markReady() {
    if (this.ready || this.disposed || this.failed) return;
    this.ready = true;
    this.onReady?.();
    this.onFirstFrame?.();
  }
  get surfaceId() { return this.id; }
  private ready = false;
  private waitingMs = 0;
  private lastWait = 0;
  private readonly worker?: Worker;
  private readonly id = nextSurfaceId++;
  /** Page-side scene, used only when the canvas could not move to the worker. */
  private scene?: VisualizerScene;
  private options?: VisualizerSceneOptions;
  private layout?: VisualizerLayout;
  /** Page-side lens image; the worker keeps its own transferred copy. */
  private lens?: ImageBitmap;
  private lensFocus = { x: 50, y: 50 };
  private lensRequest = 0;
  /** Page-side lockup bitmap (Studio VU); requested once per host. */
  private logo?: ImageBitmap;
  private finishes?: ImageBitmap;
  private logoRequested = false;
  /** Page-side instrument artwork, requested once per host. */
  private panelArt?: VisualizerPanelArt;
  private panelArtRequested = false;
  private artworkTimer?: number;
  private frame = 0;
  private resizeFrame = 0;
  private nextDue = 0;
  private lastSizeCheck = 0;
  private disposed = false;
  /** stop() was called and no configure since: nothing may restart the frame loop. */
  private stopped = true;
  private readonly observer: ResizeObserver;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // CSS owns the backdrop so wallpaper and OBS stay transparent.
    const worker = typeof canvas.transferControlToOffscreen === "function" ? visualizerWorker() : null;
    if (worker) {
      const offscreen = canvas.transferControlToOffscreen();
      fpsListeners.set(this.id, fps => this.onFps?.(fps));
      readyListeners.set(this.id, () => this.markReady());
      failureListeners.set(this.id, reason => this.fail(reason));
      // A scene at rest (paused and still) needs no analyser frames; it wakes on new options or the pointer.
      restListeners.set(this.id, resting => {
        if (resting) this.pauseTick();
        else this.resumeTick();
      });
      worker.postMessage({ type: "attach", id: this.id, canvas: offscreen } satisfies VisualizerWorkerRequest, [offscreen]);
      this.worker = worker;
    }
    this.observer = new ResizeObserver(this.scheduleLayout);
    this.observer.observe(canvas.parentElement ?? canvas);
    window.addEventListener("resize", this.syncLayout);
  }

  /** New options for the scene; the running scene takes them in place unless they change its structure. */
  configure(options: VisualizerSceneOptions, previousStars?: number) {
    this.options = options;
    this.stopped = false;
    if (!this.worker && (options.aurora?.liquid || options.gpuStars || options.studio)) { this.fail("Worker unavailable"); return; }
    if (this.worker) this.post({ type: "configure", id: this.id, options, previousStars });
    else if (!this.scene?.update(options)) {
      const carried = this.scene?.carry();
      this.scene?.dispose?.();
      this.scene = createVisualizerScene(this.canvas, options, fps => this.onFps?.(fps), carried,
        message => console.warn(`[visualizer] ${message}`));
      this.scene.setLensImage(this.lens);
      this.scene.setLensFocus(this.lensFocus.x, this.lensFocus.y);
      this.scene.setLogo?.(this.logo, this.finishes);
      this.scene.setPanelArt?.(this.panelArt);
      if (this.layout) this.scene.resize(this.layout);
      const reason = this.scene.failure?.();
      if (reason) queueMicrotask(() => this.fail(reason));
    }
    // Avoid showing a procedural placeholder for a frame and rebuilding the
    // entire device when the two bitmap transfers arrive a little later.
    if (showsLogo(options) && !this.logoRequested) {
      const art = options.mode === "studioVu" ? this.requestPanelArt()
        : options.mode === "musicBox" ? this.requestPanelArt(musicBoxArt)
        : options.mode === "ferrofluid" ? this.requestPanelArt(vesselArt) : undefined;
      const start = () => {
        if (this.artworkTimer === undefined) return;
        window.clearTimeout(this.artworkTimer);
        this.artworkTimer = undefined;
        this.syncLayout();
      };
      this.artworkTimer = window.setTimeout(start, 200);
      void Promise.all([this.requestLogo(), art]).then(start, start);
    }
    this.syncLayout();
    // CSS grid and media-query layout can settle a frame or two after mount.
    this.scheduleLayout();
    this.nextDue = 0;
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  /** Stops drawing; the scene is kept, so the next configure continues where it left off. */
  stop() {
    this.stopped = true;
    this.lastWait = 0;
    this.pauseTick();
    if (this.worker) this.post({ type: "stop", id: this.id });
  }

  /** The pointer over the canvas, for scenes configured as interactive. */
  pointer(state: VisualizerPointer) {
    if (this.worker) this.post({ type: "pointer", id: this.id, pointer: state });
    else {
      this.scene?.pointer(state);
      this.resumeTick();
    }
  }

  /** The black-hole lens re-samples the page wallpaper around the event horizon. */
  setBackground(url: string | undefined) {
    const request = ++this.lensRequest;
    this.applyLens(undefined);
    if (!url) return;
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    void image.decode()
      .then(() => createImageBitmap(image))
      .then(bitmap => {
        if (this.disposed || request !== this.lensRequest) bitmap.close();
        else this.applyLens(bitmap);
      })
      .catch(() => undefined);
  }

  /** The wallpaper's crop (background-position, percentages); updates the lens without rebuilding the scene. */
  setBackgroundFocus(x: number, y: number) {
    if (x === this.lensFocus.x && y === this.lensFocus.y) return;
    this.lensFocus = { x, y };
    if (this.worker) this.post({ type: "lensFocus", id: this.id, x, y });
    else {
      this.scene?.setLensFocus(x, y);
      // A resting scene redraws once with the new crop.
      this.resumeTick();
    }
  }

  dispose() {
    this.stop();
    this.scene?.dispose?.();
    this.scene?.releaseContext?.();
    this.scene = undefined;
    this.disposed = true;
    window.clearTimeout(this.artworkTimer);
    this.observer.disconnect();
    window.removeEventListener("resize", this.syncLayout);
    cancelAnimationFrame(this.resizeFrame);
    if (this.worker) {
      this.post({ type: "detach", id: this.id });
      fpsListeners.delete(this.id);
      restListeners.delete(this.id);
      readyListeners.delete(this.id);
      failureListeners.delete(this.id);
    }
    this.lens?.close();
    this.lens = undefined;
    this.logo?.close();
    this.logo = undefined;
    this.finishes?.close();
    this.finishes = undefined;
    this.panelArt?.panel.close();
    this.panelArt?.cap?.close();
    this.panelArt = undefined;
  }

  private fail(reason: string) {
    if (this.failed || this.disposed) return;
    this.failed = true;
    console.warn("[visualizer] scene cannot draw here:", reason);
    this.onFailed?.(reason);
  }

  private requestPanelArt(surfaceUrl?: string, partsUrl?: string) {
    if (this.panelArtRequested) return;
    this.panelArtRequested = true;
    // The canvas may not be laid out yet; then the screen's width decides.
    const dpr = window.devicePixelRatio || 1;
    const canvasPixels = this.layout?.width || (this.canvas.clientWidth || window.screen?.width || 0) * dpr;
    const secondary = surfaceUrl ? partsUrl : capArtUrl;
    return Promise.all([loadPicture(surfaceUrl ?? panelArtUrlFor(canvasPixels)), secondary ? loadPicture(secondary) : undefined])
      .then(([panel, cap]) => Promise.all([
        panel ? createImageBitmap(panel) : undefined,
        cap ? createImageBitmap(cap) : undefined
      ]))
      .then(([panel, cap]) => {
        if (!panel) { cap?.close(); return; }
        if (this.disposed) { panel.close(); cap?.close(); return; }
        if (this.worker) this.post({ type: "panelArt", id: this.id, panel, cap }, cap ? [panel, cap] : [panel]);
        else {
          this.panelArt = { panel, cap };
          this.scene?.setPanelArt?.(this.panelArt);
          this.resumeTick();
        }
      })
      .catch(() => undefined);
  }

  private requestLogo() {
    if (this.logoRequested) return;
    this.logoRequested = true;
    // Share one transfer and one static repaint. Either image may fail independently.
    const decode = (picture: Promise<HTMLImageElement | undefined>) =>
      picture.then(image => image ? createImageBitmap(image) : undefined).catch(() => undefined);
    return Promise.all([decode(loadLockupMask()), decode(loadPicture(finishesUrl))])
      .then(([bitmap, finishes]) => {
        const transfer = [bitmap, finishes].filter((b): b is ImageBitmap => !!b);
        if (!transfer.length) return;
        if (this.disposed) { transfer.forEach(b => b.close()); return; }
        if (this.worker) this.post({ type: "logo", id: this.id, image: bitmap, finishes }, transfer);
        else {
          this.logo = bitmap;
          this.finishes = finishes;
          this.scene?.setLogo?.(bitmap, finishes);
          this.resumeTick();
        }
      });
  }

  private post(message: VisualizerWorkerRequest, transfer: Transferable[] = []) {
    this.worker!.postMessage(message, transfer);
  }

  private applyLens(bitmap: ImageBitmap | undefined) {
    if (this.worker) {
      this.post({ type: "lens", id: this.id, image: bitmap }, bitmap ? [bitmap] : []);
      return;
    }
    this.lens?.close();
    this.lens = bitmap;
    this.scene?.setLensImage(bitmap);
    this.resumeTick();
  }

  private pauseTick() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** Restarts the frame loop after the scene rested, unless stopped. */
  private resumeTick() {
    if (this.stopped || this.disposed || this.frame) return;
    this.nextDue = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    if (now - this.lastSizeCheck >= CANVAS_SIZE_RECHECK_MS) {
      this.lastSizeCheck = now;
      this.syncLayout();
    }
    if (!this.worker) {
      if (!this.layout) return;
      this.scene?.draw(now, audioEngine);
      const reason = this.scene?.failure?.();
      if (reason) { this.pauseTick(); this.fail(reason); return; }
      if (this.scene) this.markReady();
      // Paused and still: no more frames until new options, the pointer or a resize wake the scene.
      if (this.scene?.resting()) this.pauseTick();
      return;
    }
    // Read the analyser at the scene's frame rate, not the display's.
    if (!this.options) return;
    if ((this.options.aurora?.liquid || this.options.gpuStars || this.options.studio) && !this.ready && this.layout && !document.hidden) {
      if (this.lastWait) this.waitingMs += Math.min(100, now - this.lastWait);
      this.lastWait = now;
      if (this.waitingMs > 5000) { this.fail("WebGL2 first frame timeout"); return; }
    }
    const frameInterval = 1000 / visualizerTargetFps(this.options);
    if (this.nextDue === 0 || now - this.nextDue > frameInterval) this.nextDue = now;
    if (!frameIsDue(now, this.nextDue)) return;
    this.nextDue = nextFrameDue(now, this.nextDue, frameInterval);
    // During a mode transition two canvases run; the worker shares one frame.
    if (now === lastAudioPost) return;
    lastAudioPost = now;
    const frequency = audioEngine.getFrequencyData().slice();
    this.post({ type: "audio", frequency, frameId: audioEngine.frameId(), meters: audioEngine.meters() }, [frequency.buffer]);
  };

  private scheduleLayout = () => {
    cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = requestAnimationFrame(this.syncLayout);
    });
  };

  private syncLayout = () => {
    if (this.disposed || this.stopped || this.artworkTimer !== undefined) return;
    const ownBounds = this.canvas.getBoundingClientRect();
    const parentBounds = this.canvas.parentElement?.getBoundingClientRect();
    // The backing store must describe the actual CSS canvas. Using the
    // BrowserWindow viewport here previously hid a responsive-layout bug:
    // the renderer drew a full-height frame into a canvas clipped to a
    // 68px grid row. The final immersive CSS invariant now owns the layout;
    // this code only mirrors the element it can really paint.
    const cssWidth = ownBounds.width || parentBounds?.width || 0;
    const cssHeight = ownBounds.height || parentBounds?.height || 0;
    // Frameless Windows resizing briefly reports a near-zero canvas. Keep
    // the previous backing store until the surrounding visual surface has
    // a valid size, otherwise a full-screen animation collapses to a sprite.
    if (cssWidth < 32 || cssHeight < 32) return;
    const ratio = visualizerBackingRatio(devicePixelRatio, cssWidth, cssHeight, sceneBudget(this.options));
    const layout: VisualizerLayout = {
      width: Math.max(1, Math.round(cssWidth * ratio)),
      height: Math.max(1, Math.round(cssHeight * ratio)),
      ratio,
      left: ownBounds.left,
      top: ownBounds.top,
      cssWidth,
      cssHeight,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight
    };
    if (sameLayout(this.layout, layout)) return;
    this.layout = layout;
    if (this.worker) this.post({ type: "layout", id: this.id, layout });
    else {
      this.scene?.resize(layout);
      this.resumeTick();
    }
  };
}

const hosts = new WeakMap<HTMLCanvasElement, { host: VisualizerHost; release?: number }>();

/**
 * One host per canvas element: a canvas handed to the worker cannot be handed
 * over again. Returns undefined when this element already was (a hot-reloaded
 * module lost track of it); the caller then mounts a fresh canvas.
 */
export function acquireVisualizerHost(canvas: HTMLCanvasElement) {
  const entry = hosts.get(canvas);
  if (entry) {
    window.clearTimeout(entry.release);
    entry.release = undefined;
    return entry.host;
  }
  let host: VisualizerHost;
  try { host = new VisualizerHost(canvas); }
  catch (error) {
    console.warn("[visualizer] canvas unavailable, remounting:", error);
    return undefined;
  }
  hosts.set(canvas, { host });
  return host;
}

/**
 * StrictMode and Fast Refresh unmount and remount effects on the same element,
 * so disposal waits one task and a remount picks the same host back up.
 */
export function releaseVisualizerHost(canvas: HTMLCanvasElement) {
  const entry = hosts.get(canvas);
  if (!entry) return;
  window.clearTimeout(entry.release);
  entry.release = window.setTimeout(() => {
    hosts.delete(canvas);
    entry.host.dispose();
  }, 0);
}
