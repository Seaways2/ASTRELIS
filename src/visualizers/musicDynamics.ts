/**
 * Turns the analyser spectrum into the signals the particle scenes light up
 * with. The spectrum arrives on a dB scale (80 dB over 0–255), so a loudly
 * mastered song keeps every band near the top of the range: measured in
 * absolute terms the stars sat almost fully lit and barely moved. Everything
 * here is measured against the song's own recent level instead, and the beat
 * envelope falls back to dark between kicks.
 */

export interface MusicDynamicsSettings {
  sensitivity: number;
  decaySpeed: number;
}

/** Bins the particle scenes tie stars to; the analyser posts 256. */
const TRACKED_BINS = 128;
/** Below this the input is silence or hiss, and nothing should light up. */
const SILENCE = .03;
const AUDIBLE = .12;
/** Fastest repeat: sixteenths at 160 BPM stay apart, flams merge. */
const MIN_BEAT_GAP_SECONDS = .17;
/** How long a detected beat keeps rising before its strength is final. */
const ATTACK_WINDOW_SECONDS = .09;
/** The flash swells in over about twice this and fades with this time constant. */
const BEAT_SWELL_SECONDS = .045;
const BEAT_RELEASE_SECONDS = .22;
/** Without a beat for this long, the expected kick size starts to relax... */
const BEAT_DROUGHT_SECONDS = 1.2;
/** ...towards this floor, so a quieter song's kicks are found again. */
const TYPICAL_ONSET_FLOOR = .05;
/** A kick must also stand this many deviations above the recent onset level. */
const ONSET_DEVIATIONS = 1.5;
const ONSET_STATS_SECONDS = 1.5;

/** Section loudness: where `energy` starts, how far it spans, and its easing. */
const ENERGY_FLOOR = .06;
const ENERGY_SPAN = .4;
const ENERGY_RISE_SECONDS = .4;
const ENERGY_FALL_SECONDS = 1.3;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Motion rate for the slow scenes from `MusicDynamics.energy`: .6 when
 * silent, 1.3 at a loud chorus. Calm visuals (calm < 1) keep less of the top. */
export function sectionPace(energy: number, calm = 1) {
  const e = clamp01(Number.isFinite(energy) ? energy : 0);
  return .6 + .7 * e * (.5 + .5 * clamp01(calm));
}
const audible = (value: number) => clamp01((value - SILENCE) / (AUDIBLE - SILENCE));
/** Exponential approach, the same at any frame rate. */
const ease = (value: number, target: number, dt: number, seconds: number) =>
  value + (target - value) * (1 - Math.exp(-dt / seconds));

/**
 * A level measured against its own recent average: 0.5 when steady, towards 1
 * when louder than usual, towards 0 when quieter. The average takes seconds,
 * so a louder chorus glows for a while before it settles, and a quiet passage
 * stays dim longer still.
 *
 * With an anchor the average only closes part of the gap to a typical level,
 * so a section that stays loud stays brighter and a quiet song stays calmer.
 * Coming out of silence it catches up at once: otherwise every song started
 * with seconds of glare.
 */
class RelativeLevel {
  private mean = 0;
  private catchingUp = false;
  constructor(
    private readonly gain: number,
    private readonly riseSeconds: number,
    private readonly fallSeconds: number,
    private readonly typical = 0,
    private readonly anchor = 0
  ) {}

  update(value: number, dt: number) {
    const loudness = audible(value);
    const target = loudness > 0 ? value - (value - this.typical) * this.anchor : value;
    if (this.mean < AUDIBLE && value > AUDIBLE) this.catchingUp = true;
    if (target <= this.mean || this.mean >= target * .95) this.catchingUp = false;
    // While catching up the average still lags far behind; measured against
    // it every band read as fully lit for the first fraction of a second.
    const reference = this.catchingUp ? target : this.mean;
    const relative = clamp01(.5 + (value - reference) * this.gain) * loudness;
    const seconds = target <= this.mean ? this.fallSeconds : this.catchingUp ? .25 : this.riseSeconds;
    this.mean = ease(this.mean, target, dt, seconds);
    return relative;
  }
}

// Signed motion about a local phrase, independent of the slower song level.
// All inputs are analyser bytes, never linear RMS or a playback gain.
class PhraseBand {
  private fast = 0;
  private mean = 0;
  private deviation = 0;
  private previous = 0;
  get envelope() { return clamp01((this.fast - 9) / 46); }
  change = 0;
  attack = 0;

  advance(value: number, dt: number, fresh: boolean, prime: boolean, gain: number) {
    const x = Math.max(0, value - 22);
    if (prime) {
      this.previous = this.mean = this.fast = x;
      this.deviation = this.attack = 0;
    }
    const delta = fresh ? x - this.previous : 0;
    if (fresh) this.previous = x;
    this.fast = ease(this.fast, x, dt, x > this.fast ? .022 : .094);
    this.mean = ease(this.mean, this.fast, dt, .42);
    const diff = this.fast - this.mean;
    this.deviation = ease(this.deviation, Math.abs(diff), dt, .64);
    const gate = clamp01(Math.max(x, this.fast) / 28);
    const scale = Math.max(9, 1.65 * this.deviation);
    this.change = Math.tanh(diff / scale) * gate * gain;
    this.attack = Math.max(this.attack * Math.exp(-dt / .092),
      clamp01((delta - 4) / Math.max(32, scale * 2)) * gate * gain);
  }
}

export class MusicDynamics {
  readonly body = new PhraseBand();
  readonly presence = new PhraseBand();
  readonly treble = new PhraseBand();
  readonly bottom = new PhraseBand();
  private hzPerBin = 0;
  private lastFrame?: number;
  private heldSeconds = 0;
  private silentFrame = new Uint8Array(0);
  private source?: string;
  private running = false;
  fresh = true;
  priming = false;
  phrase = 0;
  accent = 0;

  /** Called once per draw. The worker can redraw one spectrum many times.
   * Let envelopes evolve between packets, but never replay their attacks. */
  sample(data: Uint8Array, dt: number, frame: number | undefined, source: string | undefined, playing: boolean) {
    if (source !== this.source) {
      const calm = this.calm;
      Object.assign(this, new MusicDynamics(this.settings));
      this.calm = calm;
      this.source = source;
    }
    this.fresh = frame === undefined || this.lastFrame !== frame;
    this.lastFrame = frame;
    this.heldSeconds = this.fresh ? 0 : this.heldSeconds + dt;
    const active = playing && this.heldSeconds < .18;
    this.priming = active && !this.running && (frame !== undefined || source !== undefined);
    this.running = active;
    if (active) return data;
    this.fresh = false;
    if (this.silentFrame.length !== data.length) this.silentFrame = new Uint8Array(data.length);
    return this.silentFrame;
  }

  /** Beat envelope: jumps on a kick, back to near zero before the next one. */
  beat = 0;
  /** True only on the frame a beat is detected. */
  beatHit = false;
  /** True while the latest beat is still climbing (beatStrength may grow). */
  beatRising = false;
  /** Strength of the latest beat, relative to the song's usual kick. */
  beatStrength = 0;
  /** Bands and overall loudness against the song's recent level (0–1). */
  low = 0;
  mid = 0;
  high = 0;
  level = 0;
  /** Absolute loudness of the section (0–1), eased: rises over ~.4 s, falls
   * over ~1.3 s. Unlike `level` it does not adapt to the song, so a quiet verse
   * stays calmer than the chorus. Used for brightness and motion speed only,
   * never for a flash. */
  energy = 0;
  /** Calm visuals: the beat envelope swells in and fades out over about twice as long. */
  calm = false;
  private readonly bins = new Float32Array(TRACKED_BINS);
  // Per-bin levels are fully relative (spectral tilt differs per song); the
  // bands keep 30% of their distance from a typical mastered level, read off
  // the analyser's -90…-10 dB byte scale. Bin trackers are made on first use:
  // every scene owns a MusicDynamics, but only the particle scenes update it.
  private readonly binLevels: RelativeLevel[] = [];
  private readonly lowLevel = new RelativeLevel(3.6, 2, 4, .7, .3);
  private readonly midLevel = new RelativeLevel(4, 3, 6, .55, .3);
  private readonly highLevel = new RelativeLevel(4, 3, 6, .38, .3);
  private readonly loudness = new RelativeLevel(3.4, 4, 10, .45, .3);
  private readonly kickBaselines: number[] = [];
  private previousOnset = 0;
  private beatTarget = 0;
  private typicalOnset = .06;
  private onsetMean = 0;
  private onsetDeviation = 0;
  private lastBeatAt = -10;
  private attackUntil = -10;
  private attackPeak = 0;

  constructor(private settings: MusicDynamicsSettings) {}

  /**
   * Takes over another tracker's levels and beat history, keeping this one's
   * settings: a scene rebuilt for new options goes on finding the same kicks.
   */
  continueFrom(previous: MusicDynamics) {
    const settings = this.settings;
    Object.assign(this, previous);
    this.settings = settings;
  }

  update(data: Uint8Array, sampleRate: number, now: number, dt: number, trackBins = true) {
    if (this.priming) {
      this.attackUntil = this.lastBeatAt = -10;
      this.beatTarget = this.beat = this.previousOnset = 0;
    }
    const sensitivity = this.settings.sensitivity / 255;
    const hzPerBin = (sampleRate || 48000) / Math.max(2, data.length * 2);
    this.hzPerBin = hzPerBin;
    const end = (hz: number) => Math.min(data.length, Math.max(1, Math.ceil(hz / hzPerBin)));
    // A small peak contribution keeps sparse harmonics audible to the drive.
    const band = (a: number, b: number) => {
      let sum = 0, peak = 0;
      for (let i = a; i < b; i++) {
        const v = data[i];
        sum += v; peak = Math.max(peak, v);
      }
      return .72 * sum / Math.max(1, b - a) + .28 * peak;
    };
    const gain = Math.min(1.3, Math.max(0, this.settings.sensitivity)) * (this.calm ? .35 : 1);
    const body = end(180), presence = end(800), treble = end(3500);
    this.bottom.advance(band(0, body), dt, this.fresh, this.priming, gain);
    this.body.advance(band(body, presence), dt, this.fresh, this.priming, gain);
    this.presence.advance(band(presence, treble), dt, this.fresh, this.priming, gain);
    this.treble.advance(band(treble, end(10000)), dt, this.fresh, this.priming, gain);
    this.phrase = .58 * this.body.change + .42 * this.presence.change;
    this.accent = Math.max(this.body.attack, this.presence.attack);
    const average = (fromHz: number, toHz: number) => {
      const start = Math.max(0, Math.min(data.length - 1, Math.floor(fromHz / hzPerBin)));
      const end = Math.max(start + 1, Math.min(data.length, Math.ceil(toHz / hzPerBin)));
      let sum = 0;
      for (let index = start; index < end; index++) sum += data[index];
      return Math.min(1, sum / (end - start) * sensitivity);
    };
    const kick = average(0, 150);
    this.low = this.lowLevel.update(kick, dt);
    this.mid = this.midLevel.update(average(180, 2000), dt);
    this.high = this.highLevel.update(average(2000, 8000), dt);
    const broad = average(40, 8000);
    this.level = this.loudness.update(broad, dt);
    // 40 Hz–8 kHz averages ~.05 in a quiet orchestral passage and ~.5 in a
    // loud pop chorus (analyser bytes / 255, tuning captures).
    const energy = clamp01((broad - ENERGY_FLOOR) / ENERGY_SPAN);
    this.energy = ease(this.energy, energy, dt, energy > this.energy ? ENERGY_RISE_SECONDS : ENERGY_FALL_SECONDS);
    // Only the particle renderers sample individual stars. Avoid 128 extra
    // envelope followers on instruments, bars and procedural surfaces.
    const tracked = trackBins ? Math.min(TRACKED_BINS, data.length) : 0;
    while (this.binLevels.length < tracked) this.binLevels.push(new RelativeLevel(3.2, 2.5, 5));
    for (let index = 0; index < tracked; index++) {
      // A star brightens quickly with its band and fades out gently, rather
      // than flickering with every frame-to-frame wobble of the spectrum.
      const relative = this.binLevels[index].update(Math.min(1, data[index] * sensitivity), dt);
      this.bins[index] = ease(this.bins[index], relative, dt, relative > this.bins[index] ? .06 : .28);
    }
    // The kick lives below ~150 Hz: at the analyser's ~94 Hz bins that is
    // the first two. Its fundamental fills the first; a bass note's attack
    // mostly lifts the second, so the first one counts most.
    const kickBins = Math.max(1, Math.min(data.length, Math.ceil(150 / hzPerBin)));
    let onset = 0;
    let before = 0;
    for (let index = 0; index < kickBins; index++) {
      const value = Math.min(1, data[index] * sensitivity);
      const baseline = this.priming ? value : this.kickBaselines[index] ?? 0;
      const weight = kickBins === 1 ? 1 : index === 0 ? .7 : .3 / (kickBins - 1);
      onset += Math.max(0, value - baseline) * weight;
      before += baseline * weight;
      // Rise above a short running baseline: a held note lifts the baseline
      // with it, so only a fresh attack counts.
      this.kickBaselines[index] = ease(baseline, value, dt, .2);
    }
    // Sound rising out of silence is the song starting, not a kick; counting
    // it opened every song with a full-strength flash.
    this.detectBeat(before > SILENCE ? onset : 0, kick, now, dt);
  }

  /** Use actual bin centres, including interpolated bass and log-scaled treble.
   * Crossfade through the band edges so adjacent cells stay connected. */
  detailAt(hz: number) {
    const a = clamp01((hz - 140) / 80);
    const b = clamp01((hz - 640) / 320);
    const c = clamp01((hz - 2800) / 1400);
    return (1 - a) * this.bottom.change + (a - b) * this.body.change
      + (b - c) * this.presence.change + c * this.treble.change;
  }

  binDetail(index: number) {
    return this.detailAt(index * this.hzPerBin);
  }

  /** A star's own frequency band against its recent level (0–1). */
  bin(index: number) {
    return this.bins[Math.max(0, Math.min(TRACKED_BINS - 1, index))];
  }

  private detectBeat(onset: number, kick: number, now: number, dt: number) {
    this.beatHit = false;
    this.beatRising = false;
    // The song's typical kick sets the bar; the onset's own recent statistics
    // keep it above the general churn of the low end (orchestral swells, busy
    // bass), which the typical kick alone let through on real recordings.
    const threshold = Math.max(.022, this.typicalOnset * .42, this.onsetMean + ONSET_DEVIATIONS * this.onsetDeviation);
    const statsWeight = 1 - Math.exp(-dt / ONSET_STATS_SECONDS);
    this.onsetMean += (onset - this.onsetMean) * statsWeight;
    this.onsetDeviation += (Math.abs(onset - this.onsetMean) - this.onsetDeviation) * statsWeight;
    if (this.fresh && !this.priming && onset > threshold && onset > this.previousOnset && kick > AUDIBLE * .6
      && now - this.lastBeatAt > MIN_BEAT_GAP_SECONDS) {
      this.beatHit = true;
      this.lastBeatAt = now;
      this.attackUntil = now + ATTACK_WINDOW_SECONDS;
      this.attackPeak = 0;
    }
    if (now <= this.attackUntil) {
      // Keep raising this beat while its attack is still climbing, so a
      // hard kick lands brighter than a soft one.
      this.beatRising = true;
      this.attackPeak = Math.max(this.attackPeak, onset);
      this.beatStrength = Math.max(.3, Math.min(1, Math.pow(this.attackPeak / (this.typicalOnset * 1.15), .8)));
      this.beatTarget = Math.max(this.beatTarget, this.beatStrength);
      if (onset < this.previousOnset || now + dt > this.attackUntil) {
        this.typicalOnset += (this.attackPeak - this.typicalOnset) * .2;
        this.attackUntil = -10;
      }
    } else {
      // Long enough to read as a glow fading out, short enough to be mostly
      // dark again before the next kick at dance tempos.
      const decaySeconds = BEAT_RELEASE_SECONDS / Math.max(.5, Math.min(2, this.settings.decaySpeed)) * (this.calm ? 2 : 1);
      this.beatTarget *= Math.exp(-dt / decaySeconds);
    }
    // The expected kick size only learns from detected beats. After a loud
    // song a quieter one's kicks could stay under the threshold for good, so
    // during a stretch without beats it relaxes towards a floor.
    if (now - this.lastBeatAt > BEAT_DROUGHT_SECONDS)
      this.typicalOnset = ease(this.typicalOnset, Math.min(this.typicalOnset, TYPICAL_ONSET_FLOOR), dt, 2.5);
    this.previousOnset = onset;
    // The visible flash eases towards the target: it swells over ~100 ms
    // instead of jumping in one frame, and rounds off the start of the fade.
    this.beat = ease(this.beat, this.beatTarget, dt, (this.beatTarget > this.beat ? BEAT_SWELL_SECONDS : .07) * (this.calm ? 2 : 1));
  }
}
