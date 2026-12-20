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
  private readonly local: Float32Array;
  private readonly power = new Float32Array(256);
  constructor(readonly count: number) {
    this.local = new Float32Array(count);
    this.position = new Float32Array(count);
    this.velocity = new Float32Array(count);
    this.target = new Float32Array(count);
    for (let i = 0; i < 256; i++) this.power[i] = 10 ** ((i - 255) * 8 / 255);
  }
  measure(data: Uint8Array, rate: number, gain: number, dt = 0, calm = false, prime = false) {
    const hz = (rate || 48000) / (2 * data.length);
    const end = Math.min(data.length, 20000 / hz);
    const width = Math.log1p(end / 3) / this.count;
    const follow = 1 - Math.exp(-dt / .42);
    let a = 0;
    for (let i = 0; i < this.count; i++) {
      const b = 3 * Math.expm1((i + 1) * width);
      let sum = 0;
      for (let k = Math.floor(a); k < Math.ceil(b) && k < data.length; k++) {
        sum += this.power[data[k]] * (Math.min(k + 1, b) - Math.max(k, a));
      }
      // Convert weighted power back to display loudness, rejecting the floor.
      const level = Math.max(0, .89 + Math.log10(Math.max(1e-8, sum / (b - a))) / 8);
      // Each rod has its own moving reference. Do not let a bass drum
      // displace unrelated rods, or a mastered chorus pin them to the stop.
      this.local[i] += (level - this.local[i]) * (prime ? 1 : follow);
      const detail = dt ? Math.tanh((level - this.local[i]) * 8) * (calm ? .055 : .225) : 0;
      const travel = level < .45 ? level * 1.16 : .522 + (level - .45) * .73;
      this.target[i] = clamp((travel + detail) * gain);
      a = b;
    }
    let previous = this.target[0];
    for (let i = 0; i < this.count; i++) {
      const here = this.target[i];
      this.target[i] = .54 * here + .23 * (previous + (this.target[i + 1] ?? here));
      previous = here;
    }
  }
  step(dt: number, damping: number, stroke: number, hit: number, maxFallSpeed = Infinity) {
    const steps = Math.ceil(dt * 120);
    const h = dt / steps;
    for (let i = 0; i < this.count; i++) {
      let x = this.position[i], v = this.velocity[i];
      const y = clamp(this.target[i] * stroke);
      if (y > x) v += hit * (y - x) * 5;
      for (let j = 0; j < steps; j++) {
        const w = y > x ? 42 : 21;
        v += (w * w * (y - x) - 2 * damping * w * v) * h;
        // Limit the return stroke only. Keep the spring's attack and braking
        // near the target, without storing excess downward momentum.
        v = Math.max(v, -maxFallSpeed);
        x = clamp(x + v * h);
        if ((x === 0 && v < 0) || (x === 1 && v > 0)) v = 0;
      }
      this.position[i] = x;
      this.velocity[i] = v;
    }
  }
}

// Third component zero selects the CY-02 crossing and closed-loop mode.
export const shapes = [[2, 3, 1], [3, 5, -1], [3, 3, 0], [3, 5, 1], [4, 7, 1], [4, 7, -1], [6, 9, -1], [7, 10, 1]];
// MB-05 side section, in reference pixels. z points towards the player.
// A rounded pin drives the free end until its outside edge clears the comb.
export const barrel = { y: 340, radius: 110, tip: 126, depth: 80, rest: 88, tracks: 40, slots: 4 };
export const releaseAngle = Math.acos(barrel.depth / barrel.tip);
// Projected free length is 80, physical depth along the comb is 210.
const reach = 210;
export const flex = (u: number) => u*u*(3-u)/2;
export function contactAt(a: number) {
  const u = 1 - (barrel.tip * Math.cos(a) - barrel.depth) / reach;
  return (barrel.tip * Math.sin(a) - barrel.rest - (1-u)*80) / flex(u);
}
const lift = barrel.tip * Math.sin(releaseAngle) - barrel.rest;
const releaseSlope = barrel.depth + (barrel.rest+lift) * (80 - 1.5*lift) / reach;
const turn = 2 * Math.PI;
export const trackX = (i: number) => 456 + i * (695 / (barrel.tracks - 1));

// Stagger the notes of each revolution. Pairs and chords share some edges,
// but one track never has two pins close enough to hit the same free end.
function pinScore() {
  const { tracks, slots } = barrel;
  const score = new Float64Array(tracks * slots);
  for (let i = 0; i < tracks; i++) for (let j = 0; j < slots; j++) {
    const group = i % 10 === 1 && j % 2 === 0 ? i - 1 : i;
    const scatter = Math.sin((group + 1) * 177.73 + j * 32.71) * 4931.7;
    score[i * slots + j] = (j + .11 + .78 * (scatter - Math.floor(scatter))) * turn / slots;
  }
  return score;
}

export class Reeds {
  readonly bands = new Pistons(barrel.tracks);
  private previous = new Float32Array(barrel.tracks);
  readonly attackAge = new Float64Array(barrel.tracks).fill(12);
  readonly strength = new Float32Array(barrel.tracks);
  readonly age = new Float64Array(barrel.tracks).fill(12);
  readonly strikes = new Float32Array(barrel.tracks);
  readonly pins = pinScore();
  readonly bend = new Float64Array(barrel.tracks);
  readonly velocity = new Float64Array(barrel.tracks);
  readonly held = new Uint8Array(barrel.tracks);
  readonly releases = new Uint32Array(barrel.tracks);
  private readonly kick = new Float64Array(barrel.tracks);
  private readonly decay = new Float64Array(barrel.tracks);
  phase = 0;
  speed = 0;
  swell = 0;

  private listen(data: Uint8Array, rate: number, options: VisualizerSceneOptions, prime: boolean) {
    this.bands.measure(data, rate, 1);
    const levels = this.bands.target;
    const gain = (options.settings.reedGain ?? 1) * options.settings.sensitivity;
    let capacity = 5;
    for (const t of this.attackAge) if (t < .115) capacity--;
    for (let n = 0; !prime && n < Math.min(3, capacity); n++) {
      let best = -1, score = .02;
      for (let i = 0; i < levels.length; i++) {
        const level = levels[i], rise = (level - this.previous[i]) * gain;
        if (this.attackAge[i] < .18 || level < .072 || level < (levels[i-1] ?? 0) || level < (levels[i+1] ?? 0)) continue;
        if (rise > score) { score = rise; best = i; }
      }
      if (best < 0) break;
      this.attackAge[best] = 0;
      this.strength[best] = Math.min(1, .34 + score * 3);
    }
    this.previous.set(levels);
  }

  // Match a recent attack to the next real release in its band. An attack
  // can illuminate a strike but cannot create a pin or move an idle tine.
  private release(i: number, speed: number, duration: number, calm: boolean) {
    let accent = 0;
    for (let j = Math.max(0, i - 4); j <= Math.min(i + 4, barrel.tracks - 1); j++) {
      const weight = Math.exp(-7 * this.attackAge[j] - .22 * Math.abs(j - i));
      accent = Math.max(accent, this.strength[j] * weight);
    }
    this.strikes[i] = (calm ? .38 : 1) * clamp(.08 + accent + .32 * this.bands.target[i]);
    this.kick[i] = speed * releaseSlope;
    this.decay[i] = (12 + .18 * i) / (.46 + .77 * duration + .28 * accent);
  }

  // The phase is never wrapped. Visit every release in (start,end], then
  // evaluate the terminal constraint or exact damped solution at frame time.
  sweep(end: number, dt: number, duration = .7, calm = false, motor?: (t: number) => number) {
    const start = this.phase, span = end - start;
    for (let i = 0; i < barrel.tracks; i++) {
      this.age[i] += dt;
      let next = Infinity, latest = start;
      for (let j = i * barrel.slots; j < (i+1) * barrel.slots; j++) {
        const pin = this.pins[j];
        let cycle = Math.floor((start - pin) / turn);
        let edge = pin + cycle * turn;
        if (edge <= start) edge = pin + ++cycle * turn;
        for (; edge <= end; edge = pin + ++cycle * turn) {
          this.releases[i]++;
          latest = Math.max(latest, edge);
        }
        next = Math.min(next, edge - end);
      }
      // Several pins may cross zero in one frame. The last physical
      // release wins regardless of the order of the slots in the score.
      if (latest > start) {
        const eventTime = dt * (latest - start) / span;
        this.release(i, motor ? motor(eventTime) : dt ? span / dt : 0, duration, calm);
        this.age[i] = dt - eventTime;
      }
      const w = 32 + .61 * i, d = this.decay[i], age = this.age[i];
      let y = 0, v = 0;
      if (age < 2) {
        const env = Math.exp(-d * age), b = (this.kick[i] + d * lift) / w;
        const cos = Math.cos(w * age), sin = Math.sin(w * age);
        y = env * (lift * cos + b * sin);
        v = env * w * (b * cos - lift * sin) - d * y;
      }
      const a = releaseAngle - next;
      const tip = a > .45 ? contactAt(a) : -Infinity;
      this.held[i] = +(a > 0 && tip >= y);
      this.bend[i] = this.held[i] ? tip : y;
      this.velocity[i] = this.held[i] ? (contactAt(a + .00001) - contactAt(a - .00001)) * 50000 * this.speed : v;
    }
    this.phase = end;
  }

  advance(data: Uint8Array, rate: number, options: VisualizerSceneOptions, dt: number, fresh: boolean, prime: boolean, energy = 0) {
    const playing = Boolean(options.playing ?? options.playbackActive);
    const target = playing ? clamp(energy) : 0;
    const tau = target > this.swell ? .5 : playing ? 1.6 : .33;
    const prev = this.swell;
    this.swell = smooth(prev, target, dt, tau);
    for (let i = 0; i < barrel.tracks; i++) this.attackAge[i] += dt;
    if (playing && fresh) this.listen(data, rate, options, prime);
    // Integrate the section envelope and motor analytically, including the
    // short coast into pause. Silence eventually parks the cylinder.
    const run = playing && (energy > .001 || data.some(x => x > 22));
    const base = run ? .71 / .95 : 0;
    const gain = base * .7 * (options.calm ? .7 : 1);
    const speed = .6 * base + gain * target;
    const transient = gain * (prev - target);
    const motor = run ? .095 : .045;
    const before = this.speed;
    const speedAt = (t: number) => smooth(before, speed, t, motor)
      + transient * tau / (tau - motor) * (Math.exp(-t / tau) - Math.exp(-t / motor));
    this.speed = speedAt(dt);
    const travel = dt * speed + tau * gain * (prev - this.swell) + motor * (before - this.speed);
    if (!run && this.speed < .0001) this.speed = 0;
    this.sweep(this.phase + Math.max(0, travel), dt, options.settings.reedSeconds, !!options.calm, speedAt);
  }
}

export class PhysicalMotion {
  reeds?: Reeds;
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
  audioDt = 0;
  accent = 0;
  phrase = 0;
  syllable = 0;
  sandWave = 0;
  surface = 0;
  private flank = 0;
  private eventAge = 10;
  bass = 0; mid = 0; high = 0; energy = 0; balance = 0;
  impulse = 0; kick = 0; burst = 0; age = 1; launch = 0;
  fluidHeight = 0; fluidPulse = 0; fluidOuter = 0;
  private pressure = 0;
  private pulseDrive = 0;
  from = 2; to = 2; mix = 1; vibration = 0;
  constructor(tier: number) { this.pistons = new Pistons(sizes[tier].rods); }
  /** A new track starts from the previous motion's lamp level, so the lamp fades instead of blinking off. */
  carryLamp(previous: PhysicalMotion) {
    if (previous.reeds?.swell) (this.reeds ??= new Reeds()).swell = previous.reeds.swell;
  }
  advance(input: Uint8Array, m: MeterSnapshot, options: VisualizerSceneOptions, elapsed: number, frame?: number) {
    const s = options.settings;
    const dt = Math.max(0, Math.min(.05, elapsed));
    const speed = Math.min(2, Math.max(.25, s.animationSpeed ?? 1)) * (options.calm ? .55 : 1);
    this.dt = dt * speed;
    this.time += this.dt;
    this.audioDt = dt;
    const music = this.music;
    const playing = Boolean(options.playing ?? options.playbackActive);
    input = music.sample(input, dt, frame, options.sourceKey, playing);
    const rate = m.sampleRate || 48000;
    let peak = 0, dominant = 0, sum = 0, moment = 0, bass = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      if (x > peak) { peak = x; dominant = i; }
      if (i * rate < 300 * input.length) bass = Math.max(bass, x);
      const weight = Math.max(0, x - 38) ** 3;
      sum += weight; moment += i * weight;
    }
    this.open = playing && peak > (this.open ? 22 : 34);
    if (input.length !== this.silent.length) this.silent = new Uint8Array(input.length);
    const data = this.open ? input : this.silent;
    this.params.sensitivity = s.sensitivity;
    this.params.decaySpeed = s.decaySpeed;
    music.calm = !!options.calm;
    this.audioTime += dt;
    music.update(data, rate, this.audioTime, dt, false);
    if (options.mode==="musicBox") {
      this.reeds??=new Reeds();
      this.reeds.advance(data, rate, options, Math.max(0, elapsed), music.fresh, music.priming, this.open ? music.energy : 0);
      return;
    }
    const level = this.open ? clamp((peak - 22) / 225 * s.sensitivity) : 0;
    const low = this.open ? clamp((bass - 26) / 212 * s.sensitivity) : 0;
    const strength = options.calm ? .32 : 1;
    this.cooldown -= dt;
    this.impulse = this.open && music.fresh && !music.priming && this.cooldown <= 0 && bass > 84 &&
      (music.beatHit || low - this.lastBass > .28) ? Math.max(low, music.beatStrength) * strength : 0;
    this.lastBass = low;
    if (this.impulse > 0) this.cooldown = .18;
    this.kick = Math.max(this.impulse, this.kick * Math.exp(-dt / .155), this.open ? music.beat * .5 * strength : 0);
    this.eventAge += dt;
    this.age += this.dt;
    this.phrase = this.open ? music.phrase : 0;
    // Leave the poles some separation during a quiet sustained vowel.
    this.syllable = this.open ? music.body.envelope * (1 - low) * strength : 0;
    this.accent = Math.max(this.kick, this.open ? music.accent * .62 : 0);
    const fluid = options.mode === "ferrofluid";
    // Reserve droplets for a strong accent once a pool has formed.
    const splash = fluid
      ? this.impulse >= .88 && this.fluidHeight > .36 && this.eventAge > 2.4
      : this.impulse > .42 && this.eventAge > .55;
    this.burst = splash ? this.impulse : 0;
    if (this.burst) { this.eventAge = this.age = 0; this.launch = this.burst; }
    // Quiet headroom remains available even with one permanently hot bin.
    const base = this.open ? .44 * Math.sqrt(level) + .23 * music.level + .15 * music.mid + .06 * music.high : 0;
    this.energy = smooth(this.energy, base, dt, base > this.energy ? .065 : .145);
    if (options.mode === "mechanicalSpectrum") {
      if (this.open) this.pistons.measure(data, rate, s.sensitivity, dt, !!options.calm, music.priming);
      else this.pistons.target.fill(0);
      // The slider measures full strokes per real second, independent of
      // animation speed. Let paused rods settle before the scene sleeps.
      const fall = playing ? (s.mechanicalDecaySpeed ?? 2.5) / speed : Infinity;
      this.pistons.step(this.dt, s.mechanicalDamping ?? .82, (s.mechanicalStroke ?? 1) * (options.calm ? .75 : 1), this.impulse, fall);
      return;
    }
    const viscosity = fluid ? s.fluidViscosity ?? 1 : 1;
    this.bass = smooth(this.bass, low * (.55 + .45 * music.low), dt, (low > this.bass ? .058 : .145) * viscosity);
    this.mid = smooth(this.mid, this.open ? clamp(.78 * music.mid + .24 * this.phrase) : 0, dt, .065);
    this.high = smooth(this.high, this.open ? clamp(.82 * music.high + .18 * music.treble.change) : 0, dt, .065);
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
      this.pressure = smooth(this.pressure, target, dt, .064 * drag);
      this.fluidHeight = smooth(this.fluidHeight, (pressure + this.pressure) * .5, dt, .095 * drag);
      this.pulseDrive = smooth(this.pulseDrive, this.kick, dt, .043 * drag);
      this.fluidPulse = smooth(this.fluidPulse, (pulse + this.pulseDrive) * .5, dt, .055 * drag);
      this.flank = smooth(this.flank, (outerTarget + this.fluidHeight + .18 * this.fluidPulse) * .5, dt, .105 * drag);
      // A shallow capillary response above the delayed body of liquid.
      // Limit its excursion separately so the resting surface never jumps.
      const detail = this.open ? .235 * this.phrase + .115 * music.accent + .13 * this.kick : 0;
      this.surface = smooth(this.surface, detail, dt, .034 * drag);
      this.fluidOuter = clamp(.78 * this.flank + this.surface * Math.min(1, 2 * this.energy));
      return;
    }
    if (options.mode !== "cymatics") return;
    this.held += dt;
    this.sandWave = Math.max(this.impulse, this.sandWave * Math.exp(-dt / .083));
    this.mix = clamp(this.mix + this.dt / .86);
    if (!this.open) { this.duration = 0; this.vibration = 0; return; }
    const hz = (.57 * dominant + .43 * moment / Math.max(sum, 1)) * rate / (2 * data.length);
    const choice = Math.min(shapes.length - 1, Math.floor(Math.log2(1 + hz / 152) * 1.38));
    if (this.candidate !== choice) { this.duration = 0; this.candidate = choice; }
    this.duration += dt;
    if (this.duration >= .4 && this.held >= 1.5 && choice !== this.to) {
      this.from = this.to; this.to = choice; this.mix = this.held = 0;
    }
    const settling = this.energy * (.4 + .2 * Math.exp(-this.duration * 1.7));
    this.vibration = clamp(settling * strength + .26 * this.phrase + .22 * music.accent
      + .12 * music.treble.attack + .24 * this.sandWave);
  }
}
