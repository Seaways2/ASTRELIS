import { box, cabinet, canopy, glow, grad, texture, type Paint } from "../physical/materials";
import type { Rgb } from "../galaxyPalette";
import { frameIsDue, nextFrameDue, spectrumRise } from "../framePacing";
import type { VisualizerAudioSource, VisualizerLayout, VisualizerScene, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { stepVuNeedle, vuReferenceOf, vuTargetOfRms, type VuNeedle } from "../vuBallistics";
import { createStudioVuPainter } from "./studioVu";
import { studioSpectrumBands, studioSpectrumHz, studioSpectrumLevels, type StudioSpectrumState } from "./studioVuSpectrum";

/**
 * What the Studio VU scene borrows from visualizerScene.ts. Passed in rather
 * than imported, so the two modules do not import each other (visualizerScene
 * picks this scene before it takes a 2D context).
 */
export interface StudioVuSceneHelpers {
  visualizerTargetFps(options: Pick<VisualizerSceneOptions, "playbackActive" | "settings">): number;
  visualizerSceneStructure(options: VisualizerSceneOptions): string;
  parseAccent(value: string): Rgb;
}

// Fit the front panel into a solid walnut housing. Keep all the front-facing
// members parallel to the painted meter panel, including the two brass inlays.
function housing(c: Paint, finishes?: ImageBitmap) {
  glow(c,600,470,539,29,"#000 #000e #0000");
  box(c,105,-83,990,564,30,grad(c,0,-83,0,564,"#5b3920 #231208 #150d08"),"#110c09",2);
  texture(c,finishes,"walnut",105,-83,990,564,.83);
  for (const side of [-1,1]) {
    c.save();
    c.translate(600 + side*495,0); c.scale(-side,1);
    c.beginPath(); c.roundRect(0,-83,990,564,30); c.clip();
    // Vertical end grain. Sample a different section on each side.
    c.save(); c.translate(0,481); c.rotate(-Math.PI/2);
    box(c,0,0,564,92,0,"#321b10");
    texture(c,finishes,"walnut",side<0 ? -97 : 0,0,667,92,.80);
    c.restore();
    box(c,0,-83,92,564,0,grad(c,0,0,92,0,"#030306ed #e9cfab33 #1009084c #351d0b24 #07040235 #1207036b #030201e0"));
    box(c,0,-83,92,564,0,grad(c,0,-83,0,564,"#f5cc8c21 #0000 #0000 #160a0679 #070404cb"));
    box(c,53,-83,4,564,1,grad(c,53,0,4,0,"#1d1008 #f1ce8b #805927 #291701"));
    c.restore();
  }
  box(c,171,-83,858,564,26,grad(c,171,0,858,0,"#47290e #d9b771 #5c3e21 #cfab72 #533415"),"#0b0806",2);
  box(c,173,-81,854,560,24,"#0b0a0c");
  box(c,122,477,956,6,3,grad(c,0,477,0,6,"#745134 #100905 #070707"));
}

/** Paused, the scene rests once the needles and LEDs have settled, and at the latest after this long. */
const REST_LATEST_MS = 8000;

/**
 * Studio VU (录音室双表) as a VisualizerScene: two needles on the per-channel
 * RMS (MeterSnapshot.leftRms / rightRms) through the VU ballistics, and a
 * log-frequency spectrum (studioVuSpectrum.ts) as LED columns with peak holds. The painting is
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
  let finishes: ImageBitmap | undefined;
  let lastLayout: VisualizerLayout | undefined;
  let shell: VisualizerSurface | undefined, dx=0, dy=0;
  const painter = createStudioVuPainter(createLayer);
  const structure = helpers.visualizerSceneStructure(options);
  let accent = options.accent;
  // Hardware-style English like the app's other panel labels (STOPPED, NO MEDIA); the worker has no i18n.
  painter.setLook({ accent: helpers.parseAccent(accent) as [number, number, number], unavailableLabel: "NO L/R LEVEL" });

  const left: VuNeedle = { position: 0, velocity: 0 };
  const right: VuNeedle = { position: 0, velocity: 0 };
  const spectrumState: StudioSpectrumState = {};
  let labelledHz: Float32Array | undefined;
  /** Bands for the panel's width, set on resize (studioSpectrumBands). */
  let bands = 48;
  let shown = new Float32Array(0), peaks = new Float32Array(0), peakTimes = new Float64Array(0);
  let available = true;
  let size = { width: 0, height: 0 };
  let nextDue = 0, lastDraw = 0;
  let fpsFrames = 0, fpsStarted = 0;
  let resting = false, pausedAt = -1;

  const playingOf = () => options.playing ?? options.playbackActive;

  const wake = () => {
    resting = false;
    pausedAt = -1;
  };

  /** The bands' centre frequencies for the axis labels, whenever the spectrum's layout is rebuilt. */
  const syncBandLabels = () => {
    const hz = studioSpectrumHz(spectrumState);
    if (!hz.length || hz === labelledHz) return;
    labelledHz = hz;
    painter.setLook({ bandHz: Array.from(hz) });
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

    if (shown.length !== bands) {
      shown = new Float32Array(bands);
      peaks = new Float32Array(bands);
      peakTimes = new Float64Array(bands);
    }
    const data = audio.getFrequencyData();
    const levels = studioSpectrumLevels(data, bands, meters.sampleRate, spectrumState, dt, options.settings.sensitivity);
    syncBandLabels();
    // Paused (and ECO, which draws as paused) falls more slowly, like the other bar spectra.
    const decay = Math.max(.05, options.settings.decaySpeed) * (options.playbackActive ? 1 : .28);
    const rise = spectrumRise(dt, options.calm);
    const fall = (playing ? decay : Math.max(.5, decay)) * dt;
    const hold = Math.max(0, options.settings.peakHoldMs);
    for (let i = 0; i < bands; i++) {
      const target = playing ? levels[i] : 0;
      shown[i] = target > shown[i] ? shown[i] + (target - shown[i]) * rise : Math.max(target, shown[i] - fall);
      if (target >= peaks[i]) {
        peaks[i] = target;
        peakTimes[i] = now;
      } else if (now - peakTimes[i] > hold) {
        peaks[i] = Math.max(shown[i], peaks[i] - fall * .55);
      }
    }

    context.clearRect(0, 0, size.width, size.height);
    if(shell) context.drawImage(shell as CanvasImageSource,0,0);
    context.save(); context.translate(dx,dy);
    painter.paint(context, { left: left.position, right: right.position, available, bars: shown, peaks });
    context.restore();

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
    lastLayout = layout;
    size = { width: layout.width, height: layout.height };
    if (canvas.width !== layout.width) canvas.width = layout.width;
    if (canvas.height !== layout.height) canvas.height = layout.height;
    const k=Math.min(layout.width/1250,layout.height/764);
    dx=Math.round((layout.width-1140*k)/2);
    dy=Math.round((layout.height-595*k)/2-39*k);
    if (!shell || shell.width !== layout.width || shell.height !== layout.height) {
      shell=createLayer(layout.width,layout.height);
      const c = shell.getContext("2d", { willReadFrequently: true }) as Paint;
      if (c) {
        c.setTransform(k,0,0,k,layout.width/2-600*k,layout.height/2-237*k);
        cabinet(c,"SV-04",485,"#75bfff",-116,undefined,finishes);
        housing(c,finishes);
        canopy(c,-116,485);
      }
    }
    painter.resize(Math.round(1140*k),Math.round(595*k),layout.ratio);
    bands = studioSpectrumBands(layout.cssWidth, layout.cssHeight);
  };

  return {
    resize,
    setLensImage() {},
    setLensFocus() {},
    setLogo(image, textures) {
      if (finishes !== textures) {
        finishes = textures; shell = undefined;
        if (lastLayout) resize(lastLayout);
      }
      painter.setLogo(image);
      wake();
    },
    setPanelArt(art) {
      painter.setArt(art);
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
