import { Gradient, gradientUniforms } from "../auroraPalette";
import { oklchOfRgb, rgbOfOklch } from "../../utils/color";
import { frameIsDue, nextFrameDue } from "../framePacing";
import type { Rgb } from "../galaxyPalette";
import { FULLSCREEN_VERTEX, createProgram, type GL, type Program } from "../gl/program";
import { MusicDynamics } from "../musicDynamics";
import type { VisualizerScene, VisualizerSceneOptions, VisualizerSurface, VisualizerLayout } from "../visualizerScene";
import { AURORA_FRAGMENT } from "./auroraShader";

type Helpers = {
  parseAccent(value: string): Rgb;
  visualizerTargetFps(options: VisualizerSceneOptions): number;
  visualizerSceneStructure(options: VisualizerSceneOptions): string;
};

// Keep the theme hue dominant. The span slider still opens the gradient.
export function auroraPalette(accent: Rgb, range = 1) {
  const [, chroma, hue] = oklchOfRgb([...accent]);
  const saturation = Math.min(1, chroma / .11);
  // Keep the default flow close to the theme. The upper end of the span
  // slider still reaches the wider violet/rose gradient.
  const span = (34 * range + 85 * Math.max(0, range - 1)) * Math.sin((hue - 132) * Math.PI / 180);
  const stop = (l: number, c: number, offset: number) =>
    rgbOfOklch(l, c * saturation, hue + offset * span).map(v => (v / 255) ** 2.2);
  return new Float32Array([...stop(.78,.18,0), ...stop(.56,.25,.49), ...stop(.69,.24,1.13)]);
}

export function auroraSize(w: number, h: number, scale = 1) {
  const layers = scale < .8 ? 4 : scale >= 1.2 ? 6 : 5;
  // The host has already applied DPR. Keep its pixels until the quality
  // budget is reached, then scale both axes equally.
  const pixels = layers === 6 ? 2560 * 1440 : layers === 5 ? 1920 * 1080 : 1280 * 720;
  const fraction = Math.min(1, Math.sqrt(pixels / Math.max(1, w*h)));
  return { width: Math.max(1, Math.round(w * fraction)), height: Math.max(1, Math.round(h * fraction)), layers };
}

const smooth = (a: number, b: number, dt: number, time: number) =>
  a + ((Number.isFinite(b) ? b : 0) - a) * (1 - Math.exp(-dt / time));

export class AuroraMotion {
  phase = 0;
  drift = 0;
  bass = 0;
  mid = 0;
  high = 0;
  beat = 0;
  energy = 0;
  motion = 1;
  step(dt: number, playing: boolean, speed: number, music: Pick<MusicDynamics, "low" | "mid" | "high" | "beat"> & { energy?: number }, left = 0, right = 0) {
    const balance = left >= 0 && right >= 0 && left + right > .0001 ? (right - left) / (right + left) : 0;
    this.drift = smooth(this.drift, playing ? balance : 0, dt, .85);
    this.motion = smooth(this.motion, playing ? 1 : 0, dt, .38);
    this.bass = smooth(this.bass, playing ? music.low : 0, dt, .17);
    this.mid = smooth(this.mid, playing ? music.mid : 0, dt, .23);
    this.high = smooth(this.high, playing ? music.high : 0, dt, .09);
    this.beat = smooth(this.beat, playing ? music.beat : 0, dt, .09);
    this.energy = smooth(this.energy, playing ? music.energy ?? 0 : 0, dt, .3);
    // A quiet verse drifts; a loud chorus flows about 1.7 times as fast.
    this.phase += dt * speed * this.motion * (.34 + .26*this.bass + .12*this.mid + .09*this.drift) * (.62 + .72*this.energy);
  }
}

export function createLiquidAuroraScene(canvas: VisualizerSurface, initial: VisualizerSceneOptions,
  helpers: Helpers, onFps?: (fps: number) => void): VisualizerScene {
  let options = initial;
  const structure = helpers.visualizerSceneStructure(initial);
  const musicOptions = { sensitivity: initial.settings.sensitivity, decaySpeed: initial.settings.decaySpeed };
  const music = new MusicDynamics(musicOptions);
  const drive = new AuroraMotion();
  const palette = (o: VisualizerSceneOptions) => auroraPalette(helpers.parseAccent(o.accent), o.settings.auroraSpan);
  const gradient = new Gradient(initial.aurora);
  let target = palette(initial);
  const colours = target.slice();
  const left = colours.subarray(0,3), centre = colours.subarray(3,6), right = colours.subarray(6);
  let gl: GL | null = null;
  let program: Program | undefined;
  let error: string | undefined;
  let layout: VisualizerLayout | undefined;
  let lost = false, disposed = false, resting = false;
  let last = 0, due = 0, elapsedPause = 0, layers = 5, fpsStart = 0, frames = 0;
  function wake() {
    if (resting) last = due = fpsStart = frames = 0;
    resting = false;
    elapsedPause = 0;
  }
  function resize(size: VisualizerLayout) {
    layout = size;
    const res = auroraSize(size.width, size.height, options.budget?.particleScale);
    if (canvas.width !== res.width) canvas.width = res.width;
    if (canvas.height !== res.height) canvas.height = res.height;
    layers = res.layers;
    wake();
  }
  function build() {
    if (!gl || disposed) return;
    try {
      program = createProgram(gl, FULLSCREEN_VERTEX, AURORA_FRAGMENT,
        [...gradientUniforms,"uFlow","uAudio","uA","uB","uC","uLayers","uSpan","uGlow","uPaper","uEnergy"]);
      error = undefined;
    } catch (e) { error = (e as Error).message || "Aurora setup failed"; }
  }
  function onLost(event: Event) {
    event.preventDefault();
    lost = true;
    program = undefined;
  }
  function onRestore() {
    lost = false;
    last = due = fpsStart = frames = 0;
    build();
    wake();
  }
  const events = canvas as unknown as EventTarget;
  try {
    gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: false }) as GL | null;
    if (!gl) error = "webgl2 unavailable";
    else {
      events.addEventListener?.("webglcontextlost", onLost);
      events.addEventListener?.("webglcontextrestored", onRestore);
      build();
    }
  } catch (e) { error = (e as Error).message || "webgl2 unavailable"; }

  return {
    resize, wake, setLensImage() {}, setLensFocus() {}, pointer() {}, carry: () => undefined,
    resting: () => resting || Boolean(error), failure: () => error,
    update(next) {
      if (helpers.visualizerSceneStructure(next) !== structure) return false;
      if (options.accent !== next.accent || options.settings.auroraSpan !== next.settings.auroraSpan) target = palette(next);
      const changed = options.budget?.particleScale !== next.budget?.particleScale;
      if (next.sourceKey !== options.sourceKey) Object.assign(drive, new AuroraMotion());
      gradient.update(next.aurora);
      options = next;
      musicOptions.sensitivity = next.settings.sensitivity;
      musicOptions.decaySpeed = next.settings.decaySpeed;
      if (changed && layout) resize(layout);
      wake();
      return true;
    },
    draw(now, audio) {
      if (disposed || lost || resting || error || !program || !gl || !layout) return;
      const interval = 1000 / Math.min(layers === 4 ? 30 : 60, helpers.visualizerTargetFps(options));
      if (!due || now - due > interval) due = now;
      if (!frameIsDue(now, due)) return;
      due = nextFrameDue(now, due, interval);
      const dt = last ? Math.min(.1, Math.max(0, (now-last)/1000)) : 1/60;
      last = now;
      const playing = options.playing ?? options.playbackActive;
      const meters = audio.meters();
      const settings = options.settings;
      music.calm = Boolean(options.calm);
      const data = music.sample(audio.getFrequencyData(), dt, audio.frameId?.(), options.sourceKey, playing);
      music.update(data, meters.sampleRate, now/1000, dt, false);
      drive.step(dt, playing, (settings.auroraSpeed ?? 1) * (options.calm ? .5 : 1), music, meters.leftRms, meters.rightRms);
      for (let i=0; i<9; i++) colours[i] = smooth(colours[i], target[i], dt, .34);
      const u = program.uniforms;
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.useProgram(program.program);
      gradient.advance(dt);
      gradient.bind(gl,program);
      gl.uniform4f(u.uFlow, drive.phase, drive.drift, settings.auroraCurl ?? 1, canvas.width / canvas.height);
      gl.uniform4f(u.uAudio, drive.bass, Math.max(0, drive.mid + .2 * music.phrase), drive.high * (settings.glintAmount ?? 1), drive.beat * (settings.flashStrength ?? 1));
      gl.uniform3fv(u.uA,left);
      gl.uniform3fv(u.uB,centre);
      gl.uniform3fv(u.uC,right);
      gl.uniform1f(u.uSpan,settings.auroraSpan ?? 1);
      gl.uniform1f(u.uGlow, options.glowStrength);
      gl.uniform1f(u.uEnergy, drive.energy);
      gl.uniform1i(u.uLayers,layers);
      gl.uniform1i(u.uPaper, options.ink ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if (!fpsStart) fpsStart = now;
      frames++;
      if (now-fpsStart >= 750) {
        onFps?.(Math.round(frames*1000/(now-fpsStart)));
        fpsStart=now;
        frames=0;
      }
      elapsedPause = playing ? 0 : elapsedPause + dt;
      if (elapsedPause >= 3.5) resting = true;
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.removeEventListener?.("webglcontextlost", onLost);
      events.removeEventListener?.("webglcontextrestored", onRestore);
      if (gl && program && !lost) gl.deleteProgram(program.program);
      program = undefined;
    }
  };
}
