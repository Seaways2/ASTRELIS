import { floating } from "./floating";
import { Suspension } from "./suspension";
import { fluid } from "./fluid";
import type { VisualizerLayout, VisualizerPanelArt, VisualizerScene, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { frameIsDue, nextFrameDue, RESTART_AFTER_MS } from "../framePacing";
import { Device, type Render } from "./device";
import { musicBox } from "./musicBox";
import { mechanical } from "./mechanical";
import { PhysicalMotion, quality, sizes } from "./motion";
import { sand, sandHeight } from "./sand";

/**
 * The 2-D instruments (music box, mechanical spectrum) paint their static parts
 * once into cached layers, 180–350 ms in the worker. A resize keeps those layers
 * and draws them scaled; they are painted again only once the size has rested
 * this long (2.20.37: dragging the window between maximized and restored repainted
 * the music box on every step, queued seconds of repaints in the shared worker
 * and took the quality tiers down with them).
 */
export const FLAT_SETTLE_MS = 300;
/** The scale the instruments' layers are painted at: the 1200 × 660 design space on the canvas, capped as the layers cap it. */
export function flatDetail(width: number, height: number) {
  return Math.min(2.5, width / 1200, height / 660);
}
/** Layers painted for `built` still serve `next` within 10% either way. */
export function flatNeedsRepaint(built: number, next: number) {
  return !(built > 0 && next > 0) || Math.max(built, next) / Math.min(built, next) > 1.1;
}

export function createPhysicalScene(canvas: VisualizerSurface, initial: VisualizerSceneOptions, onFps?: (fps: number) => void,
  onNote?: (message: string) => void): VisualizerScene {
  let options = initial, tier = quality(options), motion = new PhysicalMotion(tier);
  let suspension: Suspension | undefined;
  let logo: ImageBitmap | undefined, finishes: ImageBitmap | undefined;
  let art: VisualizerPanelArt | undefined;
  let size: VisualizerLayout | undefined, device: Device | undefined, render: Render | undefined;
  let gl: WebGL2RenderingContext | null = null, error: string | undefined;
  let disposed = false, rest = false, lost = false, checked = false;
  let lostAt = 0, last = 0, due = 0, paused = 0, frames = 0, since = 0, pressure = 0, slow = false;
  const flat = initial.mode === "musicBox" || initial.mode === "mechanicalSpectrum";
  // The detail the current layers were painted for, and when a resize may repaint
  // them (-1: start the clock on the next frame, in the frames' own time).
  let painted = 0, settleAt = 0;
  const events = canvas as EventTarget;
  const note = (message: string) => onNote?.(`${initial.mode}: ${message}`);
  // A running scene keeps its clock and frame pacing (as fieldScene): only a
  // scene that has not drawn for a while restarts them when woken.
  const wake = () => {
    if (rest || performance.now() - last > RESTART_AFTER_MS) last = due = frames = since = 0;
    rest = false; paused = 0;
  };
  const onLost = (e: Event) => { e.preventDefault(); lost = true; lostAt = performance.now(); render = device = undefined; };
  const onRestore = () => { lost = false; build(); wake(); };
  // A 2-D canvas restores its own context unless the event is cancelled (the
  // opposite of WebGL), so these never call preventDefault. Its cached layers are
  // CPU canvases and survive; the instrument is painted again on the new context.
  const onFlatLost = () => { lost = true; lostAt = performance.now(); note("2D context lost"); };
  const onFlatRestored = () => { lost = false; note("2D context restored"); build(); wake(); };
  if (flat) {
    events.addEventListener?.("contextlost", onFlatLost);
    events.addEventListener?.("contextrestored", onFlatRestored);
  }
  const fail = (e: unknown) => { error = String(e); device?.dispose(); render = device = undefined; note("failed: " + error); };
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
      // The next frames draw the old layers at the new size (the transform follows the canvas).
      if (resizing && flat && render) { settleAt = -1; return; }
      settleAt = 0;
      const started = performance.now();
      device?.dispose(); device = undefined;
      const color = /^#[0-9a-f]{6}$/i.test(options.accent) ? options.accent : "#70baff";
      if (options.mode === "musicBox") {
        render = musicBox(canvas, () => options, logo, finishes, art?.panel, color, art?.cap);
      } else if (options.mode === "mechanicalSpectrum") {
        render = mechanical(canvas, motion.pistons.target.length, color, logo, finishes);
      } else {
        if (!gl) {
          gl = canvas.getContext("webgl2", { alpha: true, depth: true, premultipliedAlpha: true, antialias: options.mode === "ferrofluid" }) as WebGL2RenderingContext | null;
          if (!gl) throw Error("WebGL2 unavailable");
          events.addEventListener?.("webglcontextlost", onLost);
          events.addEventListener?.("webglcontextrestored", onRestore);
        }
        device = new Device(gl, quality(options), color, 1200, logo, finishes, options.mode === "cymatics" ? sandHeight : 660);
        if (options.mode === "floatingFerrofluid") {
          suspension ??= new Suspension();
          render = floating(device, () => options, suspension);
        } else {
          render = (options.mode === "ferrofluid" ? fluid : sand)(device, () => options, art);
        }
        checked = false;
      }
      if (flat) {
        painted = flatDetail(w, h);
        const took = performance.now() - started;
        if (took >= 250) note(`painted ${w}x${h} in ${Math.round(took)} ms`);
      }
      // A rebuild stalls the worker once; that is not the load the quality tiers answer.
      frames = since = 0;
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
      const reset = next.sourceKey !== options.sourceKey && next.mode !== "cymatics";
      options = next;
      // A source change must not replace the live grains or reset their resonant field.
      if (reset) {
        const previous = motion;
        motion = new PhysicalMotion(quality(next)); suspension = undefined;
        motion.carryLamp(previous);
      }
      if (rebuild) { slow = false; pressure = 0; recoverySeconds = 12; setTier(quality(next)); }
      else if (color && next.mode === "cymatics" && device) {
        // Cover-derived colours can change on the same frame as the track.
        // Only refresh the cached plate lighting, preserving both GPU buffers.
        const accent = /^#[0-9a-f]{6}$/i.test(next.accent) ? next.accent : "#70baff";
        try { device.setAccent(accent); } catch (e) { fail(e); }
      } else if (color || (reset && options.mode !== "musicBox")) build();
      wake(); return true;
    },
    draw(now, audio) {
      // A 2-D context restores itself within about two seconds; past that, the page shows another mode instead of a blank panel.
      if (lost && !disposed && !error && performance.now() - lostAt > (flat ? 4000 : 2500)) fail(flat ? "Canvas 2D context lost" : "WebGL2 context lost");
      if (disposed || rest || error || !render || lost) return;
      if (settleAt < 0) settleAt = now + FLAT_SETTLE_MS;
      else if (settleAt && now >= settleAt) {
        settleAt = 0;
        if (flatNeedsRepaint(painted, flatDetail(canvas.width, canvas.height))) build();
        if (error || !render) return;
      }
      const playing = options.playing ?? options.playbackActive;
      const interval = 1000 / (slow ? 20 : tier === 0 ? 30 : 60);
      if (!frameIsDue(now, due)) return;
      due = nextFrameDue(now, due, interval);
      const elapsed = last ? Math.max(0, (now - last) * .001) : 1 / 60;
      const dt = options.mode === "musicBox" ? Math.min(.25, elapsed) : Math.min(.05, elapsed);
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
          if (tier > 0) { tier--; note(`quality ${tier + 1} -> ${tier} at ${Math.round(fps)} fps`); build(true); }
          else if (!slow) { slow = true; note(`20 fps at ${Math.round(fps)} fps`); }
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
      events.removeEventListener?.("contextlost", onFlatLost);
      events.removeEventListener?.("contextrestored", onFlatRestored);
      device?.dispose(); render = device = undefined;
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); gl = null; }
  };
}
