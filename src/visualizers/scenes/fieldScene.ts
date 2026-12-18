import { createParticleLight, POINT_FRAGMENT } from "../gl/particleLight";
import { Gradient } from "../auroraPalette";
import { createProgram, FULLSCREEN_VERTEX, type Program } from "../gl/program";
import { frameIsDue, nextFrameDue, RESTART_AFTER_MS } from "../framePacing";
import { MusicDynamics, sectionPace } from "../musicDynamics";
import type { VisualizerScene, VisualizerSurface, VisualizerSceneOptions, VisualizerLayout } from "../visualizerScene";
import { blossom, veilVertex, veilFragment, tunnel, sprite, ridgeVertex, ridgeFragment, uniformNames } from "./lightFields";
import { pulsar, clouds, cloudStarVertex, cloudStarFragment, magnetVertex, magnetFragment } from "./deepSpace";

// Clocked peak buckets, independent of repaint rate. Even a missing interval
// advances the ring. A held analyser packet cannot create another ridge.
export class RidgeHistory {
  readonly pixels = new Uint8Array(128 * 72);
  head = 0;
  private elapsed = 0;
  private time = 0;
  get progress() { return Math.max(0, this.time * 7.2 - this.elapsed); }
  reset() {
    this.head = this.time = this.elapsed = 0;
    this.pixels.fill(0);
  }
  sample(seconds: number, data: Uint8Array, rate: number, sensitivity: number, fresh: boolean) {
    this.time += seconds;
    const bucket = Math.floor(this.time * 7.2 + 1e-6);
    const changed = bucket !== this.elapsed;
    while (this.elapsed < bucket) {
      this.head = (this.head + 1) % 72;
      this.pixels.fill(0, this.head * 128, (this.head + 1) * 128);
      this.elapsed++;
    }
    if (!fresh || !data.length) return changed;
    const end = Math.min(data.length - 1, 40000 * data.length / rate);
    const step = Math.log1p(end / 6) / 127;
    for (let i = 0; i < 128; i++) {
      const x = Math.min(end, 6 * Math.expm1(i * step)), j = Math.floor(x);
      const raw = data[j] + ((data[j + 1] ?? data[j]) - data[j]) * (x - j);
      const index = 128 * this.head + i;
      this.pixels[index] = Math.max(this.pixels[index], Math.min(255, (raw - 24) * sensitivity * (1.07 + i * .003)));
    }
    return true;
  }
}

// A held FFT packet changes the target once. Solve a critically damped
// second-order response analytically so geometry has continuous velocity,
// even when audio arrives at 20 Hz and the display runs at 60 Hz.
class Envelope {
  value = 0;
  private velocity = 0;
  follow(target: number, dt: number, tau: number) {
    const offset = this.value - target;
    const slope = this.velocity + offset / tau;
    const decay = Math.exp(-dt / tau);
    this.value = target + (offset + slope * dt) * decay;
    this.velocity = (this.velocity - slope * dt / tau) * decay;
  }
}

export class FieldResponse {
  readonly low = new Envelope();
  readonly mid = new Envelope();
  readonly high = new Envelope();
  readonly phrase = new Envelope();
  readonly accent = new Envelope();
  step(input: Pick<MusicDynamics, "low" | "mid" | "high" | "phrase" | "accent">, dt: number, cloud: boolean) {
    this.low.follow(input.low, dt, cloud ? .155 : .066);
    this.mid.follow(input.mid, dt, cloud ? .105 : .052);
    this.high.follow(input.high, dt, .025);
    this.phrase.follow(input.phrase, dt, cloud ? .19 : .078);
    this.accent.follow(input.accent, dt, .024);
  }
}

// Keep fine lines and small particles above the display's sampling limit.
// Dense clouds spend more per pixel than the point scenes.
export function fieldResolution(mode: VisualizerSceneOptions["mode"], pixels: number, tier: number) {
  const cheap = tier === 0;
  const high = tier === 2;
  const cloud = mode === "nebulaStorm";
  const star = mode === "pulsar";
  const budget = cheap ? 960000 : cloud || star ? (high ? 3200000 : 2100000)
    : high ? 5120000 : 2880000;
  const oversample = cheap || cloud ? 1 : star ? (high ? 1.2 : 1) : high ? 1.6 : 1.25;
  return Math.min(oversample, Math.sqrt(budget / Math.max(1, pixels)));
}

const flowerOrder = [10,0,1,2,3,4,8,5,6,7,9];

export function createFieldScene(canvas: VisualizerSurface, initial: VisualizerSceneOptions, fps?: (n: number) => void): VisualizerScene {
  const mode = initial.mode, mountains = mode === "auroraMountains", flower = mode === "luminousBloom";
  const nebula = mode === "nebulaStorm", star = mode === "pulsar";
  const palette = new Gradient(initial.aurora, initial.accent);
  const history = mountains ? new RidgeHistory() : undefined;
  const params = { sensitivity: 1, decaySpeed: 1 };
  let music = new MusicDynamics(params);
  let response = new FieldResponse();
  let options = initial, layout: VisualizerLayout | undefined;
  let elapsed = 0, travel = 0, phase = 1.95, age = 20, hit = 0, since = 0, frames = 0;
  let previous = 0, due = 0, paused = 0, resting = false, lost = false, disposed = false;
  let error: string | undefined, program: Program | undefined, overlay: Program | undefined, texture: WebGLTexture | null = null;
  let light: ReturnType<typeof createParticleLight> | undefined, veil: Program | undefined;
  let lostAt = 0, dirty = true, checked = false;
  const eco = () => options.settings.lowPerformance || (options.budget?.particleScale ?? 1) < 1;
  const tier = () => eco() ? 0 : (options.budget?.particleScale ?? 1) > 1 ? 2 : 1;
  const g = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, premultipliedAlpha: true }) as WebGL2RenderingContext | null;
  function build() {
    if (!g) { error = "WebGL2 unavailable"; return; }
    try {
      program = createProgram(g, mountains ? ridgeVertex : star || nebula ? FULLSCREEN_VERTEX : flower ? blossom : tunnel,
        mountains ? ridgeFragment : star ? pulsar : nebula ? clouds : flower ? POINT_FRAGMENT : sprite, flower ? [...uniformNames, "blade"] : uniformNames);
      if (flower) {
        veil = createProgram(g, veilVertex, veilFragment, [...uniformNames,"blade"]);
        light = createParticleLight(g);
      }
      if (nebula) overlay = createProgram(g, cloudStarVertex, cloudStarFragment, uniformNames);
      if (star) {
        overlay = createProgram(g, magnetVertex, magnetFragment, uniformNames);
        // Seed one small seamless 3D noise volume. Trilinear filtering and
        // mipmaps keep the rotating crust stable at the limb and on resize.
        texture = g.createTexture();
        if (!texture) throw Error("Plasma texture allocation failed");
        const cells = new Uint8Array(64 ** 3);
        let seed = 21977;
        for (let i=0; i<cells.length; i++) {
          seed = (Math.imul(seed,1664525)+1013904223)>>>0;
          cells[i] = seed >>> 24;
        }
        g.bindTexture(g.TEXTURE_3D, texture);
        g.texParameteri(g.TEXTURE_3D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
        g.texImage3D(g.TEXTURE_3D, 0, g.R8, 64, 64, 64, 0, g.RED, g.UNSIGNED_BYTE, cells);
        g.generateMipmap(g.TEXTURE_3D);
      }
      if (history) {
        texture = g.createTexture();
        if (!texture) throw Error("History allocation failed");
        g.bindTexture(g.TEXTURE_2D, texture);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, 128, 72, 0, g.RED, g.UNSIGNED_BYTE, null);
        dirty = true;
      }
      checked = false;
    } catch (e) { error = String(e); }
  }
  // Messages also reach a running scene: every pointer move over the canvas,
  // option and layout changes. Restarting the clock on each one gave that
  // frame no time, so the scene froze while the mouse moved over it.
  function wake() {
    if (resting || performance.now() - previous > RESTART_AFTER_MS) previous = due = frames = since = 0;
    resting = false; paused = 0;
  }
  function resize(next: VisualizerLayout) {
    layout = next;
    const scale = fieldResolution(mode, next.width * next.height, tier());
    const w = Math.max(1, Math.round(next.width * scale)), h = Math.max(1, Math.round(next.height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    wake();
  }
  const events = canvas as EventTarget;
  function onLost(e: Event) { e.preventDefault(); lost = true; lostAt = performance.now(); program = overlay = veil = undefined; light = undefined; texture = null; }
  function onRestore() { if (!disposed) { lost = false; build(); wake(); } }
  events.addEventListener?.("webglcontextlost", onLost);
  events.addEventListener?.("webglcontextrestored", onRestore);
  build();
  return {
    resize, wake, carry: () => undefined, pointer() { }, setLensImage() { }, setLensFocus() { },
    failure: () => error, resting: () => resting || !!error,
    update(next) {
      if (next.mode !== mode) return false;
      if (options.sourceKey !== next.sourceKey) {
        music = new MusicDynamics(params);
        response = new FieldResponse();
        history?.reset(); dirty = true; age = 20; hit = 0;
      }
      const previousTier = tier();
      options = next;
      if (layout && previousTier !== tier()) resize(layout);
      palette.update(next.aurora, next.accent);
      wake(); return true;
    },
    draw(now, source) {
      if (lost && performance.now() - lostAt > 2500) error = "WebGL2 context lost";
      if (!g || !program || disposed || resting || error || lost || !frameIsDue(now, due)) return;
      const reduced = eco(), s = options.settings, calm = options.calm ? .32 : 1;
      due = nextFrameDue(now, due, 1000 / (reduced ? 30 : 60));
      // Advance wall-clock history even if rendering slows. Do not integrate a
      // long frame into particle motion or replay hidden frames after wake().
      const delta = previous ? Math.min(10, Math.max(0, (now - previous) * .001)) : 0;
      const dt = Math.min(.05, delta);
      previous = now;
      const playing = options.playing ?? options.playbackActive;
      params.sensitivity = s.sensitivity;
      music.calm = !!options.calm;
      const data = music.sample(source.getFrequencyData(), delta, source.frameId?.(), options.sourceKey, playing);
      const rate = source.meters().sampleRate || 48000;
      music.update(data, rate, now / 1000, dt, false);
      response.step(music, dt, nebula);
      palette.advance(dt);
      if (playing) {
        // The slow scenes take their pace from the section's loudness: a quiet
        // verse drifts, the chorus flows about 1.7 times as fast.
        elapsed += dt * (nebula || star || flower ? sectionPace(music.energy, calm) : 1);
        age += dt;
        if (music.beatHit && age > (flower ? 1.25 : 1.75)) {
          age = 0; hit = music.beatStrength * calm;
        }
        // The pulsar's beams now turn full circles, which reads faster than the
        // old swing, so one turn takes about 14 s at the default rate.
        phase += dt * .62831853 * (star ? .7 * (s.spinRate ?? 1) : 1) * (star ? sectionPace(music.energy, calm) : (.94 + .12 * music.level) * calm);
        travel += dt * (s.tunnelSpeed ?? 1) * (.74 + .25 * music.level + .17 * response.phrase.value) * (.55 + .45 * calm);
        if (history) dirty = history.sample(delta, data, rate, s.sensitivity, music.fresh) || dirty;
      } else {
        paused += dt;
        if (paused > .55) resting = true;
      }
      try { light?.begin(canvas.width,canvas.height,reduced ? 4 : 2); }
      catch (e) { error = String(e); return; }
      g.viewport(0, 0, canvas.width, canvas.height);
      g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
      const bind = (pass: Program) => {
        const u = pass.uniforms;
        g.useProgram(pass.program);
        g.uniform2f(u.size, canvas.width, canvas.height);
        g.uniform4f(u.clock, elapsed, travel, phase, age);
        g.uniform4f(u.drive, hit, response.accent.value, calm, reduced ? 0 : 1);
        g.uniform4f(u.audio, response.low.value, response.mid.value, response.high.value, response.phrase.value);
        g.uniform1f(u.gain, Math.min(2, options.glowStrength ?? 1));
        g.uniform1f(u.energy, playing ? music.energy : 0);
        palette.bind(g, pass);
      };
      bind(program);
      const u = program.uniforms;
      if (history) {
        g.bindTexture(g.TEXTURE_2D, texture);
        if (dirty) g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, 128, 72, g.RED, g.UNSIGNED_BYTE, history.pixels);
        dirty = false;
        const seconds = Math.round(s.historySeconds ?? 10), rows = Math.round(seconds * 7.2);
        g.uniform4f(u.tune, history.progress, s.ridgeHeight ?? 1, history.head, rows);
        g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
        g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 1026, rows);
      } else if (nebula && overlay) {
        const speed = s.cloudMotion ?? 1, dust = s.cloudDust ?? 1;
        bind(overlay);
        const n = reduced ? 2900 : 7400;
        g.uniform4f(overlay.uniforms.tune,speed,dust,0,0);
        g.enable(g.BLEND); g.blendFunc(g.ONE,g.ONE);
        g.drawArrays(g.POINTS,0,n);
        g.useProgram(program.program);
        g.uniform4f(u.tune,speed,dust,0,0);
        g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA);
        g.drawArrays(g.TRIANGLES,0,3);
        g.useProgram(overlay.program);
        g.uniform4f(overlay.uniforms.tune,speed,dust,1,0);
        g.blendFunc(g.ONE,g.ONE);
        g.drawArrays(g.POINTS,7400,reduced ? 210 : 550);
      } else if (star) {
        g.disable(g.BLEND);
        g.uniform4f(u.tune, 1, s.beamGain ?? 1, 0, 0);
        g.drawArrays(g.TRIANGLES, 0, 3);
        if (overlay) {
          bind(overlay);
          g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE);
          g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 386, 14);
        }
      } else if (light && veil) {
        const grains = reduced ? 5400 : tier() === 2 ? 13600 : 10500;
        const opening = s.petalOpening ?? 1, pollen = s.pollenGain ?? 1;
        bind(veil);
        g.uniform4f(veil.uniforms.tune,opening,pollen,0,grains);
        g.enable(g.BLEND);
        // Back five, stamens, three near petals, then free pollen.
        for (const blade of flowerOrder) {
          if (blade < 8) {
            g.useProgram(veil.program);
            g.uniform1i(veil.uniforms.blade,blade);
            g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA);
            g.drawArraysInstanced(g.TRIANGLE_STRIP,0,130,20);
          }
          const n = blade === 8 ? 3600 : blade === 9 ? (reduced ? 900 : 1900) : grains;
          g.useProgram(program.program);
          g.uniform1i(u.blade,blade);
          g.uniform4f(u.tune,opening,pollen,0,n);
          g.blendFunc(g.ONE,g.ONE);
          g.drawArrays(g.POINTS,0,n);
        }
        // A softer halo keeps the flower nearer the other light scenes' brightness.
        light.finish(.36*Math.min(2,options.glowStrength ?? 1));
      } else {
        const count = reduced ? 54500 : 109000;
        g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE);
        g.uniform4f(u.tune, s.tunnelSpeed ?? 1, s.tunnelTwist ?? 1, 0, count);
        g.drawArrays(g.POINTS, 0, count);
      }
      if (!checked) {
        checked = true;
        const code = g.getError();
        if (code !== g.NO_ERROR && !g.isContextLost()) error = "Field renderer GL " + code;
      }
      if (!since) since = now;
      frames++;
      if (now - since >= 1000) { fps?.(Math.round(frames * 1000 / (now - since))); frames = 0; since = now; }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      events.removeEventListener?.("webglcontextlost", onLost);
      events.removeEventListener?.("webglcontextrestored", onRestore);
      if (program) g?.deleteProgram(program.program);
      if (overlay) g?.deleteProgram(overlay.program);
      if (veil) g?.deleteProgram(veil.program);
      light?.dispose();
      if (texture) g?.deleteTexture(texture);
    },
    releaseContext() { g?.getExtension("WEBGL_lose_context")?.loseContext(); }
  };
}
