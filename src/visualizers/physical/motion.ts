import type { MeterSnapshot } from "../../types/audio";
import { MusicDynamics } from "../musicDynamics";
import type { VisualizerSceneOptions } from "../visualizerScene";

export const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (a: number, b: number, dt: number, t: number) => a + (b - a) * (1 - Math.exp(-dt / t));
export const sizes = [
  { rods: 32, grains: 12000, grid: 224, pixels: 900000 },
  { rods: 48, grains: 48000, grid: 352, pixels: 2100000 },
  { rods: 64, grains: 100000, grid: 480, pixels: 3700000 }
];
export function quality(o: VisualizerSceneOptions) {
  const scale = o.budget?.particleScale ?? 1;
  return o.settings.lowPerformance || scale < 1 ? 0 : scale > 1 ? 2 : 1;
}

// One physical band per resolvable interval. At the low end interpolate
// between neighbours instead of presenting repeated bins as distinct notes.
export class Pistons {
  readonly position: Float32Array;
  readonly velocity: Float32Array;
  readonly target: Float32Array;
  private readonly power = new Float32Array(256);
  constructor(readonly count: number) {
    this.position = new Float32Array(count);
    this.velocity = new Float32Array(count);
    this.target = new Float32Array(count);
    for (let i = 0; i < 256; i++) this.power[i] = 10 ** ((i - 255) * 8 / 255);
  }
  measure(data: Uint8Array, rate: number, gain: number) {
    const hz = (rate || 48000) / (2 * data.length);
    const end = Math.min(data.length, 20000 / hz);
    const width = Math.log1p(end / 3) / this.count;
    let a = 0;
    for (let i = 0; i < this.count; i++) {
      const b = 3 * Math.expm1((i + 1) * width);
      let sum = 0;
      for (let k = Math.floor(a); k < Math.ceil(b) && k < data.length; k++) {
        sum += this.power[data[k]] * (Math.min(k + 1, b) - Math.max(k, a));
      }
      // Convert weighted power back to display loudness, rejecting the floor.
      this.target[i] = clamp((1 + Math.log10(Math.max(1e-8, sum / (b - a))) / 8 - .11) * gain * 1.28);
      a = b;
    }
    let previous = this.target[0];
    for (let i = 0; i < this.count; i++) {
      const here = this.target[i];
      this.target[i] = .54 * here + .23 * (previous + (this.target[i + 1] ?? here));
      previous = here;
    }
  }
  step(dt: number, damping: number, stroke: number, hit: number) {
    const steps = Math.ceil(dt * 120);
    const h = dt / steps;
    for (let i = 0; i < this.count; i++) {
      let x = this.position[i], v = this.velocity[i];
      const y = clamp(this.target[i] * stroke);
      if (y > x) v += hit * (y - x) * 5;
      for (let j = 0; j < steps; j++) {
        const w = y > x ? 42 : 18;
        v += (w * w * (y - x) - 2 * damping * w * v) * h;
        x = clamp(x + v * h);
        if ((x === 0 && v < 0) || (x === 1 && v > 0)) v = 0;
      }
      this.position[i] = x;
      this.velocity[i] = v;
    }
  }
}

export const shapes = [[2, 3, 1], [3, 5, -1], [3, 7, 1], [3, 5, 1], [4, 7, 1], [4, 7, -1], [6, 9, -1], [7, 10, 1]];
export class PhysicalMotion {
  readonly pistons: Pistons;
  private readonly params = { sensitivity: 1, decaySpeed: 1 };
  private readonly music = new MusicDynamics(this.params);
  private open = false;
  private candidate = -1;
  private duration = 0;
  private held = 0;
  private cooldown = 0;
  private lastBass = 0;
  private audioTime = 0;
  private silent = new Uint8Array(256);
  time = 0;
  dt = 0;
  bass = 0; mid = 0; high = 0; energy = 0; balance = 0;
  impulse = 0; kick = 0; burst = 0; age = 1; launch = 0;
  fluidHeight = 0; fluidPulse = 0; fluidOuter = 0;
  private pressure = 0;
  private pulseDrive = 0;
  from = 2; to = 2; mix = 1; vibration = 0;
  constructor(tier: number) { this.pistons = new Pistons(sizes[tier].rods); }
  advance(input: Uint8Array, m: MeterSnapshot, options: VisualizerSceneOptions, elapsed: number) {
    const s = options.settings;
    const dt = Math.max(0, Math.min(.05, elapsed));
    this.dt = dt * Math.min(2, Math.max(.25, s.animationSpeed ?? 1)) * (options.calm ? .55 : 1);
    this.time += this.dt;
    const rate = m.sampleRate || 48000;
    let peak = 0, dominant = 0, sum = 0, moment = 0, bass = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      if (x > peak) { peak = x; dominant = i; }
      if (i * rate < 300 * input.length) bass = Math.max(bass, x);
      const weight = Math.max(0, x - 38) ** 3;
      sum += weight; moment += i * weight;
    }
    this.open = Boolean(options.playing ?? options.playbackActive) && peak > (this.open ? 22 : 34);
    if (input.length !== this.silent.length) this.silent = new Uint8Array(input.length);
    const data = this.open ? input : this.silent;
    const music = this.music;
    this.params.sensitivity = s.sensitivity;
    this.params.decaySpeed = s.decaySpeed;
    music.calm = !!options.calm;
    this.audioTime += dt;
    music.update(data, rate, this.audioTime, dt);
    const level = this.open ? clamp((peak - 22) / 225 * s.sensitivity) : 0;
    const low = this.open ? clamp((bass - 26) / 212 * s.sensitivity) : 0;
    const strength = options.calm ? .32 : 1;
    this.cooldown -= dt;
    this.impulse = this.open && this.cooldown <= 0 && bass > 84 &&
      (music.beatHit || low - this.lastBass > .28) ? Math.max(low, music.beatStrength) * strength : 0;
    this.lastBass = low;
    if (this.impulse > 0) this.cooldown = .18;
    this.kick = Math.max(this.impulse, this.kick * Math.exp(-this.dt / .155), this.open ? music.beat * .5 * strength : 0);
    this.age += this.dt;
    const fluid = options.mode === "ferrofluid";
    // Reserve droplets for a strong accent once a pool has formed.
    const splash = fluid
      ? this.impulse >= .88 && this.fluidHeight > .36 && this.age > 2.4
      : this.impulse > .42 && this.age > .55;
    this.burst = splash ? this.impulse : 0;
    if (this.burst) { this.age = 0; this.launch = this.burst; }
    this.energy = smooth(this.energy, level * (.74 + .26 * music.level), this.dt, .09);
    if (options.mode === "mechanicalSpectrum") {
      if (this.open) this.pistons.measure(data, rate, s.sensitivity * 1.14);
      else this.pistons.target.fill(0);
      this.pistons.step(this.dt, s.mechanicalDamping ?? .82, (s.mechanicalStroke ?? 1) * (options.calm ? .75 : 1), this.impulse);
      return;
    }
    const viscosity = fluid ? s.fluidViscosity ?? 1 : 1;
    this.bass = smooth(this.bass, low * (.55 + .45 * music.low), this.dt, (low > this.bass ? .058 : .145) * viscosity);
    this.mid = smooth(this.mid, this.open ? music.mid : 0, this.dt, .11);
    this.high = smooth(this.high, this.open ? music.high : 0, this.dt, .075);
    const l = m.leftRms ?? m.left, r = m.rightRms ?? m.right;
    this.balance = smooth(this.balance, this.open && l + r > .0001 ? (r - l) / (r + l) : 0, this.dt, .32);
    if (fluid) {
      // Pressure changes before the surface moves. Filter the pulse separately
      // to preserve the beat without applying an instantaneous displacement.
      const load = .9 * this.bass + .38 * this.energy + .26 * this.mid;
      const target = this.open ? .86 * (1 - Math.exp(-2.35 * load)) : 0;
      const drag = .55 + .45 * viscosity;
      // Use the frame-average input for each following stage. Taking the
      // end value for the whole interval makes low frame rates jump ahead.
      const pressure = this.pressure, pulse = this.pulseDrive;
      const outerTarget = this.fluidHeight + .18 * this.fluidPulse;
      this.pressure = smooth(this.pressure, target, this.dt, .064 * drag);
      this.fluidHeight = smooth(this.fluidHeight, (pressure + this.pressure) * .5, this.dt, .095 * drag);
      this.pulseDrive = smooth(this.pulseDrive, this.kick, this.dt, .043 * drag);
      this.fluidPulse = smooth(this.fluidPulse, (pulse + this.pulseDrive) * .5, this.dt, .055 * drag);
      this.fluidOuter = smooth(this.fluidOuter, (outerTarget + this.fluidHeight + .18 * this.fluidPulse) * .5, this.dt, .105 * drag);
      return;
    }
    if (options.mode !== "cymatics") return;
    this.held += this.dt;
    this.mix = clamp(this.mix + this.dt / .86);
    if (!this.open) { this.duration = 0; this.vibration = 0; return; }
    const hz = (.57 * dominant + .43 * moment / Math.max(sum, 1)) * rate / (2 * data.length);
    const choice = Math.min(shapes.length - 1, Math.floor(Math.log2(1 + hz / 152) * 1.38));
    if (this.candidate !== choice) { this.duration = 0; this.candidate = choice; }
    this.duration += dt;
    if (this.duration >= .4 && this.held >= 1.5 && choice !== this.to) {
      this.from = this.to; this.to = choice; this.mix = this.held = 0;
    }
    this.vibration = this.energy * (.22 + .78 * Math.exp(-this.duration * 1.7)) * strength;
  }
}
