import { frameIsDue, nextFrameDue } from "../framePacing";
import type { VisualizerAudioSource, VisualizerLayout, VisualizerScene, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { stepVuNeedle, vuReferenceOf, vuTargetOfRms, type VuNeedle } from "../vuBallistics";
import { createVtPainter } from "./vt06Painter";
import { TubeDrive } from "./tubeDrive";

/**
 * What the Studio VU scene borrows from visualizerScene.ts. Passed in rather
 * than imported, so the two modules do not import each other (visualizerScene
 * picks this scene before it takes a 2D context).
 */
export interface StudioVuSceneHelpers {
  visualizerTargetFps(options: Pick<VisualizerSceneOptions, "playbackActive" | "settings">): number;
  visualizerSceneStructure(options: VisualizerSceneOptions): string;
}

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
  const painter = createVtPainter(createLayer);
  painter.setAccent(options.accent);
  const drive = new TubeDrive();
  const structure = helpers.visualizerSceneStructure(options);
  const left: VuNeedle = { position: 0, velocity: 0 };
  const right: VuNeedle = { position: 0, velocity: 0 };
  let size = { width: 0, height: 0 };
  let nextDue = 0, lastDraw = 0;
  let fpsFrames = 0, fpsStarted = 0;
  let resting = false, pausedAt = -1;

  const playingOf = () => options.playing ?? options.playbackActive;

  const wake = () => {
    resting = false;
    pausedAt = -1;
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

    const meters = audio.meters(true);
    const stopped = options.stopped || !!meters.stopped;
    const playing = playingOf() && !stopped;
    const reference = vuReferenceOf(options.settings.vuReference);
    const available = meters.leftRms !== undefined && meters.rightRms !== undefined;
    // Paused, the needles fall back to rest instead of holding the last reading.
    stepVuNeedle(left, playing && available ? vuTargetOfRms(meters.leftRms!, reference) : 0, dt);
    stepVuNeedle(right, playing && available ? vuTargetOfRms(meters.rightRms!, reference) : 0, dt);

    const levels = drive.advance(meters.tubeBands, playing, stopped, dt, options.settings.sensitivity, options.settings.smoothing);
    context.clearRect(0, 0, size.width, size.height);
    painter.paint(context, left.position, right.position, available, levels);

    if (playing) pausedAt = -1;
    else {
      if (pausedAt < 0) pausedAt = now;
      const idle = stopped ? 0 : .025;
      const still = left.position + right.position + Math.abs(left.velocity) + Math.abs(right.velocity) < .0001;
      resting = (still && levels.every(v=>Math.abs(v-idle)<.0001)) || now-pausedAt>8000;
    }
  };

  const resize = (layout: VisualizerLayout) => {
    wake();
    size = { width: layout.width, height: layout.height };
    if (canvas.width !== layout.width) canvas.width = layout.width;
    if (canvas.height !== layout.height) canvas.height = layout.height;
    painter.resize(layout.width,layout.height);
  };

  return {
    resize,
    setLensImage() {},
    setLensFocus() {},
    setLogo(image) {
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
      if (next.sourceKey !== options.sourceKey) drive.resetSource();
      options = next;
      painter.setAccent(options.accent);
      wake();
      return true;
    },
    carry: () => undefined,
    resting: () => resting,
    wake
  };
}
