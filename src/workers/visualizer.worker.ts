import type { MeterSnapshot } from "../types/audio";
import type { VisualizerWorkerEvent, VisualizerWorkerRequest } from "../visualizers/visualizerProtocol";
import {
  createVisualizerScene, type VisualizerAudioSource, type VisualizerLayout, type VisualizerPanelArt, type VisualizerScene, type VisualizerSceneOptions
} from "../visualizers/visualizerScene";

// The app's shared TS configuration includes DOM rather than WebWorker types.
interface VisualizerWorkerScope {
  onmessage: ((event: MessageEvent<VisualizerWorkerRequest>) => void) | null;
  postMessage(message: VisualizerWorkerEvent): void;
  requestAnimationFrame(callback: FrameRequestCallback): number;
}
const scope = globalThis as unknown as VisualizerWorkerScope;

interface Surface {
  canvas: OffscreenCanvas;
  scene?: VisualizerScene;
  options?: VisualizerSceneOptions;
  layout?: VisualizerLayout;
  lens?: ImageBitmap;
  /** The lockup mask (Studio VU), kept across scene rebuilds. */
  logo?: ImageBitmap;
  finishes?: ImageBitmap;
  /** Studio VU's painted panel and cap, kept across scene rebuilds. */
  panelArt?: VisualizerPanelArt;
  panelWaitStart?: number;
  lensFocus?: { x: number; y: number };
  running: boolean;
  /** The scene has come to rest after a pause (VisualizerScene.resting); the page was told. */
  resting: boolean;
  /** The scene's failure was reported to the page (once per canvas). */
  failed?: boolean;
  ready?: boolean;
  /** A rebuild for a structural change, held back while a slider is still moving. */
  rebuild?: ReturnType<typeof setTimeout>;
}

/** A structural change (bar count, ECO) rebuilds the scene once the slider has rested this long. */
const REBUILD_DELAY_MS = 150;

const surfaces = new Map<number, Surface>();
const silentMeters: MeterSnapshot = { left: 0, right: 0, peak: 0, rms: 0, low: 0, mid: 0, high: 0, sampleRate: 48000 };
const latest: { frameId: number; frequency?: Uint8Array; meters: MeterSnapshot } = { frameId: 0, meters: silentMeters };
const audio: VisualizerAudioSource = {
  frameId: () => latest.frameId,
  getFrequencyData: () => latest.frequency!,
  meters: () => latest.meters
};
let frame = 0;

// The worker keeps its own frame clock: when the page's main thread is busy,
// the animation keeps moving with the most recent analyser frame instead of
// freezing until the page catches up. Each scene paces itself.
// A scene at rest (paused and still) is skipped, and with every scene at rest
// the loop stops until a message wakes one.
const tick = (now: number) => {
  frame = 0;
  let active = false;
  for (const [id, surface] of surfaces) {
    if (!surface.running || surface.resting) continue;
    active = true;
    if (surface.scene && surface.layout && latest.frequency) {
      try {
        // Give the actual artwork a short head start. Rasterizing the whole
        // procedural fallback first stalls the shared worker during a mode switch.
        if (surface.options?.mode === "studioVu" && !surface.panelArt) {
          surface.panelWaitStart ??= now;
          if (now - surface.panelWaitStart < 150) continue;
        }
        surface.scene.draw(now, audio);
        if (!surface.ready && !surface.failed && !surface.scene.failure?.()) {
          surface.ready = true;
          scope.postMessage({ type: "ready", id });
        }
      } catch (error) {
        // One canvas failing must not stop the shared worker's other canvases.
        console.error("[visualizer] scene failed:", error);
        if (!surface.failed) scope.postMessage({ type: "failed", id, reason: String(error) });
        surface.failed = true;
        surface.running = false;
      }
      reportFailure(surface, id);
    }
    if (surface.scene?.resting()) setResting(surface, id, true);
  }
  if (active) frame = scope.requestAnimationFrame(tick);
};
const wake = () => {
  if (!frame) frame = scope.requestAnimationFrame(tick);
};
/** Tells the page when a surface comes to rest or wakes, so it can stop or restart posting audio. */
const setResting = (surface: Surface, id: number, resting: boolean) => {
  if (surface.resting === resting) return;
  surface.resting = resting;
  scope.postMessage({ type: "rest", id, resting });
};
/** Something changed for this surface: its scene draws again. */
const wakeSurface = (surface: Surface, id: number) => {
  surface.scene?.wake();
  setResting(surface, id, false);
  if (surface.running) wake();
};

/** A scene that cannot draw on this canvas is reported once; the page moves to another mode on a new canvas. */
const reportFailure = (surface: Surface, id: number) => {
  const reason = surface.scene?.failure?.();
  if (!reason || surface.failed) return;
  surface.failed = true;
  scope.postMessage({ type: "failed", id, reason });
};

const closeArt = (art?: { panel: ImageBitmap; cap?: ImageBitmap }) => {
  art?.panel.close();
  art?.cap?.close();
};

/** A new scene for the surface's options, continuing from the one it replaces. */
const buildScene = (surface: Surface, id: number, previousStars?: number) => {
  clearTimeout(surface.rebuild);
  surface.rebuild = undefined;
  if (!surface.options) return;
  const previous = surface.scene;
  // A backend switch replaces just the canvas. Only inherit a stopped starfield
  // from this component, never another live view or its consumed input queue.
  const old = previousStars === undefined ? undefined : surfaces.get(previousStars);
  const inherit = old && !old.running && old.options?.mode === "particles" && surface.options.mode === "particles";
  const carried = previous?.carry() ?? (inherit ? old.scene?.carry() : undefined);
  previous?.dispose?.();
  surface.scene = createVisualizerScene(surface.canvas, surface.options,
    fps => scope.postMessage({ type: "fps", id, fps }), carried,
    message => scope.postMessage({ type: "note", id, message }));
  reportFailure(surface, id);
  if (surface.layout) surface.scene.resize(surface.layout);
  surface.scene.setLensImage(surface.lens);
  surface.scene.setLogo?.(surface.logo, surface.finishes);
  surface.scene.setPanelArt?.(surface.panelArt);
  if (surface.lensFocus) surface.scene.setLensFocus(surface.lensFocus.x, surface.lensFocus.y);
  wakeSurface(surface, id);
};

scope.onmessage = ({ data }) => {
  if (data.type === "audio") {
    latest.frequency = data.frequency;
    latest.frameId = data.frameId;
    latest.meters = data.meters;
    return;
  }
  if (data.type === "attach") {
    surfaces.set(data.id, { canvas: data.canvas, running: false, resting: false });
    return;
  }
  const surface = surfaces.get(data.id);
  if (!surface) {
    if (data.type === "lens" || data.type === "logo") data.image?.close();
    if (data.type === "logo") data.finishes?.close();
    if (data.type === "panelArt") closeArt(data);
    return;
  }
  switch (data.type) {
    case "configure":
      surface.options = data.options;
      // Most changes reach the running scene; only a new mode or particle
      // population needs a new one, and that waits for the slider to rest.
      if (!surface.scene) buildScene(surface, data.id, data.previousStars);
      else if (surface.scene.update(data.options)) {
        clearTimeout(surface.rebuild);
        surface.rebuild = undefined;
      } else {
        clearTimeout(surface.rebuild);
        const id = data.id;
        surface.rebuild = setTimeout(() => { if (surfaces.get(id) === surface) buildScene(surface, id); }, REBUILD_DELAY_MS);
      }
      surface.running = true;
      wakeSurface(surface, data.id);
      break;
    case "layout":
      surface.layout = data.layout;
      surface.scene?.resize(data.layout);
      reportFailure(surface, data.id);
      wakeSurface(surface, data.id);
      break;
    case "lens":
      surface.lens?.close();
      surface.lens = data.image;
      surface.scene?.setLensImage(data.image);
      wakeSurface(surface, data.id);
      break;
    case "logo":
      surface.logo?.close();
      surface.finishes?.close();
      surface.logo = data.image;
      surface.finishes = data.finishes;
      surface.scene?.setLogo?.(data.image, data.finishes);
      wakeSurface(surface, data.id);
      break;
    case "panelArt":
      closeArt(surface.panelArt);
      surface.panelArt = { panel: data.panel, cap: data.cap };
      surface.scene?.setPanelArt?.(surface.panelArt);
      wakeSurface(surface, data.id);
      break;
    case "lensFocus":
      surface.lensFocus = { x: data.x, y: data.y };
      surface.scene?.setLensFocus(data.x, data.y);
      wakeSurface(surface, data.id);
      break;
    case "stop":
      surface.running = false;
      break;
    case "pointer":
      surface.scene?.pointer(data.pointer);
      wakeSurface(surface, data.id);
      break;
    case "detach":
      clearTimeout(surface.rebuild);
      surface.scene?.dispose?.();
      surface.scene?.releaseContext?.();
      surface.lens?.close();
      surface.logo?.close();
      surface.finishes?.close();
      closeArt(surface.panelArt);
      surfaces.delete(data.id);
      break;
  }
};
