import { createPhysicalScene } from "./physical/scene";
import { createStudioGL, type StudioLook } from "./scenes/studioGL";
import { createStarfieldGL, type StarDepth } from "./scenes/starfieldGL";
import { createLiquidMirrorScene } from "./scenes/liquidMirror";
import { blendLight } from "../utils/color";
import type { AuroraOptions } from "./auroraPalette";
import type { MeterSnapshot, VisualizerMode, VisualizerRenderSettings } from "../types/audio";
import { frameIsDue, nextFrameDue, spectrumRise } from "./framePacing";
import { galaxyPalette, rgba, type Rgb } from "./galaxyPalette";
import { MusicDynamics, sectionPace } from "./musicDynamics";
import { createLiquidAuroraScene } from "./scenes/liquidAurora";
import { createParticleBloomScene } from "./scenes/particleBloom";
import { createFieldScene } from "./scenes/fieldScene";
import { createStudioVuScene } from "./scenes/studioVuScene";

// Bar count above which particle effects stop growing (the default bar count).
export const PARTICLE_EFFECT_UNIT_CAP = 90;
/** Glints fade in from this strength, so none pops in at full size. */
const GLINT_THRESHOLD = .5;
/** Bar spectra: a peak above this level may carry a glint for this long after it was set. */
const PEAK_GLINT_LEVEL = .55;
const PEAK_GLINT_MS = 480;
type Glint = { x: number; y: number; size: number; strength: number; color: string };

/** The render settings a scene reads; the options cross to the worker, so they stay plain values. */
export type VisualizerSceneSettings = Pick<VisualizerRenderSettings,
  "smoothing" | "sensitivity" | "barCount" | "barOpacity" | "lineWidth" | "animationSpeed" | "decaySpeed" | "peakHoldMs" | "lowPerformance"
  | "auroraCurl" | "auroraSpeed" | "auroraSpan" | "linearSpectrum"
  | "flashStrength" | "glintAmount" | "accentShare" | "pointerStrength"> & Partial<Pick<VisualizerRenderSettings, "vuReference" | "mechanicalDecaySpeed" | "mechanicalDamping" | "mechanicalStroke" | "sandGather" | "sandScatter" | "fluidViscosity" | "fluidSharpness" | "floatViscosity" | "floatStretch"
  | "historySeconds" | "ridgeHeight" | "petalOpening" | "pollenGain" | "tunnelSpeed" | "tunnelTwist" | "cloudMotion" | "cloudDust" | "spinRate" | "beamGain" | "reedSeconds" | "reedGain">>;

export interface VisualizerSceneOptions {
  sourceKey?: string;
  stopped?: boolean;
  aurora?: AuroraOptions;
  studio?: StudioLook;
  gpuStars?: boolean;
  starDepth?: StarDepth;
  mode: VisualizerMode;
  accent: string;
  settings: VisualizerSceneSettings;
  glowStrength: number;
  playbackActive: boolean;
  backgroundBrightness: number;
  backgroundOpacity: number;
  /** Pointer interaction (see VisualizerPointer); off unless the page enables it. */
  interactive?: boolean;
  /**
   * The page shows the canvas inverted, as ink on a light page (the light
   * theme). Light still adds up as usual; only what must stay dark, the black
   * hole's silhouette, is painted in the colour that inverts back to dark.
   */
  ink?: boolean;
  /**
   * Calm visuals (reduced motion or the app's animations switch off, see
   * visualizerCalm): softer and slower beat flashes, no black-hole shockwaves
   * or galaxy density waves, motion at half speed.
   */
  calm?: boolean;
  /**
   * The music is playing. Defaults to playbackActive; the page passes it
   * separately because ECO always draws as if paused (15 FPS, slow decay)
   * but should still come to rest when the music stops.
   */
  playing?: boolean;
  /** What the visual quality level ("画面质量") lets the canvas spend; see visualizerBudgetOf. */
  budget?: VisualizerBudget;
}

/**
 * The canvas's share of a visual quality level: the backing-store resolution
 * (on the page, see VisualizerHost) and the particle and glint populations
 * (in the scene), relative to the medium level.
 */
export interface VisualizerBudget {
  /** Most device pixels per CSS pixel in the backing store. */
  maxBackingRatio: number;
  /** Most backing-store pixels in all; a large window gets a lower ratio. */
  maxBackingPixels: number;
  /** Stars, dust and motes, relative to medium. */
  particleScale: number;
  /** How many glints may show at once, relative to medium. */
  glintScale: number;
}

/** The medium level's budget: the canvas as it was before levels set one (at most 1.6×, no pixel cap). */
export const DEFAULT_VISUALIZER_BUDGET: VisualizerBudget = { maxBackingRatio: 1.6, maxBackingPixels: Number.POSITIVE_INFINITY, particleScale: 1, glintScale: 1 };

/** Calm visuals: the beat flash is capped at this gain and all motion runs at this share of its speed. */
const CALM_FLASH_GAIN = .35;
const CALM_SPEED = .5;
/**
 * After a pause the motion eases out with this time constant (under 5% of
 * full speed after ~1.4 s) and back in with the other one when playback
 * resumes. Once everything has been still for REST_AFTER_STILL_MS the scene
 * rests: it stops drawing until playback resumes or something wakes it.
 * REST_LATEST_MS after the pause it rests even if something still moves.
 */
const PAUSE_EASE_OUT_SECONDS = .45;
const PAUSE_EASE_IN_SECONDS = .25;
const REST_AFTER_STILL_MS = 1000;
const REST_LATEST_MS = 8000;

/**
 * The pointer over the canvas. x and y are fractions of the canvas box, so the
 * page needs no backing-store sizes. Every press arrives as its own message
 * with `press` set, so a click shorter than a frame is never missed.
 */
export interface VisualizerPointer {
  x: number;
  y: number;
  inside: boolean;
  pressed: boolean;
  press?: boolean;
}

/**
 * Canvas geometry measured on the page. The scene may run in a worker, which
 * has no layout access, so everything it needs about the page arrives here.
 */
export interface VisualizerLayout {
  /** Backing-store size in device pixels. */
  width: number;
  height: number;
  /** Device pixel ratio of the backing store. */
  ratio: number;
  /** The canvas CSS box and the viewport; the black-hole lens aligns the wallpaper with them. */
  left: number;
  top: number;
  cssWidth: number;
  cssHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface VisualizerAudioSource {
  frameId?(): number;
  getFrequencyData(): Uint8Array;
  meters(includeTubeBands?: boolean): MeterSnapshot;
}

export type VisualizerSurface = HTMLCanvasElement | OffscreenCanvas;

/** Pre-rendered instrument body and optional moving parts atlas. */
export interface VisualizerPanelArt {
  panel: ImageBitmap;
  cap?: ImageBitmap;
}

export interface VisualizerScene {
  resize(layout: VisualizerLayout): void;
  setLensImage(image: ImageBitmap | undefined): void;
  /** The wallpaper's background-position in percentages; changing it does not rebuild the scene. */
  setLensFocus(x: number, y: number): void;
  /** The brand mask and surface texture atlas are owned by the host or worker. */
  setLogo?(image: ImageBitmap | undefined, finishes?: ImageBitmap): void;
  /** Instrument artwork owned by the host or worker. */
  setPanelArt?(art: VisualizerPanelArt | undefined): void;
  draw(now: number, audio: VisualizerAudioSource): void;
  pointer(state: VisualizerPointer): void;
  /**
   * Applies new options to the running scene: the galaxy keeps its angle, the
   * stars their places and the beat tracker its history. Returns false when
   * the change needs a new scene (see visualizerSceneStructure).
   */
  update(options: VisualizerSceneOptions): boolean;
  /** What a scene rebuilt for new options takes over from this one. */
  carry(): VisualizerSceneCarry | undefined;
  /**
   * True once the music is paused and the picture has come to a stop: draw()
   * then does nothing, so the caller may stop its frame loop. New options,
   * the pointer, a resize, a new lens image or wake() bring it back.
   */
  resting(): boolean;
  wake(): void;
  /**
   * Why this scene cannot draw (a GL scene whose context or shaders could not
   * be made); undefined while it can. Fallback uses a fresh canvas.
   */
  failure?(): string | undefined;
  /** Releases GPU resources; safe to call more than once. */
  dispose?(): void;
  /** Only on final canvas detach. A scene rebuild reuses its context. */
  releaseContext?(): void;
}

/** Modes drawn with WebGL2: they need GPU acceleration and are off in the global low-performance mode. */
export const FIELD_MODES: readonly VisualizerMode[] = ["auroraMountains", "luminousBloom", "particleTunnel", "nebulaStorm", "pulsar"];
export const GL_VISUALIZER_MODES: readonly VisualizerMode[] = ["particleBloom", "liquidAurora", "cymatics", "ferrofluid", "floatingFerrofluid", ...FIELD_MODES];

/** State a rebuilt scene continues from, so a rebuild does not restart the motion or the beat learning. */
export interface VisualizerSceneCarry {
  music: MusicDynamics;
  galaxyLayerAngles: number[];
  galaxyCorePhase: number;
  galaxyRotationVelocity: number;
  starfieldPace: number;
  flight?: {
    stars: Array<{ x:number; y:number; z:number; previousZ:number; size:number; twinkle:number; twinkleSpeed:number; response:number; frequency:number; pace:number }>;
    rolls: (readonly [number,number])[];
    distance:number; steerX:number; steerY:number; hold:number; presence:number; motion:number; lastDraw:number;
  };
}

const PARTICLE_MODES: readonly VisualizerMode[] = ["waveform", "particles", "pulse"];

/**
 * The options a scene is built around: its mode and particle populations.
 * Every other option reaches a running scene through update().
 */
export function visualizerSceneStructure(options: VisualizerSceneOptions) {
  const particles = PARTICLE_MODES.includes(options.mode);
  return [
    options.mode, Boolean(options.aurora?.liquid), Boolean(options.gpuStars), Boolean(options.studio),
    Boolean(options.settings.lowPerformance),
    particles ? Math.min(options.settings.barCount, PARTICLE_EFFECT_UNIT_CAP) : 0,
    particles ? particleScaleOf(options) : 1
  ].join("|");
}

/** The quality level's particle scale, kept to a sane range. */
const particleScaleOf = (options: VisualizerSceneOptions) => {
  const scale = options.budget?.particleScale;
  return Number.isFinite(scale) ? Math.max(.25, Math.min(2, scale as number)) : 1;
};
const glintScaleOf = (options: VisualizerSceneOptions) => {
  const scale = options.budget?.glintScale;
  return Number.isFinite(scale) ? Math.max(0, Math.min(3, scale as number)) : 1;
};

export function visualizerTargetFps(options: Pick<VisualizerSceneOptions, "playbackActive" | "settings">) {
  return !options.playbackActive ? 15 : options.settings.lowPerformance ? 30 : 60;
}

const createLayer = (): VisualizerSurface => typeof OffscreenCanvas === "function"
  ? new OffscreenCanvas(1, 1)
  : document.createElement("canvas");

/** Small seeded generator: the galaxy's cached dust is rebaked (new colour, new size) with the same stars. */
const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let value = seed;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

/** A theme colour (#rgb, #rrggbb or rgb()) as RGB; anything else falls back to the default cyan. */
export const parseAccent = (value: string): Rgb => {
  const functional = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(value.trim());
  if (functional) return [1, 2, 3].map(index => Math.max(0, Math.min(255, Math.round(Number(functional[index]))))) as unknown as Rgb;
  const hex = value.replace("#", "");
  const expanded = hex.length === 3 ? hex.split("").map(digit => digit + digit).join("") : hex;
  const parsed = /^[0-9a-f]{6}$/i.test(expanded) ? Number.parseInt(expanded, 16) : Number.NaN;
  return Number.isFinite(parsed) ? [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255] : [48, 211, 225];
};

/** The bar spectra's top frequency (above it the analyser mostly reads its noise floor). */
const SPECTRUM_TOP_HZ = 12000;
/** The lowest bins (bass, ~94 Hz each at 48 kHz) are drawn as this many pairs of identical bars. */
const SPECTRUM_BASS_PAIRS = 4;
/** Treble tilt, analyser bytes per octave above 1 kHz (80 dB over 255: about 3.8 dB); the bass is lowered down to two octaves' worth. */
const SPECTRUM_TILT_PER_OCTAVE = 12;
/** The per-bar quiet-level floor climbs over this long and drops over this long (seconds). */
const SPECTRUM_FLOOR_RISE = 3, SPECTRUM_FLOOR_FALL = .4;
/** Expander: a bar shows (level - share × floor) × gain, so steady sound sinks and changes jump. */
const SPECTRUM_FLOOR_SHARE = .7, SPECTRUM_GAIN = 1.8;
/**
 * Headroom (2.18.42): when the row's drawn mean, followed over seconds, goes
 * above this, the whole row is turned down to it; it is never turned up.
 */
const SPECTRUM_ROW_LIMIT = .3, SPECTRUM_LIMIT_ATTACK = 1.5, SPECTRUM_LIMIT_RELEASE = 4;
/** Heights above this bend over softly towards the top instead of pinning there. */
const SPECTRUM_KNEE = .7;

/** What barSpectrumLevels keeps between frames; start with {} and keep it for the scene's life. */
export interface BarSpectrumState {
  bars?: number; bins?: number; rate?: number;
  from?: Int16Array; to?: Int16Array; tilt?: Float32Array;
  floor?: Float32Array; out?: Float32Array; fresh?: boolean;
  /** The row's drawn mean, followed slowly, for the headroom. */
  rowLevel?: number;
}

/**
 * The bar spectra's heights (0 to just under 1, sensitivity included) from the 256 smoothed bins.
 *
 * 2.18.40 spread ~10 bass bins over ~48 bars by interpolation, so neighbouring
 * bars rose and fell together like smooth hills and sat at twice the old
 * height: the bounce was gone. Measured on the 12 songs in tuning/captures,
 * this layout and expander bring the neighbours back apart (0.62 of moves
 * shared, old linear 0.55, 2.18.40 0.91), let the bars rest low (row mean 0.21)
 * and give every third of the row about twice the old hits per second, while
 * the right half no longer sleeps.
 *
 * Layout: no bin is interpolated or read by two bars, except the lowest bins,
 * drawn as identical pairs so the bass keeps 8 bars; then one bin per bar
 * while a log scale would be finer than a bin; then log bands up to 12 kHz,
 * each showing its loudest bin.
 * Level: a 2-byte noise gate (the app's byte smoothing leaves 1–2 bytes after
 * the music stops), a treble tilt faded in over the first bytes, then an
 * expander against a slow per-bar floor. Time constants use dt, so the frame
 * rate does not matter.
 * Headroom (2.18.42): the native host's spectrum (512-point Hann scaled by
 * N/2) reads about 35–40 bytes hotter than the Web Audio frames this was tuned
 * on, small FFT sizes read hotter too, and the sensitivity multiplies on top,
 * so the bars and their peak marks sat at the top (user). The row is now
 * turned down, never up, once its slowly followed mean passes 0.3 (quiet music
 * stays quiet), and heights above 0.7 bend softly towards the top. On the 12
 * songs at native scale and 2× sensitivity, peak marks at the top went from
 * 42% of the time to about 1%, with about 1.9 hits per bar per second.
 */
export function barSpectrumLevels(data: ArrayLike<number>, bars: number, sampleRate: number, state: BarSpectrumState, dt: number, sensitivity = 1): Float32Array {
  const bins = data.length, rate = sampleRate || 48000;
  if (state.bars !== bars || state.bins !== bins || state.rate !== rate || !state.out) {
    const hzPerBin = rate / 2 / Math.max(1, bins);
    const topBin = Math.max(2, Math.min(bins - 1, Math.round(SPECTRUM_TOP_HZ / hzPerBin)));
    const pairs = Math.min(SPECTRUM_BASS_PAIRS, Math.floor(bars / 4));
    const rest = bars - pairs * 2;
    // One bin per bar until a log band from here to the top would be wider than a bin.
    let linear = 0;
    while (linear < rest - 2 && (pairs + linear) * Math.log(topBin / (pairs + linear)) / (rest - linear) < 1) linear++;
    const first = pairs + linear;
    const from = new Int16Array(bars), to = new Int16Array(bars), tilt = new Float32Array(bars);
    for (let i = 0; i < pairs * 2; i++) { from[i] = i >> 1; to[i] = from[i] + 1; }
    for (let j = 0; j < rest; j++) {
      const i = pairs * 2 + j;
      let a = pairs + j, b = a + 1;
      if (j >= linear) {
        a = Math.round(first * (topBin / first) ** ((j - linear) / (rest - linear)));
        b = Math.max(a + 1, Math.round(first * (topBin / first) ** ((j + 1 - linear) / (rest - linear))));
      }
      if (i > pairs * 2 && a < to[i - 1]) a = to[i - 1];
      from[i] = Math.max(0, Math.min(bins - 1, a));
      to[i] = Math.min(bins, Math.max(from[i] + 1, b));
    }
    for (let i = 0; i < bars; i++) tilt[i] = SPECTRUM_TILT_PER_OCTAVE * Math.max(-2, Math.log2((from[i] + to[i]) / 2 * hzPerBin / 1000));
    Object.assign(state, { bars, bins, rate, from, to, tilt, floor: new Float32Array(bars), out: new Float32Array(bars), fresh: true });
  }
  const from = state.from!, to = state.to!, tilt = state.tilt!, floor = state.floor!, out = state.out!;
  const up = 1 - Math.exp(-dt / SPECTRUM_FLOOR_RISE), down = 1 - Math.exp(-dt / SPECTRUM_FLOOR_FALL);
  const scale = Math.max(0, sensitivity) / 255;
  let mean = 0;
  for (let i = 0; i < bars; i++) {
    let x = 0;
    for (let bin = from[i]; bin < to[i]; bin++) if (data[bin] > x) x = data[bin];
    x = x > 2 ? x - 2 : 0;
    x += tilt[i] * Math.max(0, Math.min(1, (x - 1) / 6));
    if (x < 0) x = 0;
    // The first frame starts the floor at the current level, so a new scene does not burst.
    if (state.fresh) floor[i] = x;
    floor[i] += (x - floor[i]) * (x < floor[i] ? down : up);
    const y = (x - SPECTRUM_FLOOR_SHARE * floor[i]) * SPECTRUM_GAIN;
    out[i] = y > 0 ? y * scale : 0;
    mean += out[i];
  }
  mean /= Math.max(1, bars);
  if (state.fresh || state.rowLevel === undefined) state.rowLevel = mean;
  state.rowLevel += (mean - state.rowLevel) * (1 - Math.exp(-dt / (mean > state.rowLevel ? SPECTRUM_LIMIT_ATTACK : SPECTRUM_LIMIT_RELEASE)));
  const gain = state.rowLevel > SPECTRUM_ROW_LIMIT ? SPECTRUM_ROW_LIMIT / state.rowLevel : 1;
  for (let i = 0; i < bars; i++) {
    const height = out[i] * gain;
    out[i] = height > SPECTRUM_KNEE ? SPECTRUM_KNEE + (1 - SPECTRUM_KNEE) * (1 - Math.exp(-(height - SPECTRUM_KNEE) / (1 - SPECTRUM_KNEE))) : height;
  }
  state.fresh = false;
  return out;
}

/**
 * A theme colour change fades over this long. The colour strings are rebuilt
 * in this many steps (about every 50 ms, small enough to read as a smooth
 * fade, without rebuilding them every frame); the galaxy's cross-fade between
 * its old and new arm textures is only an alpha and moves every frame.
 */
const ACCENT_FADE_SECONDS = 1.2;
const ACCENT_FADE_STEPS = 24;

/**
 * Builds one visualizer: its particle populations, smoothing state and frame
 * pacing. It only draws; the caller supplies layout, audio data and the frame
 * clock, so the same scene runs on the page or inside the visualizer worker.
 */
export function createVisualizerScene(
  canvas: VisualizerSurface,
  initialOptions: VisualizerSceneOptions,
  onFps?: (fps: number) => void,
  carried?: VisualizerSceneCarry,
  /** A rare event worth the application log (a lost context, a quality step, a slow repaint). */
  onNote?: (message: string) => void
): VisualizerScene {
  // Scenes with their own drawing are picked before any context is taken from the canvas.
  if (FIELD_MODES.includes(initialOptions.mode))
    return createFieldScene(canvas,initialOptions,onFps);
  if (initialOptions.mode === "musicBox" || initialOptions.mode === "mechanicalSpectrum" || initialOptions.mode === "cymatics" || initialOptions.mode === "ferrofluid" || initialOptions.mode === "floatingFerrofluid") return createPhysicalScene(canvas, initialOptions, onFps, onNote);
  if (initialOptions.mode === "mirror" && initialOptions.aurora?.liquid) {
    return createLiquidMirrorScene(canvas, initialOptions, { visualizerTargetFps, barSpectrumLevels }, onFps);
  }
  if (initialOptions.mode === "studioVu") {
    return createStudioVuScene(canvas, initialOptions, { visualizerTargetFps, visualizerSceneStructure }, onFps);
  }
  if (initialOptions.mode === "liquidAurora") {
    return createLiquidAuroraScene(canvas, initialOptions, { visualizerTargetFps, visualizerSceneStructure, parseAccent }, onFps);
  }
  if (initialOptions.mode === "particleBloom") {
    return createParticleBloomScene(canvas, initialOptions, { visualizerTargetFps, visualizerSceneStructure, parseAccent }, onFps);
  }
  let options = initialOptions;
  const { mode } = options;
  // A copy that update() writes new slider values into; MusicDynamics reads it live.
  const settings: VisualizerSceneSettings = { ...options.settings };
  let interactive = Boolean(options.interactive);
  // Choose before binding a context. A failed GL canvas is replaced by the host.
  const useGL = mode === "particles" && options.gpuStars && !settings.lowPerformance;
  const studio = options.studio && !settings.lowPerformance && ["waveform","pulse","spectrum","radial"].includes(mode)
    ? createStudioGL(canvas,options) : undefined;
  const surface2D = useGL || studio ? null : canvas.getContext("2d", { alpha: true }) as unknown as CanvasRenderingContext2D | null;
  if (!surface2D && !useGL && !studio) return { resize() {}, setLensImage() {}, setLensFocus() {}, draw() {}, pointer() {}, update: () => true, carry: () => undefined, resting: () => true, wake() {} };
  let lensBackground: ImageBitmap | undefined;
  const lensFocus = { x: 50, y: 50 };
  let layout: VisualizerLayout = {
    width: 1, height: 1, ratio: 1, left: 0, top: 0, cssWidth: 1, cssHeight: 1, viewportWidth: 1, viewportHeight: 1
  };
  const size = { width: 1, height: 1 };
  /** A tuning-panel value, or its default when missing or invalid; clamped to the slider's range. */
  const tuning = (value: number | undefined, fallback: number, minimum: number, maximum: number) =>
    Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value as number)) : fallback;
  // Tuning amounts; update() re-reads them (see readTuning).
  let flashGain = 1;
  let accentShare = .65;
  let pointerGain = 1;
  let calm = false;
  // The motion speed before the pause easing; each frame sets settings.animationSpeed to it times `motion`.
  let animationSpeedBase = 1;
  // Runs once after every new settings copy (it scales the copied speed in place).
  const readTuning = () => {
    calm = Boolean(options.calm);
    flashGain = tuning(settings.flashStrength, 1, 0, 2);
    accentShare = tuning(settings.accentShare, .65, .3, .95);
    pointerGain = tuning(settings.pointerStrength, 1, .25, 2);
    if (calm) {
      flashGain = Math.min(CALM_FLASH_GAIN, flashGain);
      settings.animationSpeed *= CALM_SPEED;
    }
    animationSpeedBase = settings.animationSpeed;
  };
  readTuning();
  // The colour on screen. A theme colour change steps it towards the new one
  // (see startAccentFade); the CSS string is the theme value once it arrives.
  let accent = options.accent;
  let [accentRed, accentGreen, accentBlue] = parseAccent(accent);
  const galaxyAccent = (alpha: number) => `rgba(${accentRed},${accentGreen},${accentBlue},${alpha})`;
  // Galaxy colours: blue-white arms, a warm bulge and a few jewel stars in the
  // opposite hue, all derived from the accent (see galaxyPalette).
  const palette = galaxyPalette([accentRed, accentGreen, accentBlue]);
  type GalaxyTint = "warm" | "ice" | "accent";
  const galaxyTints: readonly GalaxyTint[] = ["warm", "ice", "accent"];
  // Old warm stars crowd the inner disk; young blue-white ones light the arms.
  const pickGalaxyTint = (normalizedRadius: number, roll = Math.random()): GalaxyTint => {
    const warmShare = Math.max(0, Math.min(.6, 1 - normalizedRadius * 2.2));
    if (roll < warmShare) return "warm";
    const rest = (roll - warmShare) / Math.max(.001, 1 - warmShare);
    return rest < .6 ? "ice" : "accent";
  };
  const starsPerEffectUnit = settings.lowPerformance ? 4 : 8;
  // Particle populations follow the bar setting only up to the default. The
  // spectrum may use up to 160 bars, but at that setting the starfield,
  // galaxy and black hole drew ~78% more particles and visibly stuttered.
  // The visual quality level scales every population (a new level builds a new scene).
  const particleUnits = Math.min(settings.barCount, PARTICLE_EFFECT_UNIT_CAP) * particleScaleOf(options);
  const starCount = Math.max(96, Math.round(particleUnits * starsPerEffectUnit));
  let starEffectSize = .5 + settings.lineWidth / 3;
  // Thumbnails keep the same distributions with a thinner population.
  const particleCount = starCount;
  // Each star submits one instance and at most one extra glint.
  const gpu = useGL ? createStarfieldGL(canvas, particleCount * 2) : undefined;
  const flight = mode === "particles" ? carried?.flight : undefined;
  const particles = flight?.stars.length === particleCount ? flight.stars : Array.from({ length: particleCount }, (_, index) => ({
    x: (Math.random() - .5) * 2.2,
    y: (Math.random() - .5) * 1.45,
    z: .04 + (index / particleCount) * .96,
    previousZ: .04 + (index / particleCount) * .96,
    size: .26 + Math.random() * .84,
    twinkle: Math.random() * Math.PI * 2,
    twinkleSpeed: 1.3 + Math.random() * 6.7,
    response: .25 + Math.random() * .95,
    frequency: Math.floor(Math.random() * 96),
    /** Starfield flight speed factor, eased towards its band's level. */
    pace: .8
  }));
  const coreMoteCount = settings.lowPerformance
    ? Math.max(36, Math.round(particleUnits * .8))
    : Math.max(64, Math.round(particleUnits * 1.4));
  const coreMotes = Array.from({ length: coreMoteCount }, () => ({
    angle: Math.random() * Math.PI * 2,
    radius: .5 + Math.random() * .62,
    speed: (.16 + Math.random() * .42) * (Math.random() > .24 ? 1 : -1),
    tilt: -.72 + Math.random() * 1.44,
    size: .22 + Math.random() * .76,
    phase: Math.random() * Math.PI * 2,
    response: .25 + Math.random() * .75
  }));
  const galaxyDustPerEffectUnit = settings.lowPerformance ? 8 : 24;
  const galaxyDustCount = Math.max(192, Math.round(particleUnits * galaxyDustPerEffectUnit));
  const galaxyLiveStarsPerEffectUnit = settings.lowPerformance ? 3 : 6;
  const galaxyLiveStarCount = Math.max(120, Math.round(particleUnits * galaxyLiveStarsPerEffectUnit));
  const galaxyLiveStars = Array.from({ length: galaxyLiveStarCount }, (_, index) => {
    const radius = .06 + Math.pow(Math.random(), .72) * .92;
    const layer = radius < .36 ? 0 : radius < .68 ? 1 : 2;
    const arm = index % 4;
    const armScatter = (Math.random() + Math.random() + Math.random() - 1.5) * (.09 + radius * .11);
    const ridgeBand = Math.min(1, Math.max(0, (radius - .2) / .05))
      * Math.min(1, Math.max(0, (.85 - radius) / .05));
    const ridgeCenter = Math.max(0, 1 - Math.abs(armScatter) / (.05 + radius * .045));
    return {
      radius,
      layer,
      angle: arm * Math.PI / 2 + radius * 5.65 + armScatter,
      radialScatter: (Math.random() - .5) * (.025 + radius * .055),
      size: .28 + Math.random() * .92,
      phase: Math.random() * Math.PI * 2,
      twinkleSpeed: .65 + Math.random() * 2.8,
      response: .25 + Math.random() * .75,
      frequency: Math.floor(Math.random() * 112),
      ridgeLift: 1 + ridgeBand * ridgeCenter * .16,
      tint: pickGalaxyTint(radius),
      /** Eased displacement from the passing click wave. */
      pullX: 0,
      pullY: 0
    };
  });
  // Drawn one colour at a time: four fill-style changes per frame, not one per star.
  const galaxyLiveStarGroups = galaxyTints.map(tint => ({
    tint,
    color: rgba(palette[tint], 1),
    stars: galaxyLiveStars.filter(star => star.tint === tint)
  }));
  const galaxyBackgroundGroups = [
    { tint: "ice" as GalaxyTint, color: rgba(palette.ice, 1), stars: particles.filter((_, index) => index % 10 < 6) },
    { tint: "warm" as GalaxyTint, color: rgba(palette.warm, 1), stars: particles.filter((_, index) => index % 10 >= 6 && index % 10 < 9) },
    { tint: "accent" as GalaxyTint, color: accent, stars: particles.filter((_, index) => index % 10 === 9) }
  ];
  const galaxyOrbitMoteCount = settings.lowPerformance
    ? Math.max(42, Math.round(particleUnits * .9))
    : Math.max(84, Math.round(particleUnits * 1.7));
  const galaxyOrbitMotes = Array.from({ length: galaxyOrbitMoteCount }, () => ({
    angle: Math.random() * Math.PI * 2,
    radius: .68 + Math.pow(Math.random(), .72) * .52,
    speed: (.035 + Math.random() * .085) * (Math.random() > .16 ? 1 : -.58),
    tilt: -.58 + Math.random() * 1.16,
    size: .24 + Math.random() * .72,
    phase: Math.random() * Math.PI * 2,
    response: .25 + Math.random() * .75,
    frequency: Math.floor(Math.random() * 112),
    pullX: 0,
    pullY: 0
  }));
  const galaxyInnerOrbitMoteCount = settings.lowPerformance
    ? Math.max(32, Math.round(particleUnits * .65))
    : Math.max(64, Math.round(particleUnits * 1.2));
  const galaxyInnerOrbitMotes = Array.from({ length: galaxyInnerOrbitMoteCount }, () => ({
    angle: Math.random() * Math.PI * 2,
    radius: .12 + Math.pow(Math.random(), .8) * .58,
    speed: (.055 + Math.random() * .13) * (Math.random() > .12 ? 1 : -.52),
    tilt: -.46 + Math.random() * .92,
    size: .2 + Math.random() * .64,
    phase: Math.random() * Math.PI * 2,
    response: .28 + Math.random() * .72,
    frequency: Math.floor(Math.random() * 112),
    pullX: 0,
    pullY: 0
  }));
  // Starfield and black hole colours, from the same palette as the galaxy.
  // Black hole: warm stars crowd the event horizon as the galaxy's crowd its
  // bulge, blue-white and accent ones fill the field, a few jewel stars sit
  // further out, and the motes run warm inside and accent outside.
  // Starfield: there is no centre to measure from, so fixed shares, mostly
  // the accent (65%) with blue-white (22%), warm (11%) and jewel (2%) stars
  // as accents; with the other colours dominant it no longer read as the theme.
  // Drawn after the galaxy's populations so its layout stays as it was.
  type StarTint = GalaxyTint | "jewel";
  const starTints: readonly StarTint[] = ["warm", "ice", "accent", "jewel"];
  const starTintColors: Record<StarTint, string> = {
    warm: rgba(palette.warm, 1), ice: rgba(palette.ice, 1), accent, jewel: rgba(palette.nebula, 1)
  };
  const tintedField = mode === "particles" || mode === "pulse";
  // Fixed per star, so a black-hole star keeps its colour when the window
  // (and with it the star's distance from the hole) changes size.
  const fieldRolls = flight?.rolls.length === particleCount ? flight.rolls : tintedField ? particles.map(() => [Math.random(), Math.random()] as const) : [];
  // Drawn one colour at a time, like the galaxy's live stars.
  const fieldTintGroups = starTints.map(tint => ({ tint, color: starTintColors[tint], stars: [] as typeof particles }));
  const assignFieldTints = () => {
    fieldTintGroups.forEach(group => { group.stars.length = 0; });
    // Measured against the black hole's orbit as drawn, so the warm zone hugs
    // the hole at any window shape; it fades out about 1.3 orbits out.
    const warmReach = Math.max(1, Math.min(size.width, size.height) * .35 * (.72 + settings.lineWidth * .19) * 2.8);
    fieldRolls.forEach(([jewelRoll, tintRoll], index) => {
      const star = particles[index];
      let tint: StarTint;
      if (mode === "pulse") {
        const radius = Math.hypot(star.x * size.width * .46, star.y * size.height * .66) / warmReach;
        tint = radius > .45 && jewelRoll < .02 ? "jewel" : pickGalaxyTint(radius, tintRoll);
      } else {
        // The tuning panel sets the accent's share; the rest keeps warm to blue-white at 1:2.
        const others = 1 - .02 - accentShare;
        tint = tintRoll < .02 ? "jewel" : tintRoll < .02 + others / 3 ? "warm" : tintRoll < .02 + others ? "ice" : "accent";
      }
      fieldTintGroups[starTints.indexOf(tint)].stars.push(star);
    });
  };
  const moteTintGroups = starTints.map(tint => ({ tint, color: starTintColors[tint], motes: [] as typeof coreMotes }));
  if (mode === "pulse") coreMotes.forEach(mote => {
    const tint: StarTint = mote.radius < .72
      ? (Math.random() < .65 ? "warm" : "accent")
      : (Math.random() < .6 ? "accent" : "ice");
    moteTintGroups[starTints.indexOf(tint)].motes.push(mote);
  });
  let galaxyLayers = Array.from({ length: 3 }, createLayer);
  let galaxyFogLayer = createLayer();
  /** The previous colour's arm textures while a theme colour change fades them out. */
  let fadingGalaxyLayers: VisualizerSurface[] | undefined;
  let fadingGalaxyFogLayer: VisualizerSurface | undefined;
  /** How far the arm textures have faded to the current set (1 when no change is under way). */
  let galaxyLayerMix = 1;
  /** A setting baked into the arm textures changed; they are rebaked at most a few times a second. */
  let galaxyLayersStale = false;
  let galaxyLayersBakedAt = 0;
  /** The arms were rebaked (resized) during a colour fade, in the colour shown at that moment. */
  let galaxyBakedMidFade = false;
  const galaxyLayerSeed = mode === "waveform" ? Math.floor(Math.random() * 4294967296) : 0;
  let galaxyLayerSize = 0;
  let frame = 0;
  let lastDraw = flight?.lastDraw ?? 0;
  let nextDue = 0;
  let fpsStarted = performance.now();
  let fpsFrames = 0;
  // Pause: the motion eases out, then the scene rests (see VisualizerScene.resting).
  const playingOf = (value: VisualizerSceneOptions) => value.playing ?? value.playbackActive;
  /** 0 when stopped, 1 at full speed; scales every motion speed (settings.animationSpeed). */
  let motion = flight?.motion ?? (playingOf(options) ? 1 : 0);
  /** Paused from full speed: keep the playing frame rate until the motion has eased out. */
  let easingOut = false;
  /** Seconds of motion so far (speed included): twinkles and breathing stop with it. */
  let animationClock = -1;
  let pausedAt = -1;
  let stillSince = -1;
  let resting = false;
  let barsChecksum = -1;
  const wake = () => {
    if (resting) lastDraw = 0;
    resting = false;
    pausedAt = -1;
    stillSince = -1;
  };
  const displayedBars: number[] = [];
  // Many stars share a bin. Evaluate the frequency crossover just once per bin.
  const starDetail = new Float32Array(128);
  /** The bar spectra's logarithmic band levels (analyser bytes), filled each frame. */
  let bandLevels = new Float32Array(256);
  /** barSpectrumLevels' layout and per-bar floors; kept while the scene updates in place. */
  const barSpectrum: BarSpectrumState = {};
  /** The radial ring's bass swell (0–1). */
  let radialBass = 0;
  // Beat, band and per-bin levels for the galaxy, starfield and black hole.
  const music = new MusicDynamics(settings);
  if (carried) music.continueFrom(carried.music);
  music.calm = calm;
  let displayedPulseEnergy = 0;
  let pulseMidLevel = 0;
  let pulseHighLevel = 0;
  let pulseCoreMotion = 0;
  let pulseCoreVelocity = 0;
  let pulseBeatApplied = 0;
  const pulseShockwaves: Array<{ progress: number; strength: number; tilt: number; radius: number }> = [];
  let galaxyLow = 0;
  let galaxyMid = 0;
  let galaxyHigh = 0;
  let galaxyCorePhase = carried?.galaxyCorePhase ?? 0;
  let distance = carried?.flight?.distance ?? 0;
  let starfieldPace = carried?.starfieldPace ?? .13;
  let galaxyRotationVelocity = carried?.galaxyRotationVelocity ?? .055 * settings.animationSpeed;
  const galaxyLayerAngles = carried ? [...carried.galaxyLayerAngles] : [0, .73, 1.41];
  let galaxyWaveProgress = 2;
  let galaxyWaveStrength = 0;
  const peakBars: number[] = [];
  const peakTimes: number[] = [];
  // Pointer interaction. Every effect eases in and out and stays a step below
  // the music: hovering steers or bends, a press sends one short impulse, and
  // with no pointer over the canvas the scene draws exactly as before.
  const pointer: VisualizerPointer = { x: .5, y: .5, inside: false, pressed: false };
  const pendingPresses: Array<{ x: number; y: number }> = [];
  /** 0–1 while the pointer is over the canvas. */
  let pointerPresence = flight?.presence ?? 0;
  /** 0–1 while a press is held: the starfield's warp. */
  let pointerHold = flight?.hold ?? 0;
  let starfieldSteerX = flight?.steerX ?? 0;
  let starfieldSteerY = flight?.steerY ?? 0;
  /** Density waves sent out by presses on the galaxy. */
  const galaxyPressWaves: Array<{ x: number; y: number; age: number }> = [];
  const GALAXY_WAVE_SECONDS = 1.9;
  /** Matter dropped into the black hole: it spirals in and is swallowed. */
  const pulseInfall: Array<{ radius: number; angle: number; speed: number; size: number; x: number; y: number; drawn: boolean }> = [];
  /** Accretion flare from swallowed matter, on top of the music's own. */
  let pulseFeed = 0;
  // The GPU black hole's disk clock: its orbit speed follows section loudness.
  let pulseDiskClock = -1;
  /**
   * The black hole's pointer lens trails the pointer on a damped spring (in
   * canvas fractions): it lags a little, swings slightly past and settles,
   * instead of sticking to the cursor.
   */
  const pulseLens = { x: .5, y: .5, velocityX: 0, velocityY: 0 };
  const LENS_FREQUENCY = 2 * Math.PI * 1.1;
  const LENS_DAMPING = .62;
  const followPulseLens = (dt: number) => {
    if (pointerPresence < .02) {
      // Nothing to trail: wait where the pointer will next appear.
      pulseLens.x = pointer.x; pulseLens.y = pointer.y;
      pulseLens.velocityX = pulseLens.velocityY = 0;
      return;
    }
    // Small fixed steps keep the spring stable through a long frame.
    const steps = Math.max(1, Math.ceil(dt * 240));
    const step = dt / steps;
    for (let index = 0; index < steps; index++) {
      pulseLens.velocityX += (LENS_FREQUENCY * LENS_FREQUENCY * (pointer.x - pulseLens.x) - 2 * LENS_DAMPING * LENS_FREQUENCY * pulseLens.velocityX) * step;
      pulseLens.velocityY += (LENS_FREQUENCY * LENS_FREQUENCY * (pointer.y - pulseLens.y) - 2 * LENS_DAMPING * LENS_FREQUENCY * pulseLens.velocityY) * step;
      pulseLens.x += pulseLens.velocityX * step;
      pulseLens.y += pulseLens.velocityY * step;
    }
  };
  let pulseFeedWaveAt = -Infinity;
  const pointerState = (state: VisualizerPointer) => {
    if (!interactive || (mode === "waveform" && !state.press)) return;
    wake();
    pointer.x = Math.max(0, Math.min(1, state.x));
    pointer.y = Math.max(0, Math.min(1, state.y));
    pointer.inside = mode !== "waveform" && state.inside;
    pointer.pressed = pointer.inside && state.pressed;
    if (state.press && state.inside) {
      pendingPresses.push({ x: pointer.x, y: pointer.y });
      if (pendingPresses.length > 4) pendingPresses.shift();
    }
  };

  const rebuildGalaxyLayers = (force = false) => {
    if (mode !== "waveform" || studio) return;
    const nextSize = Math.max(96, Math.ceil(Math.min(size.width, size.height) * 1.16));
    if (nextSize === galaxyLayerSize && !force) return;
    if (nextSize !== galaxyLayerSize) {
      // A colour fade's outgoing textures have the old size; their part of the fade ends here.
      fadingGalaxyLayers = undefined;
      fadingGalaxyFogLayer = undefined;
      galaxyLayerMix = 1;
      if (accentFade < 1) galaxyBakedMidFade = true;
    }
    galaxyLayerSize = nextSize;
    galaxyLayersStale = false;
    // The same dust every time: a rebake for a new colour or effect size
    // changes how the stars look, never where they are.
    const layerRandom = seededRandom(galaxyLayerSeed);
    const layerRanges = [[.04, .42], [.27, .73], [.56, 1]] as const;
    const layerWeights = [.3, .38, .32];
    const maximumRadius = nextSize * .43;
    galaxyFogLayer.width = nextSize;
    galaxyFogLayer.height = nextSize;
    const fogLayerContext = galaxyFogLayer.getContext("2d", { alpha: true }) as unknown as CanvasRenderingContext2D;
    fogLayerContext.clearRect(0, 0, nextSize, nextSize);
    fogLayerContext.globalCompositeOperation = "lighter";
    fogLayerContext.lineCap = "round";
    fogLayerContext.lineJoin = "round";
    // Each arm is one continuous curve, offset slightly to trace its glowing
    // leading edge and its darker inner dust lane.
    const armPath = (arm: number, angleOffset = 0) => {
      const path = new Path2D();
      for (let sample = 0; sample <= 96; sample++) {
        const normalizedRadius = .055 + sample / 96 * .925;
        const angle = arm * Math.PI / 2 + normalizedRadius * 5.65 + angleOffset;
        const radius = maximumRadius * normalizedRadius;
        const cloudX = nextSize / 2 + Math.cos(angle) * radius;
        const cloudY = nextSize / 2 + Math.sin(angle) * radius;
        sample ? path.lineTo(cloudX, cloudY) : path.moveTo(cloudX, cloudY);
      }
      return path;
    };
    // Two clean, heavily blurred tones: a narrow accent haze and a blue-white
    // spine. Extra hues, nebula edges and cut-out dust lanes muddied the arms.
    const fogPasses = [
      { width: .16, blur: .055, color: galaxyAccent(.09) },
      { width: .045, blur: .014, color: rgba(palette.ice, .1) }
    ];
    for (let arm = 0; arm < 4; arm++) {
      const armFogPath = armPath(arm);
      fogPasses.forEach((pass) => {
        fogLayerContext.filter = `blur(${Math.max(.7, maximumRadius * pass.blur)}px)`;
        fogLayerContext.lineWidth = maximumRadius * pass.width;
        fogLayerContext.strokeStyle = pass.color;
        fogLayerContext.stroke(armFogPath);
      });
    }
    fogLayerContext.filter = "none";
    // Fade the continuous ribbons along their length as well as across their
    // width. This removes visible round caps and lets the haze grow out of
    // the inner galaxy before dissolving toward the outer edge.
    fogLayerContext.globalCompositeOperation = "destination-in";
    fogLayerContext.globalAlpha = 1;
    const fogLengthFade = fogLayerContext.createRadialGradient(
      nextSize / 2, nextSize / 2, maximumRadius * .06,
      nextSize / 2, nextSize / 2, maximumRadius * 1.08
    );
    fogLengthFade.addColorStop(0, "transparent");
    fogLengthFade.addColorStop(.12, "rgba(255,255,255,.08)");
    fogLengthFade.addColorStop(.24, "rgba(255,255,255,.58)");
    fogLengthFade.addColorStop(.48, "rgba(255,255,255,.82)");
    fogLengthFade.addColorStop(.72, "rgba(255,255,255,.66)");
    fogLengthFade.addColorStop(.88, "rgba(255,255,255,.24)");
    fogLengthFade.addColorStop(1, "transparent");
    fogLayerContext.fillStyle = fogLengthFade;
    fogLayerContext.fillRect(0, 0, nextSize, nextSize);
    // The warm bulge light the arms grow out of.
    fogLayerContext.globalCompositeOperation = "lighter";
    const bulge = fogLayerContext.createRadialGradient(nextSize / 2, nextSize / 2, 0, nextSize / 2, nextSize / 2, maximumRadius * .34);
    bulge.addColorStop(0, rgba(palette.core, .34));
    bulge.addColorStop(.35, rgba(palette.warm, .16));
    bulge.addColorStop(.7, galaxyAccent(.05));
    bulge.addColorStop(1, "transparent");
    fogLayerContext.fillStyle = bulge;
    fogLayerContext.fillRect(0, 0, nextSize, nextSize);
    fogLayerContext.globalCompositeOperation = "source-over";
    galaxyLayers.forEach((layer, layerIndex) => {
      layer.width = nextSize;
      layer.height = nextSize;
      const layerContext = layer.getContext("2d", { alpha: true }) as unknown as CanvasRenderingContext2D;
      layerContext.clearRect(0, 0, nextSize, nextSize);
      layerContext.globalCompositeOperation = "lighter";
      layerContext.fillStyle = accent;
      const [fromRadius, toRadius] = layerRanges[layerIndex];
      const count = Math.round(galaxyDustCount * layerWeights[layerIndex]);
      const tintStyles: Record<GalaxyTint, string> = { warm: rgba(palette.warm, 1), ice: rgba(palette.ice, 1), accent };
      const jewelStyle = rgba(palette.nebula, 1);
      // A few crisp jewel stars in the opposite hue along the middle and outer
      // arms, instead of soft coloured blotches.
      const jewelShare = layerIndex === 0 ? 0 : settings.lowPerformance ? .008 : .016;
      for (let index = 0; index < count; index++) {
        const normalizedRadius = fromRadius + Math.pow(layerRandom(), .76) * (toRadius - fromRadius);
        const arm = index % 4;
        const armScatter = (layerRandom() + layerRandom() + layerRandom() - 1.5) * (.1 + normalizedRadius * .16);
        const ridgeBand = Math.min(1, Math.max(0, (normalizedRadius - .2) / .05))
          * Math.min(1, Math.max(0, (.85 - normalizedRadius) / .05));
        const ridgeCenter = Math.max(0, 1 - Math.abs(armScatter) / (.05 + normalizedRadius * .045));
        const ridgeLift = 1 + ridgeBand * ridgeCenter * .16;
        const angle = arm * Math.PI / 2 + normalizedRadius * 5.65 + armScatter;
        const radius = maximumRadius * (normalizedRadius + (layerRandom() - .5) * (.025 + normalizedRadius * .05));
        const x = nextSize / 2 + Math.cos(angle) * radius;
        const y = nextSize / 2 + Math.sin(angle) * radius;
        const jewel = layerRandom() < jewelShare;
        const brightNode = jewel || layerRandom() > .94;
        const dotSize = Math.max(jewel ? 1.1 : .45, (.35 + layerRandom() * (brightNode ? 1.35 : .62)) * starEffectSize);
        if (brightNode) {
          // Bright stars, blue-white or jewel-coloured, get a small soft halo.
          layerContext.fillStyle = jewel ? jewelStyle : tintStyles.ice;
          layerContext.globalAlpha = (jewel ? .16 : .06) * ridgeLift;
          layerContext.beginPath();
          layerContext.arc(x, y, dotSize * (jewel ? 2.6 : 2.4), 0, Math.PI * 2);
          layerContext.fill();
        } else layerContext.fillStyle = tintStyles[pickGalaxyTint(normalizedRadius, layerRandom())];
        layerContext.globalAlpha = (jewel ? .9 : brightNode ? .34 : .065 + layerRandom() * .13) * ridgeLift;
        layerContext.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
      }
    });
  };

  // Four-point glints on the brightest stars of the moment: many small ones.
  // The galaxy's arms carry the most, the starfield and black hole somewhat
  // fewer, and the bar spectra an occasional one on a fresh peak. ECO keeps a
  // handful. The visual quality level and the tuning panel scale the count.
  const glintLimitFor = () => Math.round((settings.lowPerformance
    ? (mode === "waveform" ? 6 : mode === "particles" ? 5 : PARTICLE_MODES.includes(mode) ? 4 : 2)
    : (mode === "waveform" ? 28 : mode === "particles" ? 20 : mode === "pulse" ? 16 : 4)) * glintScaleOf(options) * tuning(settings.glintAmount, 1, 0, 2));
  let glintLimit = glintLimitFor();
  /** ECO turns the scene glow off; its few glints keep a modest glow of their own. */
  const glintGlowOf = (glow: number) => settings.lowPerformance ? Math.max(.6, glow) : glow;
  const glintColors = { ice: rgba(palette.ice, 1), warm: rgba(palette.warm, 1) };
  /**
   * Keeps the strongest glints, not the first found: filling the slots in
   * draw order swapped glints between stars every frame and starved the stars
   * drawn last. Each fades in from the threshold, so one dropped at the cut is
   * already nearly invisible. (Giving each glint its own fade envelope was
   * tried and made them sparse; the threshold fade is the envelope.)
   */
  const drawGlints = (glints: Glint[], glow: number) => {
    if (glints.length > glintLimit) {
      glints.sort((a, b) => b.strength - a.strength);
      glints.length = glintLimit;
    }
    const opacity = Math.max(0, Math.min(1, settings.barOpacity));
    const context = surface2D;
    if (context) context.shadowBlur = 0;
    glints.forEach(glint => {
      const visibility = Math.min(1, (glint.strength - GLINT_THRESHOLD) / (1 - GLINT_THRESHOLD));
      // About a quarter shorter than before, for many small glints rather than a few large ones.
      const length = glint.size * (3.4 + visibility * 3.75) * (.75 + glow * .25);
      const alpha = Math.min(.7, visibility * .55 * glow) * opacity;
      if (!context) {
        gpu?.add(glint.x,glint.y,glint.x,glint.y,length,Math.max(.5,glint.size*.32)/2,0,0,
          alpha,0,0,0,glint.color === glintColors.warm ? palette.warm : palette.ice,true);
        return;
      }
      context.globalAlpha = alpha;
      context.lineWidth = Math.max(.5, glint.size * .32);
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        const spike = context.createLinearGradient(glint.x - dx * length, glint.y - dy * length, glint.x + dx * length, glint.y + dy * length);
        spike.addColorStop(0, "transparent");
        spike.addColorStop(.5, glint.color);
        spike.addColorStop(1, "transparent");
        context.strokeStyle = spike;
        context.beginPath();
        context.moveTo(glint.x - dx * length, glint.y - dy * length);
        context.lineTo(glint.x + dx * length, glint.y + dy * length);
        context.stroke();
      }
    });
  };

  /** Shows `rgb` everywhere the scene draws a theme-derived colour; `css` is the exact theme value once a fade arrives. */
  const setAccentColor = (rgb: Rgb, css = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`) => {
    [accentRed, accentGreen, accentBlue] = rgb;
    accent = css;
    Object.assign(palette, galaxyPalette(rgb));
    galaxyLiveStarGroups.forEach(group => { group.color = rgba(palette[group.tint], 1); });
    galaxyBackgroundGroups.forEach(group => { group.color = group.tint === "accent" ? accent : rgba(palette[group.tint], 1); });
    starTintColors.warm = rgba(palette.warm, 1);
    starTintColors.ice = rgba(palette.ice, 1);
    starTintColors.accent = accent;
    starTintColors.jewel = rgba(palette.nebula, 1);
    fieldTintGroups.forEach(group => { group.color = starTintColors[group.tint]; });
    moteTintGroups.forEach(group => { group.color = starTintColors[group.tint]; });
    glintColors.ice = rgba(palette.ice, 1);
    glintColors.warm = rgba(palette.warm, 1);
  };
  // A theme colour change (with cover colours, every song) fades over
  // ACCENT_FADE_SECONDS in ACCENT_FADE_STEPS steps. The galaxy's cached arm
  // textures are baked once in the new colour and cross-faded with the old.
  let accentFrom: Rgb = [accentRed, accentGreen, accentBlue];
  let accentTo: Rgb = accentFrom;
  let accentToCss = accent;
  let accentFade = 1;
  let accentFadeStep = ACCENT_FADE_STEPS;
  let previewFade = false;
  const startAccentFade = (css: string) => {
    const target = parseAccent(css);
    const shown: Rgb = [accentRed, accentGreen, accentBlue];
    const shownCss = accent;
    accentToCss = css;
    // Nothing to fade from yet (the galaxy bakes its arms on its first layout).
    if (target.every((value, index) => value === shown[index]) || (mode === "waveform" && !studio && !galaxyLayerSize)) {
      accentFade = 1;
      accentFadeStep = ACCENT_FADE_STEPS;
      setAccentColor(target, css);
      if (fadingGalaxyLayers) {
        fadingGalaxyLayers = fadingGalaxyFogLayer = undefined;
        galaxyLayerMix = 1;
        galaxyLayersStale = true;
      }
      return;
    }
    if (mode === "waveform" && galaxyLayerSize) {
      // The set that is more visible right now keeps showing and fades out;
      // the other is rebaked in the new colour.
      const keepCurrent = !fadingGalaxyLayers || galaxyLayerMix >= .5;
      if (keepCurrent) {
        const spareLayers = fadingGalaxyLayers ?? Array.from({ length: 3 }, createLayer);
        const spareFog = fadingGalaxyFogLayer ?? createLayer();
        fadingGalaxyLayers = galaxyLayers;
        fadingGalaxyFogLayer = galaxyFogLayer;
        galaxyLayers = spareLayers;
        galaxyFogLayer = spareFog;
      }
      // Bake in the target colour, then go back to the colour on screen.
      setAccentColor(target, css);
      rebuildGalaxyLayers(true);
      setAccentColor(shown, shownCss);
      galaxyLayerMix = 0;
    }
    accentFrom = shown;
    accentTo = target;
    accentFade = 0;
    accentFadeStep = 0;
  };
  const stepAccentFade = (deltaSeconds: number) => {
    if (accentFade >= 1) return;
    accentFade = Math.min(1, accentFade + deltaSeconds / (previewFade ? .45 : ACCENT_FADE_SECONDS));
    // The arm texture cross-fade is just an alpha: follow the fade every frame
    // (only while there are outgoing textures; a resize mid-fade drops them).
    galaxyLayerMix = fadingGalaxyLayers ? accentFade * accentFade * (3 - 2 * accentFade) : 1;
    const step = Math.floor(accentFade * ACCENT_FADE_STEPS);
    if (step === accentFadeStep) return;
    accentFadeStep = step;
    const progress = step / ACCENT_FADE_STEPS;
    const mix = progress * progress * (3 - 2 * progress);
    if (step >= ACCENT_FADE_STEPS) setAccentColor(accentTo, accentToCss);
    else setAccentColor(accentFrom.map((value, index) => previewFade
      ? blendLight(value, accentTo[index], mix)
      : Math.round(value + (accentTo[index] - value) * mix)) as unknown as Rgb);
    if (step >= ACCENT_FADE_STEPS) {
      fadingGalaxyLayers = undefined;
      fadingGalaxyFogLayer = undefined;
      galaxyLayerMix = 1;
      // Arms rebaked mid-fade (a resize) hold an in-between colour.
      if (galaxyBakedMidFade) galaxyLayersStale = true;
      galaxyBakedMidFade = false;
    }
  };

  let fieldTintsAssigned = false;
  const resize = (next: VisualizerLayout) => {
    // A resized canvas is cleared: draw again.
    wake();
    layout = next;
    size.width = next.width;
    size.height = next.height;
    const changed = canvas.width !== size.width || canvas.height !== size.height;
    if (canvas.width !== size.width) canvas.width = size.width;
    if (canvas.height !== size.height) canvas.height = size.height;
    if (changed || galaxyLayerSize === 0) rebuildGalaxyLayers();
    if (changed || !fieldTintsAssigned) { assignFieldTints(); fieldTintsAssigned = true; }
  };

  const draw = (now: number, audio: VisualizerAudioSource) => {
    if (resting || gpu?.failure() || studio?.failure()) return;
    const { glowStrength, playbackActive, backgroundBrightness, backgroundOpacity } = options;
    const frameInterval = 1000 / (easingOut ? (settings.lowPerformance ? 30 : 60) : visualizerTargetFps(options));
    // (Re)start the schedule after a pause or a stall instead of catching up.
    if (nextDue === 0 || now - nextDue > frameInterval) nextDue = now;
    if (!frameIsDue(now, nextDue)) return;
    const deltaSeconds = lastDraw ? Math.min(.1, Math.max(.001, (now - lastDraw) / 1000)) : 1 / 60;
    // Paused, everything slows to a stop instead of freezing mid-turn; it picks up again with the music.
    const playing = playingOf(options);
    motion += ((playing ? 1 : 0) - motion) * (1 - Math.exp(-deltaSeconds / (playing ? PAUSE_EASE_IN_SECONDS : PAUSE_EASE_OUT_SECONDS)));
    if (!playing && motion < .02) motion = 0;
    if (motion < .05) easingOut = false;
    settings.animationSpeed = animationSpeedBase * motion;
    // Starts on the wall clock, so a scene that never pauses twinkles exactly as before.
    if (animationClock < 0) animationClock = now / 1000 * animationSpeedBase - deltaSeconds * settings.animationSpeed;
    animationClock += deltaSeconds * settings.animationSpeed;
    stepAccentFade(deltaSeconds);
    // An effect-size change rebakes the arms, at most a few times a second while a slider moves.
    if (galaxyLayersStale && galaxyLayerSize && accentFade >= 1 && now - galaxyLayersBakedAt > 250) {
      galaxyLayersBakedAt = now;
      rebuildGalaxyLayers(true);
    }
    const data = music.sample(audio.getFrequencyData(), deltaSeconds, audio.frameId?.(), options.sourceKey, playing);
    const visualDecaySpeed = settings.decaySpeed * (playbackActive ? 1 : .28);
    lastDraw = now;
    nextDue = nextFrameDue(now, nextDue, frameInterval);
    fpsFrames++;
    if (now - fpsStarted >= 750) {
      onFps?.(Math.round(fpsFrames * 1000 / (now - fpsStarted)));
      fpsFrames = 0;
      fpsStarted = now;
    }
    const ratio = layout.ratio;
    const { width, height } = size;
    surface2D?.clearRect(0, 0, width, height);
    // Pointer presence and hold ease in and out; each press is taken once.
    const pointerActive = interactive && pointer.inside;
    pointerPresence += ((pointerActive ? 1 : 0) - pointerPresence)
      * (1 - Math.exp(-deltaSeconds / (pointerActive ? .25 : .6)));
    pointerHold += ((pointerActive && pointer.pressed ? 1 : 0) - pointerHold)
      * (1 - Math.exp(-deltaSeconds / (pointer.pressed ? .35 : 1.1)));
    const presses = pendingPresses.splice(0);

    // No canvas shadowBlur anywhere: on a full-screen transparent canvas it
    // cost more than the rest of a frame. The bar spectra draw a cheap halo
    // instead, and the GPU effects' compositor bloom adds the soft glow.
    if (surface2D) {
      surface2D.shadowBlur = 0;
      surface2D.strokeStyle = surface2D.fillStyle = accent;
    }
    const barOpacity = Math.max(0, Math.min(1, settings.barOpacity));

    if (mode === "waveform") {
      const context = surface2D!;
      const currentTime = now / 1000;
      const twinkleTime = animationClock;
      const smoothing = Math.max(0, Math.min(.98, settings.smoothing));
      const meters = audio.meters();
      music.update(data, meters.sampleRate, currentTime, deltaSeconds, !studio);
      if (!studio) for (let i = 0; i < starDetail.length; i++) starDetail[i] = music.binDetail(i);
      // Bands are relative to the song's own level (see MusicDynamics); the
      // smoothing here only keeps the core size and arm opacity from jittering.
      const lowAttack = 3.2 + (1 - smoothing) * 6;
      const lowRelease = 1.05 + settings.decaySpeed * .42;
      galaxyLow += (music.low - galaxyLow) * Math.min(1, deltaSeconds * (music.low > galaxyLow ? lowAttack : lowRelease));
      galaxyMid += (music.mid - galaxyMid) * Math.min(1, deltaSeconds * (music.mid > galaxyMid ? 4.1 : 1.2 + settings.decaySpeed * .48));
      galaxyHigh += (music.high - galaxyHigh) * Math.min(1, deltaSeconds * (music.high > galaxyHigh ? 6.4 : 1.6 + settings.decaySpeed * .62));
      // Calm: no density wave runs out through the arms on the kick.
      if (!calm) {
        if (music.beatHit && galaxyWaveProgress >= 1) galaxyWaveProgress = 0;
        if (music.beatRising) galaxyWaveStrength = Math.max(galaxyWaveStrength, music.beatStrength);
      }
      // Straight from the beat envelope: lit on the kick, dark again before
      // the next one. A second smoothing stage here used to lag the kick by
      // ~200 ms and never let the scene go dark at dance tempos.
      const galaxySceneFlash = music.beat * .46 * flashGain;
      const targetRotationVelocity = .055 * settings.animationSpeed * (1 + galaxyLow * .13 + galaxySceneFlash * .24);
      galaxyRotationVelocity += (targetRotationVelocity - galaxyRotationVelocity)
        * Math.min(1, deltaSeconds * (2.2 + (1 - smoothing) * 3.8));
      const layerSpeed = [1.32, .92, .62];
      for (let layer = 0; layer < galaxyLayerAngles.length; layer++)
        galaxyLayerAngles[layer] += deltaSeconds * galaxyRotationVelocity * layerSpeed[layer];
      if (galaxyWaveProgress < 1) {
        galaxyWaveProgress += deltaSeconds * (.24 + settings.animationSpeed * .13);
        if (galaxyWaveProgress >= 1) galaxyWaveStrength = 0;
      }

      const cx = width / 2;
      const cy = height / 2;
      const scale = Math.min(width, height);
      const maximumRadius = scale * .46;
      const effectSize = .5 + settings.lineWidth / 3;
      const galaxyGlow = Math.max(0, Math.min(3, glowStrength));
      const galaxyGlintGlow = glintGlowOf(galaxyGlow);
      // A completed click sends a local ripple. Its centre stays fixed
      // while the wave travels through both the stars and the background.
      for (const press of calm ? [] : presses) {
        galaxyPressWaves.push({ x: press.x * width, y: press.y * height, age: 0 });
        if (galaxyPressWaves.length > 4) galaxyPressWaves.shift();
      }
      for (let index = galaxyPressWaves.length - 1; index >= 0; index--) {
        galaxyPressWaves[index].age += deltaSeconds;
        if (galaxyPressWaves[index].age > GALAXY_WAVE_SECONDS) galaxyPressWaves.splice(index, 1);
      }
      if (studio) {
        studio.drive(data,meters.sampleRate,{
          playing,low:music.low,mid:music.mid,high:music.high,level:music.level, detail:music,
          beatHit:!calm && music.beatHit,beatStrength:music.beatStrength
        },deltaSeconds,settings.sensitivity,animationSpeedBase);
        galaxyCorePhase += deltaSeconds * settings.animationSpeed * (.54 + galaxyMid * .22);
        galaxyPressWaves.forEach((wave,i) => studio.wave(i,(wave.x-cx)/scale,(cy-wave.y)/scale,
          wave.age*.5,(1-wave.age/GALAXY_WAVE_SECONDS)*pointerGain));
        studio.draw(options,layout,deltaSeconds,twinkleTime,galaxyLayerAngles[0],palette.accent,
          galaxyLow,Math.max(0,galaxyMid+.18*music.phrase),galaxyHigh,galaxySceneFlash,0,0,0,0,
          galaxyWaveProgress,calm ? 0 : galaxyWaveStrength);
      } else {
      context.shadowBlur = 0;
      context.globalCompositeOperation = "lighter";
      context.fillStyle = accent;
      const waveSpeed = scale * .5;
      const waveWidth = scale * .06;
      /** How far the wave pushes a star outwards. */
      const wavePush = scale * .014 * pointerGain;
      /** How far the ripple raises the light ahead of its front and lowers it behind (1 ± this at most). */
      const WAVE_SHADE = .7 * Math.min(1.4, pointerGain);
      /**
       * Calls `each` for every wave whose front passes (x, y): its push there,
       * and its swell, which is how much the push squeezes the stars (positive
       * just ahead of the front, where they bunch up; negative behind it).
       */
      const pressWaveBands = (x: number, y: number, each: (band: number, dx: number, dy: number, distance: number, swell: number) => void) => {
        for (const wave of galaxyPressWaves) {
          const dx = x - wave.x, dy = y - wave.y;
          const distance = Math.hypot(dx, dy) || 1;
          const offset = (distance - wave.age * waveSpeed) / waveWidth;
          if (offset * offset >= 9) continue;
          const fade = Math.min(1, wave.age / .08) * Math.pow(1 - wave.age / GALAXY_WAVE_SECONDS, 1.5);
          const band = Math.exp(-offset * offset) * fade;
          each(band, dx, dy, distance, 2 * offset * band);
        }
      };
      const waveShadeOf = (swell: number) => Math.max(.3, Math.min(1.8, 1 + swell * WAVE_SHADE));
      /** The ripple's light at (x, y) as a factor: above 1 where it bunches the stars, below where it thins them. */
      const pressWaveShade = (x: number, y: number) => {
        if (!galaxyPressWaves.length) return 1;
        let swell = 0;
        pressWaveBands(x, y, (_band, _dx, _dy, _distance, waveSwell) => { swell += waveSwell; });
        return waveShadeOf(swell);
      };
      const pullEase = 1 - Math.exp(-deltaSeconds / .22);
      const waveActive = galaxyPressWaves.length > 0;
      const applyWave = (body: { pullX: number; pullY: number }, x: number, y: number) => {
        if (!waveActive && body.pullX === 0 && body.pullY === 0) return;
        let targetX = 0, targetY = 0;
        pressWaveBands(x, y, (band, dx, dy, distance) => {
          targetX += dx / distance * band * wavePush;
          targetY += dy / distance * band * wavePush;
        });
        body.pullX += (targetX - body.pullX) * pullEase;
        body.pullY += (targetY - body.pullY) * pullEase;
        if (!waveActive && Math.abs(body.pullX) < .01 && Math.abs(body.pullY) < .01) body.pullX = body.pullY = 0;
      };

      // Reuse the Black Hole Pulse star-field layout behind the galaxy. It
      // covers the whole frame while remaining dim enough to preserve the
      // spiral silhouette and shares the same softened scene flash. Mostly
      // blue-white, some warm, a few in the accent.
      galaxyBackgroundGroups.forEach(group => { context.fillStyle = group.color; group.stars.forEach((star) => {
        const x = cx + star.x * width * .49;
        const y = cy + star.y * height * .72;
        if (x < 0 || x > width || y < 0 || y > height) return;
        const depth = .35 + (1 - star.z) * .65;
        const energy = music.bin(star.frequency);
        const sparkle = Math.pow(Math.max(0, Math.sin(twinkleTime * star.twinkleSpeed + star.twinkle)), 10);
        const backgroundBeatFlash = galaxySceneFlash * (.4 + star.response * .22);
        const backgroundStarRadius = Math.max(.38,
          (star.size * .5 + depth * .18 + sparkle * .5 + backgroundBeatFlash * .44) * ratio * effectSize);
        if (galaxyGlow > 0 && (sparkle > .06 || backgroundBeatFlash > .025)) {
          const galaxyBackgroundGlow = Math.min(.11,
            (.008 + sparkle * .024 + backgroundBeatFlash * .07) * galaxyGlow) * barOpacity;
          context.globalAlpha = galaxyBackgroundGlow;
          context.beginPath();
          context.arc(x, y, backgroundStarRadius * (1.85 + galaxyGlow * .34), 0, Math.PI * 2);
          context.fill();
        }
        let waveX = 0, waveY = 0, swell = 0;
        if (galaxyPressWaves.length) pressWaveBands(x, y, (band, dx, dy, distance, waveSwell) => {
          waveX += dx / distance * band * wavePush;
          waveY += dy / distance * band * wavePush;
          swell += waveSwell;
        });
        const shade = swell ? waveShadeOf(swell) : 1;
        context.globalAlpha = Math.min(.46 * shade,
          (.045 + depth * .075 + energy * star.response * .075 + sparkle * (.11 + galaxyHigh * .18) + backgroundBeatFlash * .62)
          * barOpacity * shade);
        context.beginPath();
        context.arc(x + waveX, y + waveY, backgroundStarRadius * (1 + (shade - 1) * .35), 0, Math.PI * 2);
        context.fill();
      }); });

      // A faint disk: warm inside, accent through the arms and out to the rim.
      // The visible fog grows along each cached spiral arm.
      context.save();
      context.translate(cx, cy);
      context.rotate(-.2);
      context.scale(1, .68);
      const diskGlow = context.createRadialGradient(0, 0, scale * .025, 0, 0, maximumRadius * 1.08);
      diskGlow.addColorStop(0, rgba(palette.core, .8));
      diskGlow.addColorStop(.12, rgba(palette.warm, 1));
      diskGlow.addColorStop(.38, accent);
      diskGlow.addColorStop(.7, galaxyAccent(.45));
      diskGlow.addColorStop(1, "transparent");
      context.fillStyle = diskGlow;
      context.globalAlpha = Math.min(.1, (.07 + galaxyMid * .09 + galaxySceneFlash * .13 + galaxyGlow * .03) * barOpacity * .32);
      context.beginPath();
      context.arc(0, 0, maximumRadius * 1.08, 0, Math.PI * 2);
      context.fill();
      context.restore();

      // During a theme colour change the outgoing textures fade out as the new ones fade in (lighter adds them up).
      const fogAlpha = Math.min(.46, (.34 + galaxyMid * .13 + galaxySceneFlash * .09 + galaxyGlow * .022) * barOpacity);
      if (galaxyLayerSize) {
        context.save();
        context.translate(cx, cy);
        context.scale(1, .68);
        context.rotate(galaxyLayerAngles[1]);
        context.globalAlpha = fogAlpha * galaxyLayerMix;
        context.drawImage(galaxyFogLayer, -galaxyLayerSize / 2, -galaxyLayerSize / 2);
        if (fadingGalaxyFogLayer) {
          context.globalAlpha = fogAlpha * (1 - galaxyLayerMix);
          context.drawImage(fadingGalaxyFogLayer, -galaxyLayerSize / 2, -galaxyLayerSize / 2);
        }
        context.restore();
      }

      // Three cached annular textures create inexpensive differential
      // rotation: the inner galaxy turns faster than its outer dust.
      galaxyLayers.forEach((layer, layerIndex) => {
        if (!galaxyLayerSize) return;
        context.save();
        context.translate(cx, cy);
        context.scale(1, .68);
        context.rotate(galaxyLayerAngles[layerIndex]);
        const layerAlpha = Math.min(1, (.58 + galaxyMid * .22 + galaxySceneFlash * .16 - layerIndex * .055) * barOpacity);
        context.globalAlpha = layerAlpha * galaxyLayerMix;
        context.drawImage(layer, -galaxyLayerSize / 2, -galaxyLayerSize / 2);
        const fading = fadingGalaxyLayers?.[layerIndex];
        if (fading) {
          context.globalAlpha = layerAlpha * (1 - galaxyLayerMix);
          context.drawImage(fading, -galaxyLayerSize / 2, -galaxyLayerSize / 2);
        }
        context.restore();
      });

      // A smaller live layer gives every visible arm musical sparkle without
      // paying the cost of updating all cached dust particles each frame. The
      // brightest twinkles of the moment get four-point glints afterwards.
      const glints: Glint[] = [];
      galaxyLiveStarGroups.forEach(group => { context.fillStyle = group.color; group.stars.forEach((star) => {
        const radius = maximumRadius * Math.max(.02, star.radius + star.radialScatter);
        const angle = star.angle + galaxyLayerAngles[star.layer];
        const orbitX = cx + Math.cos(angle) * radius;
        const orbitY = cy + Math.sin(angle) * radius * .68;
        applyWave(star, orbitX, orbitY);
        const shade = pressWaveShade(orbitX, orbitY);
        const x = orbitX + star.pullX;
        const y = orbitY + star.pullY;
        const energy = music.bin(star.frequency);
        const sparkle = Math.pow(Math.max(0, Math.sin(twinkleTime * star.twinkleSpeed + star.phase)), 8);
        const sharedBeatFlash = galaxySceneFlash * (.4 + star.response * .22);
        const starSize = Math.max(.48, (star.size + sparkle * .72 + sharedBeatFlash * .62) * ratio * effectSize) * (1 + (shade - 1) * .35);
        if (galaxyGlow > 0 && (sparkle > .08 || sharedBeatFlash > .04)) {
          context.globalAlpha = Math.min(.2, (.018 + sparkle * .045 + sharedBeatFlash * .095) * galaxyGlow) * barOpacity;
          const haloSize = starSize * (1.8 + galaxyGlow * .32);
          context.fillRect(x - haloSize / 2, y - haloSize / 2, haloSize, haloSize);
        }
        context.globalAlpha = Math.min(1, (.16 + star.response * .2 + energy * .22 + sparkle * (.24 + galaxyHigh * .42) + sharedBeatFlash) * barOpacity * star.ridgeLift * shade);
        context.fillRect(x - starSize / 2, y - starSize / 2, starSize, starSize);
        const glintStrength = sparkle * (.55 + galaxyHigh * .6) + sharedBeatFlash * .5;
        if (glintStrength > GLINT_THRESHOLD && glintLimit && galaxyGlintGlow > 0)
          glints.push({ x, y, size: starSize, strength: glintStrength, color: group.tint === "warm" ? glintColors.warm : glintColors.ice });
      }); });
      drawGlints(glints, galaxyGlintGlow);

      // Like the Black Hole Pulse motes, these particles orbit independently
      // on softly tilted ellipses. They keep the outer galaxy alive without
      // forcing the much denser cached spiral texture to update every frame.
      const drawGalaxyOrbitMote = (mote: typeof galaxyOrbitMotes[number]) => {
        mote.angle += deltaSeconds * mote.speed * settings.animationSpeed
          * (1 + galaxyLow * 1.15 + galaxyMid * .72 + galaxySceneFlash * .3);
        const orbit = maximumRadius * mote.radius;
        const cos = Math.cos(mote.angle);
        const sin = Math.sin(mote.angle);
        const orbitX = cx + cos * orbit;
        const orbitY = cy + sin * orbit * (.46 + Math.abs(mote.tilt) * .34) + cos * orbit * mote.tilt * .12;
        applyWave(mote, orbitX, orbitY);
        const shade = pressWaveShade(orbitX, orbitY);
        const x = orbitX + mote.pullX;
        const y = orbitY + mote.pullY;
        if (x < 0 || x > width || y < 0 || y > height) return;
        const energy = Math.min(1, music.bin(mote.frequency) * (1 + .33 * starDetail[mote.frequency]));
        const sparkle = Math.pow(Math.max(0, Math.sin(twinkleTime * (1.5 + mote.response * 3.2) + mote.phase)), 9);
        const moteBeatFlash = galaxySceneFlash * (.4 + mote.response * .22);
        const moteRadius = Math.max(.5, mote.size * ratio * (1.1 + sparkle * .78 + moteBeatFlash * .5) * effectSize) * (1 + (shade - 1) * .35);
        if (galaxyGlow > 0 && (sparkle > .06 || moteBeatFlash > .025)) {
          context.globalAlpha = Math.min(.25, (.02 + sparkle * .055 + moteBeatFlash * .15) * galaxyGlow) * barOpacity;
          context.beginPath();
          context.arc(x, y, moteRadius * (1.8 + galaxyGlow * .38), 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = Math.min(1, (.17 + energy * mote.response * .34 + sparkle * (.3 + galaxyHigh * .46) + moteBeatFlash) * barOpacity * shade);
        context.beginPath();
        context.arc(x, y, moteRadius, 0, Math.PI * 2);
        context.fill();
        const sparkEnergy = galaxyHigh * mote.response * sparkle;
        if (sparkEnergy > .1) {
          const streakLength = maximumRadius * (.006 + sparkEnergy * .014);
          context.globalAlpha = Math.min(.25, sparkEnergy * .32) * barOpacity;
          context.lineWidth = Math.max(.4, .55 * ratio * effectSize);
          context.strokeStyle = accent;
          context.beginPath();
          context.moveTo(x, y);
          context.lineTo(x - sin * streakLength, y + cos * streakLength * .46);
          context.stroke();
        }
      };
      // Inner motes glow blue-white, the outer ones carry the accent.
      [galaxyInnerOrbitMotes, galaxyOrbitMotes].forEach((moteLayer, layerIndex) => {
        context.fillStyle = layerIndex === 0 ? rgba(palette.ice, 1) : accent;
        moteLayer.forEach(drawGalaxyOrbitMote);
      });
      context.fillStyle = rgba(palette.ice, 1);

      // A beat launches one soft density ridge along all four arms. New
      // beats reinforce an active ridge instead of resetting its position.
      if (galaxyWaveProgress < 1) {
        const waveFade = Math.sin(Math.min(1, galaxyWaveProgress) * Math.PI) * galaxyWaveStrength;
        for (let arm = 0; arm < 4; arm++) {
          for (let sample = 0; sample < 22; sample++) {
            const spread = (sample / 21 - .5) * .105;
            const normalizedRadius = Math.max(.025, Math.min(1, galaxyWaveProgress + spread));
            const layer = normalizedRadius < .36 ? 0 : normalizedRadius < .68 ? 1 : 2;
            const angle = arm * Math.PI / 2 + normalizedRadius * 5.65 + galaxyLayerAngles[layer];
            const radius = maximumRadius * normalizedRadius;
            const x = cx + Math.cos(angle) * radius;
            const y = cy + Math.sin(angle) * radius * .68;
            const ridgeSize = Math.max(.55, (1.1 + waveFade * 1.4) * ratio * effectSize);
            context.globalAlpha = Math.min(.24, waveFade * .19 * Math.sin(sample / 21 * Math.PI)) * barOpacity;
            context.fillRect(x - ridgeSize / 2, y - ridgeSize / 2, ridgeSize, ridgeSize);
          }
        }
      }

      // The bright, tilted core remains theme-derived and shares the same
      // smoothed beat envelope as the rotating arms.
      // Accumulated, not time × rate: with hours of uptime a small change in
      // the mid level would otherwise jump the phase by whole cycles.
      galaxyCorePhase += deltaSeconds * settings.animationSpeed * (.54 + galaxyMid * .22);
      const coreBreath = .5 + Math.sin(galaxyCorePhase) * .5;
      const coreRadius = scale * (.073 + galaxyLow * .008 + galaxySceneFlash * .0045 + coreBreath * .0014)
        * (.92 + settings.lineWidth * .045);
      context.save();
      context.translate(cx, cy);
      context.rotate(-.28);
      context.scale(1, .46);
      if (galaxyGlow > 0) {
        const coreBloomRadius = coreRadius * (2.2 + galaxyGlow * .24);
        // Wide accent bloom, then a tighter warm one: the bulge glows gold
        // inside a halo in the theme colour.
        const coreBloom = context.createRadialGradient(0, 0, coreRadius * .22, 0, 0, coreBloomRadius);
        coreBloom.addColorStop(0, accent);
        coreBloom.addColorStop(.42, accent);
        coreBloom.addColorStop(1, "transparent");
        context.fillStyle = coreBloom;
        context.globalAlpha = Math.min(.46, (.1 + galaxyLow * .1 + galaxySceneFlash * .17) * galaxyGlow) * barOpacity;
        context.beginPath();
        context.arc(0, 0, coreBloomRadius, 0, Math.PI * 2);
        context.fill();
        const warmBloomRadius = coreRadius * (1.55 + galaxyGlow * .12);
        const warmBloom = context.createRadialGradient(0, 0, 0, 0, 0, warmBloomRadius);
        warmBloom.addColorStop(0, rgba(palette.warm, .9));
        warmBloom.addColorStop(.5, rgba(palette.warm, .35));
        warmBloom.addColorStop(1, "transparent");
        context.fillStyle = warmBloom;
        context.globalAlpha = Math.min(.55, (.18 + galaxyLow * .14 + galaxySceneFlash * .2) * galaxyGlow) * barOpacity;
        context.beginPath();
        context.arc(0, 0, warmBloomRadius, 0, Math.PI * 2);
        context.fill();
      }
      // Keep the white center extremely small. Several translucent stops make
      // the light build gradually from the clear outer rim: a near-white
      // centre, the warm bulge, then the accent.
      const core = context.createRadialGradient(-coreRadius * .12, -coreRadius * .08, 0, 0, 0, coreRadius * 1.46);
      core.addColorStop(0, rgba(palette.core, .95));
      core.addColorStop(.08, rgba(palette.core, .72));
      core.addColorStop(.24, rgba(palette.warm, .62));
      core.addColorStop(.46, galaxyAccent(.36));
      core.addColorStop(.66, galaxyAccent(.16));
      core.addColorStop(.82, galaxyAccent(.07));
      core.addColorStop(1, "transparent");
      context.fillStyle = core;
      context.globalAlpha = Math.min(.92, (.5 + galaxyLow * .18 + galaxySceneFlash * .24 + coreBreath * .025) * barOpacity);
      context.beginPath();
      context.arc(0, 0, coreRadius * 1.46, 0, Math.PI * 2);
      context.fill();
      context.restore();
      // Diffraction spikes across the core, longer and brighter with the bass
      // and the beat, scaled by the theme glow.
      if (galaxyGlow > 0) {
        const spikeLength = coreRadius * (3.6 + galaxyLow * 1.6 + galaxySceneFlash * 2.4) * (.7 + galaxyGlow * .3);
        context.lineWidth = Math.max(.6, coreRadius * .035);
        context.globalAlpha = Math.min(.6, (.22 + galaxyLow * .16 + galaxySceneFlash * .3) * galaxyGlow) * barOpacity;
        for (const angle of [-.22, Math.PI / 2 - .22]) {
          const dx = Math.cos(angle) * spikeLength, dy = Math.sin(angle) * spikeLength;
          const spike = context.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
          spike.addColorStop(0, "transparent");
          spike.addColorStop(.42, rgba(palette.ice, .5));
          spike.addColorStop(.5, rgba(palette.core, 1));
          spike.addColorStop(.58, rgba(palette.ice, .5));
          spike.addColorStop(1, "transparent");
          context.strokeStyle = spike;
          context.beginPath();
          context.moveTo(cx - dx, cy - dy);
          context.lineTo(cx + dx, cy + dy);
          context.stroke();
        }
      }
      context.globalCompositeOperation = "source-over";
      context.globalAlpha = 1;
      }
    } else if (mode === "pulse") {
      const context = surface2D!;
      const currentTime = now / 1000;
      music.update(data, audio.meters().sampleRate, currentTime, deltaSeconds);
      if (music.beatHit) {
        pulseBeatApplied = 0;
        // Reinforce the wave already moving outwards. Starting another
        // bright ring at the core makes the apparent wavefront jump back.
        // Calm: the body still contracts, but no shockwave leaves the core.
        if (!calm && !pulseShockwaves.some((wave) => wave.progress < 1))
          pulseShockwaves.push({ progress: 0, strength: 0, tilt: -.08 + Math.random() * .16, radius: 0 });
      }
      if (music.beatRising) {
        // A beat keeps gaining strength through its attack. Apply only the
        // gain as a velocity impulse, never a reset, so position stays
        // continuous across closely spaced beats.
        const beatStrength = music.beatStrength * (calm ? .45 : .9);
        if (beatStrength > pulseBeatApplied) {
          pulseCoreVelocity = Math.max(-.04, pulseCoreVelocity - (beatStrength - pulseBeatApplied) * .026);
          pulseBeatApplied = beatStrength;
        }
        const travelingWave = pulseShockwaves.find((wave) => wave.progress < 1);
        if (travelingWave) travelingWave.strength = Math.max(travelingWave.strength, beatStrength);
      }
      const pulseBeat = music.beat * .72 * flashGain;
      const envelopeSpeed = music.low > displayedPulseEnergy ? 4.2 : 1.7;
      displayedPulseEnergy += (music.low - displayedPulseEnergy) * Math.min(1, deltaSeconds * envelopeSpeed);
      pulseMidLevel += (music.mid - pulseMidLevel) * Math.min(1, deltaSeconds * (music.mid > pulseMidLevel ? 4.5 : 2));
      pulseHighLevel += (music.high - pulseHighLevel) * Math.min(1, deltaSeconds * (music.high > pulseHighLevel ? 7 : 3.8));
      const low = displayedPulseEnergy;
      // A damped spring gives the whole black-hole body a continuous
      // contraction and rebound. No beat can reset its scale or direction.
      const steps = Math.ceil(deltaSeconds * 120);
      const springStep = deltaSeconds / steps;
      for (let step = 0; step < steps; step++) {
        pulseCoreVelocity += (-pulseCoreMotion * 30 - pulseCoreVelocity * 7.5) * springStep;
        pulseCoreMotion += pulseCoreVelocity * springStep;
      }
      const coreRebound = Math.min(1, Math.max(0, pulseCoreMotion / .004));
      const cx = width / 2, cy = height / 2;
      const scale = Math.min(width, height);
      const time = animationClock;
      const breath = .5 + Math.sin(time * .72) * .5;
      const pulseEnergy = Math.min(1, low * .42 + pulseBeat * .45 + coreRebound * .14);
      const pulseSceneFlash = pulseBeat / (1 + .38 * pulseBeat);
      const pulseEffectScale = .72 + settings.lineWidth * .19;
      // Keep the shadow, lens, orbit occlusion and pointer hit area on one radius.
      const shadowMotion = options.aurora?.refined ? Math.max(.001, Math.min(.009, low*.007 + pulseCoreMotion*.4)) - low*.013 : pulseCoreMotion;
      const coreRadius = studio ? scale * (.286 + low*.013 + shadowMotion) * options.studio!.extent : scale * (.073 + low * .018 + pulseCoreMotion + breath * .0012) * pulseEffectScale;
      const orbitRadius = scale * (.35 + low * .015 + pulseBeat * .016 + coreRebound * .007) * pulseEffectScale;
      const glow = Math.min(2.2, Math.max(0, glowStrength));
      const pulseGlintGlow = glintGlowOf(glow);
      const pulseOpacity = barOpacity;

      // Pointer: a press drops a clump of matter that spirals in, flattening
      // into the disk plane as it falls. Each piece swallowed brightens the
      // disk and halo for a moment, and the first in a while sends out a
      // gravitational wave like a kick does.
      pulseFeed *= Math.exp(-deltaSeconds / .7);
      const infallFlatten = (radius: number) =>
        .14 + .2 * Math.max(0, Math.min(1, (radius - coreRadius) / Math.max(1, orbitRadius - coreRadius)));
      for (const press of presses) {
        const dx = press.x * width - cx, dy = press.y * height - cy;
        let radius = Math.hypot(dx, dy);
        for (let pass = 0; pass < 3; pass++) radius = Math.hypot(dx, dy / infallFlatten(radius));
        radius = Math.max(coreRadius * 1.6, radius);
        const angle = Math.atan2(dy / infallFlatten(radius), dx);
        for (let piece = 0; piece < 36; piece++) pulseInfall.push({
          radius: radius * (1 + (Math.random() - .5) * .16),
          angle: angle + (Math.random() - .5) * .3,
          speed: .85 + Math.random() * .3,
          size: .9 + Math.random() * 1.1,
          x: 0, y: 0, drawn: false
        });
        if (pulseInfall.length > 144) pulseInfall.splice(0, pulseInfall.length - 144);
      }
      const pointerLensReach = scale * .26;
      const pointerLensPush = scale * .07 * pointerGain;
      followPulseLens(deltaSeconds);
      const pointerLensX = pulseLens.x * width;
      const pointerLensY = pulseLens.y * height;
      const makeLineGradient = (from: number, to: number, alpha = 1) => {
        const gradient = context.createLinearGradient(from, 0, to, 0);
        gradient.addColorStop(0, "transparent");
        gradient.addColorStop(.18, accent);
        gradient.addColorStop(.5, "rgba(235,255,255,.92)");
        gradient.addColorStop(.82, accent);
        gradient.addColorStop(1, "transparent");
        context.globalAlpha = alpha;
        return gradient;
      };

      if (!studio) {
      context.globalCompositeOperation = "lighter";
      context.shadowBlur = 0;
      // Re-sample the custom wallpaper through thin concentric annuli. Each
      // annulus uses a slightly different scale around the event horizon,
      // producing real local pixel displacement instead of a blurred ring.
      if (lensBackground && lensBackground.width > 0 && backgroundOpacity > 0) {
        const bounds = { left: layout.left, top: layout.top, width: layout.cssWidth, height: layout.cssHeight };
        const { viewportWidth, viewportHeight } = layout;
        const coverScale = Math.max(
          viewportWidth / lensBackground.width,
          viewportHeight / lensBackground.height
        );
        const imageCssWidth = lensBackground.width * coverScale;
        const imageCssHeight = lensBackground.height * coverScale;
        const backingScaleX = width / Math.max(1, bounds.width);
        const backingScaleY = height / Math.max(1, bounds.height);
        // Same crop as the page's background-position (BackgroundSlideshow).
        const imageX = ((viewportWidth - imageCssWidth) * lensFocus.x / 100 - bounds.left) * backingScaleX;
        const imageY = ((viewportHeight - imageCssHeight) * lensFocus.y / 100 - bounds.top) * backingScaleY;
        const imageWidth = imageCssWidth * backingScaleX;
        const imageHeight = imageCssHeight * backingScaleY;
        const lensInnerRadius = coreRadius * 1.18;
        const lensOuterRadius = coreRadius * 2.72;
        const lensRingCount = settings.lowPerformance ? 10 : 18;
        context.globalCompositeOperation = "source-over";
        context.filter = `brightness(${backgroundBrightness}) saturate(1.06)`;
        for (let ring = 0; ring < lensRingCount; ring++) {
          const innerMix = ring / lensRingCount;
          const outerMix = (ring + 1) / lensRingCount;
          const middleMix = (innerMix + outerMix) * .5;
          const distortionProfile = Math.pow(Math.sin(middleMix * Math.PI), 1.35);
          const innerRadius = lensInnerRadius + (lensOuterRadius - lensInnerRadius) * innerMix;
          const outerRadius = lensInnerRadius + (lensOuterRadius - lensInnerRadius) * outerMix + 1.2 * ratio;
          const refractionScale = 1 + distortionProfile * (.018 + low * .012 + pulseSceneFlash * .014);
          context.save();
          context.beginPath();
          context.arc(cx, cy, outerRadius, 0, Math.PI * 2);
          context.arc(cx, cy, innerRadius, 0, Math.PI * 2, true);
          context.clip("evenodd");
          context.translate(cx, cy);
          context.scale(refractionScale, 1 + (refractionScale - 1) * .82);
          context.translate(-cx, -cy);
          context.globalAlpha = Math.min(.16,
            distortionProfile * (.075 + low * .035 + pulseSceneFlash * .045))
            * Math.min(1, backgroundOpacity) * pulseOpacity;
          context.drawImage(lensBackground, imageX, imageY, imageWidth, imageHeight);
          context.restore();
        }
        context.filter = "none";
        context.globalCompositeOperation = "lighter";
      }

      // A dense, inexpensive deep star field surrounds the event horizon.
      const pulseGlints: Glint[] = [];
      fieldTintGroups.forEach(group => { context.fillStyle = group.color; group.stars.forEach((star) => {
        const baseX = star.x * width * .46;
        const baseY = star.y * height * .66;
        const distance = Math.max(1, Math.hypot(baseX, baseY));
        const lensRange = orbitRadius * 1.3;
        const lens = distance < lensRange ? Math.pow(1 - distance / lensRange, 2) : 0;
        const baseAngle = Math.atan2(baseY, baseX);
        const bentAngle = baseAngle + lens * (.07 + pulseMidLevel * .1) * (star.response > .58 ? 1 : -1);
        const lensedDistance = distance * (1 - lens * (.025 + pulseBeat * .035));
        let x = cx + Math.cos(bentAngle) * lensedDistance;
        let y = cy + Math.sin(bentAngle) * lensedDistance;
        // Pointer: a lens of its own, trailing the pointer, pushes the stars around it outwards.
        let pointerLens = 0;
        if (pointerPresence > .01) {
          const dx = x - pointerLensX, dy = y - pointerLensY;
          const pointerDistance = Math.hypot(dx, dy);
          if (pointerDistance < pointerLensReach && pointerDistance > .001) {
            pointerLens = Math.pow(1 - pointerDistance / pointerLensReach, 2) * pointerPresence;
            x += dx / pointerDistance * pointerLens * pointerLensPush;
            y += dy / pointerDistance * pointerLens * pointerLensPush;
          }
        }
        if (x < 0 || x > width || y < 0 || y > height) return;
        const energy = music.bin(star.frequency);
        const sparkle = Math.pow(Math.max(0, Math.sin(time * star.twinkleSpeed + star.twinkle)), 10);
        const sharedBeatFlash = pulseSceneFlash * (.4 + star.response * .22);
        const starRadius = Math.max(.48, (star.size * .68 + sparkle * .62 + lens * .34 + pointerLens * .5 + sharedBeatFlash * .6) * ratio * starEffectSize);
        if (glow > 0) {
          const pulseStarGlow = Math.min(.24, (.018 + sparkle * .045 + sharedBeatFlash * .14) * glow);
          context.globalAlpha = pulseStarGlow * pulseOpacity;
          context.beginPath();
          context.arc(x, y, starRadius * (1.8 + glow * .42), 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = Math.min(1, .2 + star.response * .26 + sparkle * (.26 + energy * .42) + pulseHighLevel * star.response * .12 + sharedBeatFlash + pointerLens * .3) * pulseOpacity;
        context.beginPath();
        context.arc(x, y, starRadius, 0, Math.PI * 2);
        context.fill();
        // The same glints as the galaxy's arms, on the star's own twinkle.
        const glintStrength = sparkle * (.55 + pulseHighLevel * .6) + sharedBeatFlash * .5;
        if (glintStrength > GLINT_THRESHOLD && glintLimit && pulseGlintGlow > 0)
          pulseGlints.push({ x, y, size: starRadius * 2, strength: glintStrength, color: group.tint === "warm" ? glintColors.warm : glintColors.ice });
      }); });
      drawGlints(pulseGlints, pulseGlintGlow);

      }
      // Low-frequency transients release restrained gravitational waves.
      // Keep their travel independent from coreRadius: a fresh beat briefly
      // contracts the core, but an already emitted wave must never reverse.
      const shockwaveUnitRadius = scale * .073 * pulseEffectScale;
      for (let index = pulseShockwaves.length - 1; index >= 0; index--) {
        const wave = pulseShockwaves[index];
        // At the unpaused speed: a wave under way when the music stops still runs out.
        const travelStep = deltaSeconds * (.52 + wave.strength * .16) * animationSpeedBase;
        if (wave.radius <= 0) wave.radius = shockwaveUnitRadius * 1.45;
        wave.progress += travelStep;
        wave.radius += shockwaveUnitRadius * 7.2 * travelStep;
        if (wave.progress > 1) { pulseShockwaves.splice(index, 1); continue; }
        const fade = Math.pow(1 - wave.progress, 2);
        if (studio) {
          studio.wave(index,0,0,coreRadius/scale+wave.progress*.62,fade*wave.strength);
          continue;
        }
        const radius = wave.radius;
        context.save();
        context.translate(cx, cy);
        context.rotate(wave.tilt);
        context.scale(1, .58 + wave.progress * .28);
        const waveGlow = context.createRadialGradient(0, 0, radius * .76, 0, 0, radius * 1.22);
        waveGlow.addColorStop(0, "transparent");
        waveGlow.addColorStop(.3, "transparent");
        waveGlow.addColorStop(.48, accent);
        waveGlow.addColorStop(.53, "rgba(235,255,255,.52)");
        waveGlow.addColorStop(.69, "transparent");
        waveGlow.addColorStop(1, "transparent");
        context.globalAlpha = Math.min(.12, wave.strength * fade * .12) * pulseOpacity;
        context.fillStyle = waveGlow;
        context.beginPath();
        context.arc(0, 0, radius * 1.22, 0, Math.PI * 2);
        context.fill();
        context.globalAlpha = Math.min(.07, wave.strength * fade * .07) * pulseOpacity;
        context.lineWidth = Math.max(.42, (1.05 - wave.progress * .52) * ratio * pulseEffectScale);
        context.strokeStyle = makeLineGradient(-radius, radius, context.globalAlpha);
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.stroke();
        context.restore();
      }
      if (!studio) {
      context.fillStyle = accent;
      context.strokeStyle = accent;

      // Broken magnetic orbits rotate at independent speeds and inclinations.
      const pulseOrbitCount = settings.lowPerformance ? 4 : 6;
      for (let orbit = 0; orbit < pulseOrbitCount; orbit++) {
        const radius = orbitRadius * (.42 + orbit * .105);
        context.save();
        context.translate(cx, cy);
        context.rotate(time * (.055 + orbit * .014) * (orbit % 2 ? -1 : 1) + orbit * .91);
        context.scale(1, .28 + (orbit % 3) * .16);
        context.lineWidth = Math.max(.55, (orbit === 1 ? 1.35 : .75) * ratio);
        const fragments = 2 + orbit % 2;
        for (let fragment = 0; fragment < fragments; fragment++) {
          const start = fragment / fragments * Math.PI * 2 + time * (.035 + orbit * .006);
          const length = Math.PI * (.42 + (orbit % 3) * .1);
          const segments = 20;
          for (let segment = 0; segment < segments; segment++) {
            const p = segment / segments;
            const a0 = start + length * p;
            const a1 = start + length * (segment + 1) / segments;
            const fade = Math.sin(p * Math.PI);
            context.strokeStyle = accent;
            context.globalAlpha = fade * (.08 + low * .18 + pulseSceneFlash * .04 + (orbit === 1 ? .1 : 0)) * pulseOpacity;
            context.beginPath();
            context.arc(0, 0, radius, a0, a1 + .004);
            context.stroke();
          }
        }
        context.restore();
      }

      context.setLineDash([]);

      moteTintGroups.forEach(group => { context.fillStyle = group.color; group.motes.forEach((mote) => {
        mote.angle += deltaSeconds * mote.speed * settings.animationSpeed * (1 + low * 1.25 + pulseMidLevel * .95 + .32 * music.phrase);
        const orbit = orbitRadius * mote.radius;
        const cos = Math.cos(mote.angle);
        const sin = Math.sin(mote.angle);
        const x = cx + cos * orbit;
        const y = cy + sin * orbit * (.22 + Math.abs(mote.tilt) * .48) + cos * orbit * mote.tilt * .17;
        const sparkle = Math.pow(Math.max(0, Math.sin(time * (2.1 + mote.response * 3) + mote.phase)), 8);
        const moteBeatFlash = pulseSceneFlash * (.4 + mote.response * .22);
        const moteRadius = Math.max(.55, mote.size * ratio * (1.18 + sparkle * .82 + moteBeatFlash * .44) * starEffectSize);
        if (glow > 0) {
          const moteGlow = Math.min(.28, (.025 + sparkle * .06 + moteBeatFlash * .16) * glow);
          context.globalAlpha = moteGlow * pulseOpacity;
          context.beginPath();
          context.arc(x, y, moteRadius * (1.75 + glow * .38), 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = Math.min(1, .22 + low * mote.response * .42 + sparkle * (.28 + low * .42 + pulseHighLevel * .45) + moteBeatFlash) * pulseOpacity;
        context.beginPath();
        context.arc(x, y, moteRadius, 0, Math.PI * 2);
        context.fill();
        const sparkEnergy = pulseHighLevel * mote.response * sparkle;
        if (sparkEnergy > .08) {
          const sparkLength = orbitRadius * (.008 + sparkEnergy * .018);
          context.globalAlpha = Math.min(.34, sparkEnergy * .42) * pulseOpacity;
          context.lineWidth = Math.max(.45, .62 * ratio * starEffectSize);
          context.strokeStyle = group.color;
          context.beginPath();
          context.moveTo(x, y);
          context.lineTo(x - sin * sparkLength, y + cos * sparkLength * .45);
          context.stroke();
        }
      }); });

      }
      // Dropped matter: orbits faster and falls faster as it nears the hole,
      // with a short trail, warm once it is close.
      for (let index = pulseInfall.length - 1; index >= 0; index--) {
        const piece = pulseInfall[index];
        const closeness = coreRadius / Math.max(coreRadius, piece.radius);
        // Dropped by the pointer, so it falls at the unpaused speed even while the music is paused.
        piece.angle += deltaSeconds * 1.1 * piece.speed * animationSpeedBase
          * Math.pow(orbitRadius / Math.max(coreRadius, piece.radius), 1.5);
        piece.radius -= deltaSeconds * scale * .12 * piece.speed * animationSpeedBase * (.6 + 4 * closeness * closeness);
        if (piece.radius <= coreRadius * 1.02) {
          pulseInfall.splice(index, 1);
          pulseFeed = Math.min(1, pulseFeed + .05);
          if (currentTime - pulseFeedWaveAt > .6) {
            pulseFeedWaveAt = currentTime;
            if (!calm && !pulseShockwaves.some(wave => wave.progress < .3))
              pulseShockwaves.push({ progress: 0, strength: .6, tilt: -.08 + Math.random() * .16, radius: 0 });
          }
          continue;
        }
        const x = cx + Math.cos(piece.angle) * piece.radius;
        const y = cy + Math.sin(piece.angle) * piece.radius * infallFlatten(piece.radius);
        if (studio) {
          studio.piece(x,y,Math.max(3,piece.size*ratio*starEffectSize*6),pulseOpacity*(.6+.4*closeness));
          continue;
        }
        const pieceColor = closeness > .45 ? starTintColors.warm : accent;
        const pieceAlpha = Math.min(1, .55 + closeness * .4) * pulseOpacity;
        if (piece.drawn) {
          context.globalAlpha = pieceAlpha * .55;
          context.strokeStyle = pieceColor;
          context.lineWidth = Math.max(.5, piece.size * 1.1 * ratio * starEffectSize);
          context.beginPath();
          context.moveTo(piece.x, piece.y);
          context.lineTo(x, y);
          context.stroke();
        }
        const pieceRadius = Math.max(.6, piece.size * (1 + closeness * .6) * ratio * starEffectSize);
        context.fillStyle = pieceColor;
        if (glow > 0) {
          context.globalAlpha = Math.min(.3, .12 * glow) * pieceAlpha;
          context.beginPath();
          context.arc(x, y, pieceRadius * (2.4 + glow * .4), 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = pieceAlpha;
        context.beginPath();
        context.arc(x, y, pieceRadius, 0, Math.PI * 2);
        context.fill();
        piece.x = x;
        piece.y = y;
        piece.drawn = true;
      }

      if (studio) {
        // A quiet verse lets the disk drift (.6×); a loud chorus spins it up (1.3×).
        if (pulseDiskClock < 0) pulseDiskClock = time;
        pulseDiskClock += deltaSeconds * settings.animationSpeed * sectionPace(music.energy, calm ? .32 : 1);
        studio.energy(music.energy);
        studio.draw(options,layout,deltaSeconds,pulseDiskClock,0,palette.accent,low,Math.max(0,pulseMidLevel+.22*music.phrase),pulseHighLevel,pulseSceneFlash,
          pulseLens.x,pulseLens.y,pointerPresence*pointerGain,pointerHold,shadowMotion,pulseFeed);
      } else {
      // Accretion glow and disk are rendered before the dark core so the
      // event horizon cleanly occludes their rear half.
      const haloRadius = coreRadius * (2.18 + glow * .3 + pulseEnergy * .075);
      const halo = context.createRadialGradient(cx, cy, coreRadius * .62, cx, cy, haloRadius);
      halo.addColorStop(0, "rgba(0,0,0,0)");
      halo.addColorStop(.38, accent);
      halo.addColorStop(.57, accent);
      halo.addColorStop(1, "rgba(0,0,0,0)");
      if (glow > 0) {
        const outerHaloRadius = haloRadius * (1.08 + glow * .1);
        const outerHalo = context.createRadialGradient(cx, cy, coreRadius * .82, cx, cy, outerHaloRadius);
        outerHalo.addColorStop(0, "transparent");
        outerHalo.addColorStop(.42, accent);
        outerHalo.addColorStop(1, "transparent");
        context.globalAlpha = Math.min(.24, glow * (.055 + pulseSceneFlash * .075 + low * .035 + pulseFeed * .09)) * pulseOpacity;
        context.fillStyle = outerHalo;
        context.beginPath();
        context.arc(cx, cy, outerHaloRadius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = Math.min(.72, .25 + low * .24 + pulseSceneFlash * .16 + glow * .08 + pulseFeed * .22) * pulseOpacity;
      context.fillStyle = halo;
      context.beginPath();
      context.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      context.fill();

      context.fillStyle = accent;
      context.strokeStyle = accent;
      context.save();
      context.translate(cx, cy);
      context.rotate(-.035 + Math.sin(time * .17) * .012);
      if (glow > 0) {
        const diskBloom = Math.min(.2, glow * (.04 + pulseSceneFlash * .07 + low * .03));
        context.globalAlpha = diskBloom * pulseOpacity;
        context.lineWidth = Math.max(1.2, (3.2 + glow * 1.1) * ratio * pulseEffectScale);
        context.strokeStyle = makeLineGradient(-coreRadius * 3.1, coreRadius * 3.1, diskBloom * pulseOpacity);
        context.beginPath();
        context.ellipse(0, 0, coreRadius * (2.05 + pulseEnergy * .04), coreRadius * (.205 + pulseEnergy * .03), 0, 0, Math.PI * 2);
        context.stroke();
      }
      for (let disk = 0; disk < 7; disk++) {
        context.globalAlpha = (.065 + low * .05 + pulseMidLevel * .085 + pulseSceneFlash * .035 + pulseFeed * .1 + (disk === 3 ? .2 + pulseSceneFlash * .055 : 0)) * pulseOpacity;
        context.lineWidth = Math.max(.5, (.62 + (6 - Math.abs(3 - disk)) * .22 + low * .75 + pulseMidLevel * .7) * ratio * pulseEffectScale);
        context.strokeStyle = makeLineGradient(-coreRadius * 2.9, coreRadius * 2.9, context.globalAlpha);
        context.beginPath();
        context.ellipse(0, 0, coreRadius * (1.35 + disk * .24 + pulseEnergy * .035), coreRadius * (.15 + disk * .027 + pulseEnergy * .024), 0, 0, Math.PI * 2);
        context.stroke();
      }
      context.restore();

      context.globalCompositeOperation = "source-over";
      const darkness = context.createRadialGradient(cx - coreRadius * .12, cy - coreRadius * .16, coreRadius * .06, cx, cy, coreRadius * 1.16);
      // As ink the page inverts the canvas: the silhouette is painted light so it shows dark.
      const shade = (red: number, green: number, blue: number, alpha: number) => options.ink
        ? `rgba(${255 - red},${255 - green},${255 - blue},${alpha})` : `rgba(${red},${green},${blue},${alpha})`;
      darkness.addColorStop(0, shade(0, 0, 0, .94));
      darkness.addColorStop(.42, shade(0, 2, 3, .82));
      darkness.addColorStop(.72, shade(1, 5, 7, .46));
      darkness.addColorStop(1, shade(2, 8, 10, 0));
      context.fillStyle = darkness;
      context.globalAlpha = pulseOpacity;
      context.beginPath();
      context.arc(cx, cy, coreRadius * 1.16, 0, Math.PI * 2);
      context.fill();

      // The near side of the disk passes in front of the black silhouette.
      context.globalCompositeOperation = "lighter";
      context.globalAlpha = Math.min(1, .44 + low * .32 + pulseMidLevel * .18 + pulseSceneFlash * .12 + pulseFeed * .3) * pulseOpacity;
      context.lineWidth = Math.max(1, (1.3 + pulseEnergy * 1.05 + pulseMidLevel * .45) * ratio * pulseEffectScale);
      context.strokeStyle = makeLineGradient(cx - coreRadius * 2.5, cx + coreRadius * 2.5, context.globalAlpha);
      context.beginPath();
      context.ellipse(cx, cy, coreRadius * (2.32 + pulseEnergy * .05), coreRadius * (.21 + pulseEnergy * .046), -.035, 0, Math.PI);
      context.stroke();
      context.globalAlpha = Math.min(1, .34 + low * .28 + pulseSceneFlash * .08 + pulseFeed * .25) * pulseOpacity;
      context.lineWidth = Math.max(.75, (1 + low * .85 + pulseBeat * .32) * ratio * pulseEffectScale);
      context.strokeStyle = makeLineGradient(cx - coreRadius * 1.2, cx + coreRadius * 1.2, context.globalAlpha);
      context.beginPath();
      context.arc(cx, cy, coreRadius * 1.06, Math.PI * 1.04, Math.PI * 1.96);
      context.stroke();
      context.globalCompositeOperation = "source-over";
      context.fillStyle = accent;
      context.globalAlpha = 1;
      }
    } else if (mode === "particles") {
      const context = surface2D;
      // Pointer: the flight turns towards the pointer (the vanishing point
      // follows it and the stars sweep the other way), and a held press warps.
      const steerEase = 1 - Math.exp(-deltaSeconds / .45);
      starfieldSteerX += ((pointer.x - .5) * pointerPresence * Math.min(1.5, pointerGain) - starfieldSteerX) * steerEase;
      starfieldSteerY += ((pointer.y - .5) * pointerPresence * Math.min(1.5, pointerGain) - starfieldSteerY) * steerEase;
      // Calm: a held press only nudges the flight instead of warping it.
      const warp = pointerHold * (calm ? .3 : 1);
      const cx = width / 2 + starfieldSteerX * width * .5, cy = height / 2 + starfieldSteerY * height * .5;
      const perspective = Math.min(width, height) * .64;
      // The same kick detector as the galaxy and black hole. The old one
      // averaged 94–1300 Hz, so it missed kicks and flashed on vocals.
      music.update(data, audio.meters().sampleRate, now / 1000, deltaSeconds);
      for (let i = 0; i < starDetail.length; i++) starDetail[i] = music.binDetail(i);
      const starBeatFlash = music.beat * .62 * flashGain;
      // Flight speed has inertia: it picks up over ~half a second and coasts
      // down over a second, instead of jerking with every change in level.
      const targetPace = .15 + music.level * .27 + starBeatFlash * .026;
      starfieldPace += (targetPace - starfieldPace)
        * (1 - Math.exp(-deltaSeconds / (targetPace > starfieldPace ? .6 : 1.2)));
      const travel = deltaSeconds * starfieldPace * settings.animationSpeed * (1 + warp * 4.5);
      const paceEase = 1 - Math.exp(-deltaSeconds / .5);
      // A sparkle peak must span at least two frames, or at 30 FPS half of
      // them show up as single-frame strobe pops.
      const maximumTwinkleRate = visualizerTargetFps(options) * .175;
      const starGlow = Math.max(0, Math.min(3, glowStrength));
      const starGlintGlow = glintGlowOf(starGlow);
      const starfieldOpacity = barOpacity;
      const starfieldEffectSize = starEffectSize * .6;
      if (context) {
        context.globalCompositeOperation = "lighter";
        context.shadowBlur = 0;
        context.lineCap = "round";
      }
      const starGlints: Glint[] = [];
      // Each colour group sets its style once; a star's trail matches it.
      fieldTintGroups.forEach(group => {
        if (context) context.fillStyle = context.strokeStyle = group.color;
        const rgb = group.tint === "jewel" ? palette.nebula : palette[group.tint];
        group.stars.forEach((particle) => {
          const energy = music.bin(particle.frequency);
          particle.previousZ = particle.z;
          // Each star eases towards its own band's speed as well.
          const parallax = starDetail[particle.frequency];
          particle.pace += (.72 + particle.size * .2 + energy * .75 + .31 * parallax - particle.pace) * paceEase;
          particle.z -= travel * particle.pace;
          if (starfieldSteerX || starfieldSteerY) {
            particle.x -= starfieldSteerX * travel * .9;
            particle.y -= starfieldSteerY * travel * .9;
          }
          particle.twinkle += deltaSeconds * Math.min(maximumTwinkleRate,
            particle.twinkleSpeed * (1 + energy * 1.8) * settings.animationSpeed);
          if (particle.z <= .025) {
            particle.x = (Math.random() - .5) * 2.2;
            particle.y = (Math.random() - .5) * 1.45;
            particle.z = 1;
            particle.previousZ = 1;
            particle.size = .26 + Math.random() * .84;
            particle.twinkleSpeed = 1.3 + Math.random() * 6.7;
            particle.response = .25 + Math.random() * .95;
          }
          const x = cx + particle.x / particle.z * perspective;
          const y = cy + particle.y / particle.z * perspective;
          // A constant exposure interval keeps the trail length stable across frame rates.
          const exposureZ = particle.previousZ === particle.z ? particle.z
            : particle.z + (particle.previousZ - particle.z) / (60 * deltaSeconds);
          const previousX = cx + particle.x / exposureZ * perspective;
          const previousY = cy + particle.y / exposureZ * perspective;
          if (x < -40 || x > width + 40 || y < -40 || y > height + 40) {
            particle.z = 1;
            particle.previousZ = 1;
            particle.x = (Math.random() - .5) * 2.2;
            particle.y = (Math.random() - .5) * 1.45;
            return;
          }
          const depth = 1 - particle.z;
          const slowShimmer = .58 + Math.sin(particle.twinkle) * .23;
          const sharpSparkle = Math.pow(Math.max(0, Math.sin(particle.twinkle * 2.17 + particle.frequency)), 9);
          const musicalFlash = Math.min(1.4,
            energy * particle.response * (.18 + sharpSparkle * .82)
            + starBeatFlash * (.4 + particle.response * .22));
          const shimmer = slowShimmer + musicalFlash;
          // Trails, halos and flares fade in from their thresholds instead of
          // appearing at once across the field on every beat.
          const trailFade = Math.max(Math.min(1, Math.max((depth - .26) / .12, (musicalFlash - .32) / .3)),
            warp * Math.min(1, depth * 2.5));
          const trailAlpha = Math.min(1, (.25 + depth * .58 + musicalFlash * .68) * shimmer) * trailFade * starfieldOpacity;
          const trailWidth = Math.max(.52, (particle.size * .72 + depth * .92 + energy * particle.response * .52) * ratio * starfieldEffectSize);
          const coreAlpha = Math.min(1, .48 + depth * .52 + musicalFlash) * starfieldOpacity;
          const starRadius = Math.max(.55, (particle.size + depth * .82 + musicalFlash * .65) * ratio * starfieldEffectSize);
          // The same glints as the galaxy's arms, on nearer stars as they twinkle.
          const nearness = Math.min(1, Math.max(0, (depth - .3) / .3));
          const glintSparkle = Math.pow(Math.max(0, Math.sin(particle.twinkle + particle.frequency)), 8);
          const glintStrength = (glintSparkle * (.55 + energy * .6) + starBeatFlash * .5) * nearness;
          if (glintStrength > GLINT_THRESHOLD && glintLimit && starGlintGlow > 0)
            starGlints.push({ x, y, size: starRadius * 2, strength: glintStrength, color: group.tint === "warm" ? glintColors.warm : glintColors.ice });
          const haloFade = Math.min(1, Math.max((depth - .18) / .1, (musicalFlash - .18) / .2));
          const haloAlpha = starGlow > 0 && haloFade > 0 ? Math.min(.42, (.035 + depth * .075 + musicalFlash * .14) * starGlow) * haloFade * starfieldOpacity : 0;
          const halo = haloAlpha ? Math.max(1.25, (particle.size + 1.2 + depth * 2.15 + musicalFlash * 1.7) * ratio * (.72 + starGlow * .28) * starfieldEffectSize) : 0;
          const flareFade = Math.min(1, (musicalFlash - .52) / .35);
          const flareAlpha = flareFade > 0 ? Math.min(.82, musicalFlash * (.42 + starGlow * .13)) * flareFade * starfieldOpacity : 0;
          const flare = flareAlpha ? Math.max(1.1, (particle.size + musicalFlash * (1.8 + starGlow * .42)) * ratio * starfieldEffectSize) : 0;
          if (!context) {
            gpu!.add(x, y, previousX, previousY, starRadius, trailWidth / 2, halo, flare,
              coreAlpha, trailAlpha, haloAlpha, flareAlpha, rgb, false, particle.size);
            return;
          }
          if (trailFade > 0) {
            context.globalAlpha = trailAlpha;
            context.lineWidth = trailWidth;
            context.beginPath();
            context.moveTo(previousX, previousY);
            context.lineTo(x, y);
            context.stroke();
          }
          context.globalAlpha = coreAlpha;
          context.beginPath();
          context.arc(x, y, starRadius, 0, Math.PI * 2);
          context.fill();
          if (haloAlpha) {
            context.globalAlpha = haloAlpha;
            context.beginPath();
            context.arc(x, y, halo, 0, Math.PI * 2);
            context.fill();
          }
          if (flareAlpha) {
            context.globalAlpha = flareAlpha;
            context.beginPath();
            context.arc(x, y, flare, 0, Math.PI * 2);
            context.fill();
          }
        });
      });
      drawGlints(starGlints, starGlintGlow);
      distance += travel;
      gpu?.flush(cx,cy,distance,Math.min(3,travel/deltaSeconds*3),starBeatFlash,music.mid,palette.accent,
        barOpacity,starGlow,settings.glintAmount ?? 1,particleScaleOf(options),ratio,options.starDepth,options.aurora?.refined);
      if (context) {
        context.globalCompositeOperation = "source-over";
        context.globalAlpha = 1;
        context.fillStyle = context.strokeStyle = accent;
      }
    } else {
      const context = surface2D!;
      const bars = Math.max(12, Math.min(settings.barCount, data.length));
      // A glint on a peak marker once its bar has topped out: it swells and
      // fades over PEAK_GLINT_MS from the moment the peak was set, so it never
      // pops in, and only high peaks get one.
      const barGlints: Glint[] = [];
      const barGlintGlow = glintGlowOf(Math.min(2, Math.max(0, glowStrength)));
      const peakGlint = (index: number, x: number, y: number, glintSize: number) => {
        const peak = peakBars[index] ?? 0;
        const age = now - (peakTimes[index] ?? -Infinity);
        if (!glintLimit || barGlintGlow <= 0 || peak < PEAK_GLINT_LEVEL || age <= 0 || age >= PEAK_GLINT_MS) return;
        const lift = Math.min(1, (peak - PEAK_GLINT_LEVEL) / (1 - PEAK_GLINT_LEVEL) * 1.6);
        const strength = GLINT_THRESHOLD + (1 - GLINT_THRESHOLD) * lift * Math.sin(Math.PI * age / PEAK_GLINT_MS);
        if (strength > GLINT_THRESHOLD) barGlints.push({ x, y, size: glintSize, strength, color: glintColors.ice });
      };
      // The same beat tracker as the particle scenes, for a soft glow on the kick.
      music.update(data, audio.meters().sampleRate, now / 1000, deltaSeconds, false);
      const barGlow = Math.min(2, Math.max(0, glowStrength));
      const beatGlow = Math.min(1.5, music.beat * flashGain);
      const attack = spectrumRise(deltaSeconds, calm);
      const fall = (playing ? visualDecaySpeed : Math.max(.5, visualDecaySpeed)) * deltaSeconds;
      // By default every bar follows its own bins, with
      // the bass, mids and treble each given a share of the row; the tuning
      // panel can bring back the old linear scale.
      const linear = Boolean(settings.linearSpectrum);
      if (!linear) bandLevels = barSpectrumLevels(data, bars, audio.meters().sampleRate, barSpectrum, deltaSeconds, settings.sensitivity);
      /** A bar's height, 0–1: the old linear bytes times the sensitivity, or the default scale's own heights. */
      const bandHeight = (index: number, linearShare: number) => linear
        ? Math.min(1, data[Math.floor(index * data.length / bars * linearShare)] / 255 * settings.sensitivity)
        : bandLevels[index];
      const localDetail = (index: number) => music.binDetail(
        (barSpectrum.from![index] + barSpectrum.to![index] - 1) * .5);
      if (mode === "radial") {
        const scale = Math.min(width, height);
        // The ring breathes with the bass: it swells quickly and settles slowly (calm: half as far, twice as slow).
        const bassTarget = .61 * Math.max(0, Math.min(1, (music.low - .3) / .7)) * (calm ? .5 : 1);
        radialBass += (bassTarget - radialBass) * (1 - Math.exp(-deltaSeconds / ((bassTarget > radialBass ? .12 : .45) * (calm ? 2 : 1))));
        const cx = width / 2, cy = height / 2, radius = scale * (.17 + radialBass * .035 + beatGlow * .006);
        if (!studio) context.lineWidth = settings.lineWidth * ratio;
        for (let i = 0; i < bars; i++) {
          const band = bandHeight(i, .46);
          const energy = linear ? band : Math.min(1, band * (1 + .22 * localDetail(i)));
          // The linear scale keeps its curve, which pulls quiet bands down and
          // peaks up; the default scale's expander already does that, and the
          // curve on top of it pinned every spoke from 0.76 up (2.18.42).
          const raw = linear ? Math.min(1, (energy ** 1.42) * 1.48) : energy;
          const previous = displayedBars[i] ?? 0;
          const value = raw > previous ? previous + (raw - previous) * attack : Math.max(raw, previous - fall);
          displayedBars[i] = value;
          if (raw >= (peakBars[i] ?? 0)) {
            peakBars[i] = raw;
            peakTimes[i] = now;
          } else if (now - (peakTimes[i] ?? 0) > settings.peakHoldMs) {
            peakBars[i] = Math.max(value, (peakBars[i] ?? 0) - fall * .46);
          }
          if (studio) { studio.band(i,value,peakBars[i]); continue; }
          const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
          context.beginPath();
          context.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
          context.lineTo(cx + Math.cos(angle) * (radius + value * height * .31), cy + Math.sin(angle) * (radius + value * height * .31));
          context.globalAlpha = barOpacity;
          context.stroke();
          const peakRadius = radius + (peakBars[i] ?? value) * height * .31;
          const markerThickness = Math.max(.8 * ratio, settings.lineWidth * ratio * .55);
          const markerWidth = Math.max(.65, settings.lineWidth * ratio);
          const markerX = cx + Math.cos(angle) * peakRadius;
          const markerY = cy + Math.sin(angle) * peakRadius;
          context.save();
          context.translate(markerX, markerY);
          context.rotate(angle);
          context.globalAlpha = barOpacity * (.3 + Math.min(1, peakBars[i] ?? 0) * .34);
          context.fillStyle = accent;
          context.fillRect(-markerThickness / 2, -markerWidth / 2, markerThickness, markerWidth);
          context.restore();
          peakGlint(i, markerX, markerY, Math.max(1.2 * ratio, Math.min(2.6 * ratio, markerWidth * .8)));
        }
        if (!studio && barGlow > 0) {
          // Halo: every spoke once more, wider and faint, in one path; and a
          // soft ring round the inner circle that rises with the kick.
          context.globalCompositeOperation = "lighter";
          context.globalAlpha = Math.min(.4, (.07 + beatGlow * .16) * barGlow) * barOpacity;
          context.lineWidth = settings.lineWidth * ratio * 2.8;
          context.beginPath();
          for (let i = 0; i < bars; i++) {
            const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
            const reach = radius + (displayedBars[i] ?? 0) * height * .31;
            context.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
            context.lineTo(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach);
          }
          context.stroke();
          const ringAlpha = Math.min(.35, beatGlow * .26 * barGlow) * barOpacity;
          if (ringAlpha > .005) {
            const ring = context.createRadialGradient(cx, cy, radius * .78, cx, cy, radius * 1.4);
            ring.addColorStop(0, "transparent");
            ring.addColorStop(.32, accent);
            ring.addColorStop(1, "transparent");
            context.globalAlpha = ringAlpha;
            context.fillStyle = ring;
            context.beginPath();
            context.arc(cx, cy, radius * 1.4, 0, Math.PI * 2);
            context.fill();
            context.fillStyle = accent;
          }
          context.globalCompositeOperation = "source-over";
        }
        if (!studio) context.globalAlpha = 1;
      } else {
        const gap = Math.min(3 * ratio, width / bars * .3);
        const barWidth = Math.max(1, width / bars - gap);
        for (let i = 0; i < bars; i++) {
          const band = bandHeight(i, .5);
          const raw = mode === "mirror" && !linear
            ? Math.min(1, band * (1 + .18 * localDetail(i))) : band;
          const previous = displayedBars[i] ?? 0;
          const value = raw > previous ? previous + (raw - previous) * attack : Math.max(raw, previous - fall);
          displayedBars[i] = value;
          if (raw >= (peakBars[i] ?? 0)) {
            peakBars[i] = raw;
            peakTimes[i] = now;
          } else if (now - (peakTimes[i] ?? 0) > settings.peakHoldMs) {
            peakBars[i] = Math.max(value, (peakBars[i] ?? 0) - fall * .55);
          }
          if (studio) { studio.band(i,value,peakBars[i]); continue; }
          const h = Math.max(2 * ratio, value * height * (mode === "mirror" ? .42 : .82));
          const x = i * (barWidth + gap);
          if (mode === "mirror") {
            context.globalAlpha = barOpacity;
            context.fillRect(x, height / 2 - h, barWidth, h);
            context.globalAlpha = barOpacity * .55;
            context.fillRect(x, height / 2, barWidth, h);
            const mirrorPeakHeight = (peakBars[i] ?? value) * height * .42;
            const mirrorPeakThickness = Math.max(1, ratio);
            const upperPeakY = height / 2 - mirrorPeakHeight;
            const lowerPeakY = height / 2 + mirrorPeakHeight - mirrorPeakThickness;
            context.globalAlpha = barOpacity;
            context.fillRect(x, upperPeakY, barWidth, mirrorPeakThickness);
            context.globalAlpha = barOpacity * .55;
            context.fillRect(x, lowerPeakY, barWidth, mirrorPeakThickness);
            context.globalAlpha = 1;
            peakGlint(i, x + barWidth / 2, upperPeakY, Math.max(1.2 * ratio, Math.min(2.6 * ratio, barWidth * .7)));
          } else {
            context.globalAlpha = barOpacity;
            context.fillRect(x, height - h, barWidth, h);
            const peakY = height - (peakBars[i] ?? 0) * height * .82;
            context.globalAlpha = barOpacity * .75;
            context.fillRect(x, peakY, barWidth, Math.max(1, ratio));
            context.globalAlpha = 1;
            peakGlint(i, x + barWidth / 2, peakY, Math.max(1.2 * ratio, Math.min(2.6 * ratio, barWidth * .7)));
          }
        }
        if (!studio && barGlow > 0) {
          // Halo: the bars once more, a little wider, in two faint passes of
          // one path each (overlapping halos fill once), then a soft band of
          // light along the base, or the centre line, that rises with the kick.
          context.globalCompositeOperation = "lighter";
          const haloAlpha = Math.min(.4, (.06 + beatGlow * .16) * barGlow) * barOpacity;
          const pad = Math.max(ratio, Math.min(gap, 2.5 * ratio));
          for (const [spread, share] of [[1, 1], [2.4, .45]] as const) {
            const grow = pad * spread;
            context.globalAlpha = haloAlpha * share;
            context.beginPath();
            for (let i = 0; i < bars; i++) {
              const h = Math.max(2 * ratio, (displayedBars[i] ?? 0) * height * (mode === "mirror" ? .42 : .82));
              const x = i * (barWidth + gap);
              if (mode === "mirror") context.rect(x - grow, height / 2 - h - grow, barWidth + grow * 2, h * 2 + grow * 2);
              else context.rect(x - grow, height - h - grow, barWidth + grow * 2, h + grow);
            }
            context.fill();
          }
          const bandAlpha = Math.min(.3, beatGlow * .2 * barGlow) * barOpacity;
          if (bandAlpha > .005) {
            const band = mode === "mirror"
              ? context.createLinearGradient(0, height * .22, 0, height * .78)
              : context.createLinearGradient(0, height, 0, height * .5);
            if (mode === "mirror") {
              band.addColorStop(0, "transparent");
              band.addColorStop(.5, accent);
              band.addColorStop(1, "transparent");
            } else {
              band.addColorStop(0, accent);
              band.addColorStop(1, "transparent");
            }
            context.globalAlpha = bandAlpha;
            context.fillStyle = band;
            if (mode === "mirror") context.fillRect(0, height * .22, width, height * .56);
            else context.fillRect(0, height * .5, width, height * .5);
            context.fillStyle = accent;
          }
          context.globalCompositeOperation = "source-over";
          context.globalAlpha = 1;
        }
      }
      studio?.draw(options,layout,deltaSeconds,animationClock,0,palette.accent,radialBass,music.mid,music.high,
        beatGlow,0,0,0,0,0,0,bars);
      if (barGlints.length) {
        context.globalCompositeOperation = "lighter";
        drawGlints(barGlints, barGlintGlow);
        context.globalCompositeOperation = "source-over";
        context.globalAlpha = 1;
      }
    }
    frame++;
    // Paused and still for a moment: rest until playback or the pointer wakes the scene.
    if (playing) {
      pausedAt = -1;
      stillSince = -1;
    } else {
      if (pausedAt < 0) pausedAt = now;
      let barsStill = true;
      if (!PARTICLE_MODES.includes(mode)) {
        let checksum = 0;
        for (let index = 0; index < displayedBars.length; index++) checksum += displayedBars[index] + (peakBars[index] ?? 0);
        barsStill = Math.abs(checksum - barsChecksum) < 1e-4;
        barsChecksum = checksum;
      }
      const still = barsStill && motion === 0 && accentFade >= 1 && !galaxyLayersStale && music.beat < .01
        && pointerHold < .01 && Math.abs(pointerPresence - (pointerActive ? 1 : 0)) < .01
        && Math.abs(pulseLens.velocityX) + Math.abs(pulseLens.velocityY) < .001
        && !pulseShockwaves.length && !pulseInfall.length && !galaxyPressWaves.length
        // A beat density wave still running out through the arms (it does not
        // follow the motion easing) finishes first, or it would freeze as a lit ring.
        && galaxyWaveProgress >= 1;
      if (!still) stillSince = -1;
      else if (stillSince < 0) stillSince = now;
      if ((stillSince >= 0 && now - stillSince >= REST_AFTER_STILL_MS) || now - pausedAt >= REST_LATEST_MS) resting = true;
    }
  };

  const update = (next: VisualizerSceneOptions) => {
    if (visualizerSceneStructure(next) !== visualizerSceneStructure(options)) return false;
    const previous = options;
    if (next.sourceKey !== previous.sourceKey) {
      displayedBars.length = peakTimes.length = peakBars.length = 0;
      barSpectrum.fresh = true;
      galaxyWaveProgress = 2;
      galaxyWaveStrength = radialBass = pulseBeatApplied = 0;
      pulseCoreMotion = pulseCoreVelocity = displayedPulseEnergy = 0;
      pulseShockwaves.length = 0;
      galaxyLow = galaxyMid = galaxyHigh = pulseMidLevel = pulseHighLevel = 0;
    }
    options = next;
    studio?.update(next);
    const lineWidthChanged = next.settings.lineWidth !== settings.lineWidth;
    const accentShareChanged = next.settings.accentShare !== settings.accentShare;
    Object.assign(settings, next.settings);
    readTuning();
    music.calm = calm;
    glintLimit = glintLimitFor();
    starEffectSize = .5 + settings.lineWidth / 3;
    interactive = Boolean(next.interactive);
    if (!interactive) {
      pointer.inside = false;
      pointer.pressed = false;
      pendingPresses.length = 0;
    }
    // The galaxy's dust is baked at the effect size; the black hole's warm zone and the starfield's colour mix are assigned.
    if (!studio && mode === "waveform" && lineWidthChanged) galaxyLayersStale = true;
    if ((lineWidthChanged || accentShareChanged) && fieldTintsAssigned) assignFieldTints();
    if (next.accent !== previous.accent) {
      previewFade = Boolean(next.aurora?.refined || previous.aurora?.refined);
      startAccentFade(next.accent);
    }
    // Paused from full speed: the motion eases out at the playing frame rate (ECO always draws at its paused rate).
    if (playingOf(next)) easingOut = false;
    else if (playingOf(previous) && previous.playbackActive && !next.playbackActive) easingOut = true;
    wake();
    return true;
  };

  return {
    resize,
    setLensImage: image => { lensBackground = image; studio?.background(image); wake(); },
    setLensFocus: (x, y) => { lensFocus.x = x; lensFocus.y = y; studio?.focus(x,y); wake(); },
    draw,
    pointer: pointerState,
    failure: gpu?.failure ?? studio?.failure, dispose: gpu?.dispose ?? studio?.dispose,
    releaseContext: gpu?.releaseContext ?? studio?.releaseContext,
    update,
    resting: () => resting,
    wake,
    carry: () => ({
      music,
      galaxyLayerAngles: [...galaxyLayerAngles],
      galaxyCorePhase,
      galaxyRotationVelocity,
      starfieldPace,
      flight: mode === "particles" ? { stars: particles, rolls: fieldRolls, distance, steerX: starfieldSteerX, steerY: starfieldSteerY,
        hold: pointerHold, presence: pointerPresence, motion, lastDraw } : undefined
    })
  };
}
