import { floating } from "./floating";
import { Suspension } from "./suspension";
import { fluid } from "./fluid";
import type { VisualizerLayout, VisualizerPanelArt, VisualizerScene, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { frameIsDue, nextFrameDue, RESTART_AFTER_MS } from "../framePacing";
import { Device, type Render } from "./device";
import { musicBox } from "./musicBox";
import { mechanical } from "./mechanical";
import { PhysicalMotion, quality, sizes } from "./motion";
import { sand } from "./sand";

export function createPhysicalScene(canvas: VisualizerSurface, initial: VisualizerSceneOptions, onFps?: (fps: number) => void): VisualizerScene {
  let options = initial, tier = quality(options), motion = new PhysicalMotion(tier);
  let suspension: Suspension | undefined;
  let logo: ImageBitmap | undefined, finishes: ImageBitmap | undefined;
  let art: VisualizerPanelArt | undefined;
  let size: VisualizerLayout | undefined, device: Device | undefined, render: Render | undefined;
  let gl: WebGL2RenderingContext | null = null, error: string | undefined;
  let disposed = false, rest = false, lost = false, checked = false;
  let lostAt = 0, last = 0, due = 0, paused = 0, frames = 0, since = 0, pressure = 0, slow = false;
  const events = canvas as EventTarget;
  // A running scene keeps its clock and frame pacing (as fieldScene): only a
  // scene that has not drawn for a while restarts them when woken.
  const wake = () => {
    if (rest || performance.now() - last > RESTART_AFTER_MS) last = due = frames = since = 0;
    rest = false; paused = 0;
  };
  const onLost = (e: Event) => { e.preventDefault(); lost = true; lostAt = performance.now(); render = device = undefined; };
  const onRestore = () => { lost = false; build(); wake(); };
  const fail = (e: unknown) => { error = String(e); device?.dispose(); render = device = undefined; };
  function build(resizing = false) {
    if (!size || disposed || lost || error) return;
    try {
      // Resolve narrow highlights at subpixel precision. Limit the cost on large displays.
      const fluidAA = (options.mode === "ferrofluid" || options.mode === "floatingFerrofluid") && tier > 0;
      const maxScale = fluidAA ? (tier === 2 ? 2 : 1.6) : tier > 0 ? 2 : 1;
      const fineDetail = fluidAA || (options.mode === "musicBox" && tier > 0)
        || (options.mode === "mechanicalSpectrum" && tier === 2);
      const budget = fineDetail ? (tier === 2 ? 5000000 : 3400000) : sizes[tier].pixels;
      const scale = Math.min(maxScale, Math.sqrt(budget / (size.width * size.height)));
      const w = Math.max(1, Math.floor(size.width * scale)), h = Math.max(1, Math.floor(size.height * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (resizing && device) { device.resize(); return; }
      device?.dispose(); device = undefined;
      const color = /^#[0-9a-f]{6}$/i.test(options.accent) ? options.accent : "#70baff";
      if (options.mode === "musicBox") {
        render = musicBox(canvas, () => options, logo, finishes, art?.panel, color);
      } else if (options.mode === "mechanicalSpectrum") {
        render = mechanical(canvas, motion.pistons.target.length, color, logo, finishes);
      } else {
        if (!gl) {
          gl = canvas.getContext("webgl2", { alpha: true, depth: true, premultipliedAlpha: true, antialias: options.mode === "ferrofluid" }) as WebGL2RenderingContext | null;
          if (!gl) throw Error("WebGL2 unavailable");
          events.addEventListener?.("webglcontextlost", onLost);
          events.addEventListener?.("webglcontextrestored", onRestore);
        }
        device = new Device(gl, quality(options), color, 1200, logo, finishes);
        if (options.mode === "floatingFerrofluid") {
          suspension ??= new Suspension();
          render = floating(device, () => options, suspension);
        } else {
          render = (options.mode === "ferrofluid" ? fluid : sand)(device, () => options, art);
        }
        checked = false;
      }
    } catch (e) { fail(e); }
  }
  function resize(next: VisualizerLayout) {
    const changed = !size || size.width !== next.width || size.height !== next.height;
    size = next;
    if (changed) build(true);
    wake();
  }
  // Under load, adapt the render buffer only. Changing bands or recreating
  // the transform feedback buffers here would restart the simulation.
  let recoverySeconds = 12;
  function setTier(next: number) {
    tier = next;
    if (options.mode === "mechanicalSpectrum") motion = new PhysicalMotion(tier);
    build();
  }
  return {
    resize, wake, setLensImage() { }, setLensFocus() { }, pointer() { }, carry: () => undefined,
    setLogo(next, textures) {
      if (disposed || (logo === next && finishes === textures)) return;
      logo = next; finishes = textures;
      try {
        if (device) device.setLogo(logo, finishes);
        else build();
      } catch (e) { fail(e); }
      wake();
    },
    setPanelArt(next) {
      if (disposed || art === next) return;
      art = next;
      build();
      wake();
    },
    resting: () => rest || !!error, failure: () => error,
    update(next) {
      if (next.mode !== initial.mode) return false;
      const rebuild = quality(next) !== quality(options), color = next.accent !== options.accent;
      const reset = next.sourceKey !== options.sourceKey;
      options = next;
      if (reset) {
        const previous = motion;
        motion = new PhysicalMotion(quality(next)); suspension = undefined;
        motion.carryLamp(previous);
      }
      if (rebuild) { slow = false; pressure = 0; recoverySeconds = 12; setTier(quality(next)); }
      else if (color || (reset && options.mode !== "musicBox")) build();
      wake(); return true;
    },
    draw(now, audio) {
      if (lost && !disposed && !error && performance.now() - lostAt > 2500) fail("WebGL2 context lost");
      if (disposed || rest || error || !render || lost) return;
      const playing = options.playing ?? options.playbackActive;
      const interval = 1000 / (slow ? 20 : tier === 0 ? 30 : 60);
      if (!frameIsDue(now, due)) return;
      due = nextFrameDue(now, due, interval);
      const dt = last ? Math.min(.05, Math.max(0, (now - last) * .001)) : 1 / 60;
      last = now;
      try {
        motion.advance(audio.getFrequencyData(), audio.meters(), options, dt, audio.frameId?.());
        render(motion);
        if (gl && !checked) {
          checked = true;
          const code = gl.getError();
          if (code !== gl.NO_ERROR) throw Error("Physical renderer GL " + code);
        }
      } catch (e) { fail(e); return; }
      if (!playing) {
        paused += options.mode === "musicBox" ? dt : motion.dt;
        if (paused > 1.65) rest = true;
        return;
      }
      if (!since) since = now;
      frames++;
      if (now - since >= 1000) {
        const fps = frames * 1000 / (now - since);
        onFps?.(Math.round(fps));
        frames = 0; since = now;
        const ratio = fps * interval / 1000;
        if (options.playbackActive && ratio < .78) pressure = Math.min(0, pressure) - 1;
        else if (ratio > .95) pressure = Math.max(0, pressure) + 1;
        else pressure = 0;
        if (pressure <= -3) {
          if (tier > 0) { tier--; build(true); } else slow = true;
          recoverySeconds = Math.min(96, recoverySeconds * 2);
          pressure = 0;
        } else if (pressure >= recoverySeconds) {
          if (slow) slow = false; else if (tier < quality(options)) { tier++; build(true); }
          pressure = 0;
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.removeEventListener?.("webglcontextlost", onLost);
      events.removeEventListener?.("webglcontextrestored", onRestore);
      device?.dispose(); render = device = undefined;
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); gl = null; }
  };
}
