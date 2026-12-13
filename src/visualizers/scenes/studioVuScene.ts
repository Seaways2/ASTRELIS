import type { Rgb } from "../galaxyPalette";
import { frameIsDue, nextFrameDue } from "../framePacing";
import type {
  BarSpectrumState, VisualizerAudioSource, VisualizerLayout, VisualizerScene, VisualizerSceneOptions, VisualizerSurface
} from "../visualizerScene";
import { stepVuNeedle, vuReferenceOf, vuTargetOfRms, type VuNeedle } from "../vuBallistics";
import { createStudioVuPainter } from "./studioVu";

/**
 * What the Studio VU scene borrows from visualizerScene.ts. Passed in rather
 * than imported, so the two modules do not import each other (visualizerScene
 * picks this scene before it takes a 2D context).
 */
export interface StudioVuSceneHelpers {
  barSpectrumLevels(data: ArrayLike<number>, bars: number, sampleRate: number, state: BarSpectrumState, dt: number, sensitivity?: number): Float32Array;
  visualizerTargetFps(options: Pick<VisualizerSceneOptions, "playbackActive" | "settings">): number;
  visualizerSceneStructure(options: VisualizerSceneOptions): string;
  parseAccent(value: string): Rgb;
}

/** The spectrum below the meters: at least this many bands, at most this many (the bar count setting in between). */
const MIN_BANDS = 48, MAX_BANDS = 160;
/** Paused, the scene rests once the needles and LEDs have settled, and at the latest after this long. */
const REST_LATEST_MS = 8000;

/**
 * Studio VU (录音室双表) as a VisualizerScene: two needles on the per-channel
 * RMS (MeterSnapshot.leftRms / rightRms) through the VU ballistics, and the
 * bar spectrum's levels as LED columns with peak holds. The painting is
 * studioVu.ts; the frame pacing, pause and rest follow the other scenes.
 */
export function createStudioVuScene(
  canvas: VisualizerSurface,
  initialOptions: VisualizerSceneOptions,
  helpers: StudioVuSceneHelpers,
  onFps?: (fps: number) => void
): VisualizerScene {
  let options = initialOptions;
  const context = canvas.getContext("2d", { alpha: true }) as unknown as CanvasRenderingContext2D | null;
  const createLayer = (width: number, height: number): VisualizerSurface => {
    if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
    const layer = document.createElement("canvas");
    layer.width = Math.max(1, width);
    layer.height = Math.max(1, height);
    return layer;
  };
  const painter = createStudioVuPainter(createLayer);
  const structure = helpers.visualizerSceneStructure(options);
  let accent = options.accent;
  // Hardware-style English like the app's other panel labels (STOPPED, NO MEDIA); the worker has no i18n.
  painter.setLook({ accent: helpers.parseAccent(accent) as [number, number, number], unavailableLabel: "NO L/R LEVEL" });

  const left: VuNeedle = { position: 0, velocity: 0 };
  const right: VuNeedle = { position: 0, velocity: 0 };
  const spectrumState: BarSpectrumState = {};
  let spectrumLayout: Int16Array | undefined;
  let shown = new Float32Array(0), peaks = new Float32Array(0), peakTimes = new Float64Array(0);
  let available = true;
  let size = { width: 0, height: 0 };
  let nextDue = 0, lastDraw = 0;
  let fpsFrames = 0, fpsStarted = 0;
  let resting = false, pausedAt = -1;

  const bandsOf = () => Math.max(MIN_BANDS, Math.min(MAX_BANDS, Math.round(options.settings.barCount) || 90));
  const playingOf = () => options.playing ?? options.playbackActive;

  const wake = () => {
    resting = false;
    pausedAt = -1;
  };

  /** The bands' centre frequencies for the axis labels, whenever the spectrum's layout is rebuilt. */
  const syncBandLabels = () => {
    const from = spectrumState.from, to = spectrumState.to;
    if (!from || !to || from === spectrumLayout) return;
    spectrumLayout = from;
    const hzPerBin = (spectrumState.rate ?? 48000) / 2 / Math.max(1, spectrumState.bins ?? 1);
    painter.setLook({ bandHz: Array.from(from, (bin, index) => (bin + to[index]) / 2 * hzPerBin) });
  };

  const draw = (now: number, audio: VisualizerAudioSource) => {
    if (resting || !context || size.width < 2 || size.height < 2) return;
    const frameInterval = 1000 / helpers.visualizerTargetFps(options);
    if (nextDue === 0 || now - nextDue > frameInterval) nextDue = now;
    if (!frameIsDue(now, nextDue)) return;
    // A long gap (hidden window, rest) does not replay: the needles move one capped step.
    const dt = lastDraw ? Math.min(.1, Math.max(.001, (now - lastDraw) / 1000)) : 1 / 60;
    lastDraw = now;
    nextDue = nextFrameDue(now, nextDue, frameInterval);
    fpsFrames++;
    if (!fpsStarted) fpsStarted = now;
    if (now - fpsStarted >= 750) {
      onFps?.(Math.round(fpsFrames * 1000 / (now - fpsStarted)));
      fpsFrames = 0;
      fpsStarted = now;
    }

    const playing = playingOf();
    const meters = audio.meters();
    const reference = vuReferenceOf(options.settings.vuReference);
    available = meters.leftRms !== undefined && meters.rightRms !== undefined;
    // Paused, the needles fall back to rest instead of holding the last reading.
    stepVuNeedle(left, playing && available ? vuTargetOfRms(meters.leftRms!, reference) : 0, dt);
    stepVuNeedle(right, playing && available ? vuTargetOfRms(meters.rightRms!, reference) : 0, dt);

    const bands = bandsOf();
    if (shown.length !== bands) {
      shown = new Float32Array(bands);
      peaks = new Float32Array(bands);
      peakTimes = new Float64Array(bands);
    }
    const data = audio.getFrequencyData();
    const levels = helpers.barSpectrumLevels(data, bands, meters.sampleRate, spectrumState, dt, options.settings.sensitivity);
    syncBandLabels();
    // Paused (and ECO, which draws as paused) falls more slowly, like the other bar spectra.
    const decay = Math.max(.05, options.settings.decaySpeed) * (options.playbackActive ? 1 : .28);
    const hold = Math.max(0, options.settings.peakHoldMs);
    for (let i = 0; i < bands; i++) {
      const target = playing ? levels[i] : 0;
      shown[i] = Math.max(target, shown[i] - decay * dt);
      if (shown[i] >= peaks[i]) {
        peaks[i] = shown[i];
        peakTimes[i] = now;
      } else if (now - peakTimes[i] > hold) {
        peaks[i] = Math.max(shown[i], peaks[i] - decay * .55 * dt);
      }
    }

    context.clearRect(0, 0, size.width, size.height);
    painter.paint(context, { left: left.position, right: right.position, available, bars: shown, peaks });

    // Paused and settled: rest until playback or new options wake the scene.
    if (playing) {
      pausedAt = -1;
      return;
    }
    if (pausedAt < 0) pausedAt = now;
    let still = Math.abs(left.velocity) + Math.abs(right.velocity) < 1e-4 && left.position < 1e-4 && right.position < 1e-4;
    for (let i = 0; still && i < bands; i++) if (shown[i] > 1e-4 || peaks[i] > 1e-4) still = false;
    if (still || now - pausedAt > REST_LATEST_MS) resting = true;
  };

  const resize = (layout: VisualizerLayout) => {
    wake();
    size = { width: layout.width, height: layout.height };
    if (canvas.width !== layout.width) canvas.width = layout.width;
    if (canvas.height !== layout.height) canvas.height = layout.height;
    painter.resize(layout.width, layout.height, layout.ratio);
  };

  return {
    resize,
    setLensImage() {},
    setLensFocus() {},
    setLogo(image) {
      painter.setLogo(image);
      wake();
    },
    draw,
    pointer() {},
    update(next) {
      if (helpers.visualizerSceneStructure(next) !== structure) return false;
      options = next;
      if (next.accent !== accent) {
        accent = next.accent;
        painter.setLook({ accent: helpers.parseAccent(accent) as [number, number, number] });
      }
      wake();
      return true;
    },
    carry: () => undefined,
    resting: () => resting,
    wake
  };
}
