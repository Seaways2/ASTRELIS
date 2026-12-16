import { studioSpectrumLevels, type StudioSpectrumState } from "./studioVuSpectrum";

/**
 * Particle Bloom's (粒子星环) music signals, apart from any GL so they can be
 * tested with a controlled clock: what the ring's shaders read each frame.
 *
 * - bands: a log spectrum (20 Hz–20 kHz, the Studio VU analyser with its slow
 *   auto reference), each band rising in ~50 ms and falling in ~250 ms; the
 *   ring samples it mirrored, bass at the front, treble at the back.
 * - loud: overall loudness, rising over .3 s and falling over .9 s; brightness
 *   and the slow drift follow it, and silence leaves a dim ring.
 * - bass: breathes the ring's radius; mid: the band-shaped waves; high: the
 *   short twinkling points.
 * - wave: one outward wave per detected beat (MusicDynamics already gives one
 *   hit per kick); a new beat restarts it, so a single pulse expands once.
 * - roll: the left/right energy difference, a slight tilt only.
 * Every rate uses dt, so 30 and 60 FPS look alike.
 */
export interface BloomSignals {
  detail?: { detailAt(hz: number): number };
  /** MusicDynamics, relative to the song's recent level (0–1). */
  low: number;
  mid: number;
  high: number;
  level: number;
  beatHit: boolean;
  beatStrength: number;
  leftRms?: number;
  rightRms?: number;
  playing: boolean;
}

export interface BloomDrive {
  bands: Float32Array;
  loud: number;
  bass: number;
  mid: number;
  high: number;
  /** Seconds since the last beat's wave started, and its strength (0 when none). */
  waveAge: number;
  waveStrength: number;
  roll: number;
  /** Continuous phases: the ring's slow turn and the mid-band waves (phase += speed × dt, never time × speed). */
  spin: number;
  ripple: number;
  /** How much of the full motion runs: eases out after a pause and back in. */
  motion: number;
  spectrum: StudioSpectrumState;
}

export const BLOOM_BANDS = 96;
/** A beat's wave fades with this time constant; after WAVE_DONE seconds it is over. */
export const WAVE_FADE_SECONDS = .32;
const WAVE_DONE = 1.6;
const BAND_RISE = .05, BAND_FALL = .25;
const LOUD_RISE = .3, LOUD_FALL = .9;
const BASS_RISE = .12, BASS_FALL = .45;
/** The left/right difference moves the tilt by at most this (radians) and slowly. */
const ROLL_MAX = .07, ROLL_SECONDS = .8;
const PAUSE_OUT = .45, PAUSE_IN = .25;
/** Turn speed (rad/s) when quiet, and how much loudness adds. */
const SPIN_BASE = .045, SPIN_LOUD = .07;

export function createBloomDrive(bands = BLOOM_BANDS): BloomDrive {
  return {
    bands: new Float32Array(bands), loud: 0, bass: 0, mid: 0, high: 0,
    waveAge: WAVE_DONE, waveStrength: 0, roll: 0, spin: 0, ripple: 0, motion: 1, spectrum: {}
  };
}

const approach = (value: number, target: number, dt: number, rise: number, fall: number) =>
  value + (target - value) * (1 - Math.exp(-dt / (target > value ? rise : fall)));

/**
 * One frame. `data` is the smoothed 256-bin analyser frame; `speed` the
 * tuning panel's animation speed (calm visuals already halved).
 */
export function stepBloomDrive(drive: BloomDrive, data: ArrayLike<number>, sampleRate: number, signals: BloomSignals,
  dt: number, sensitivity = 1, speed = 1): BloomDrive {
  const playing = signals.playing;
  // A bad reading (NaN from a broken frame) counts as silence: once in a phase it would stay there for good.
  const finite = (value: number | undefined) => value !== undefined && Number.isFinite(value) ? value : 0;
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  const levels = studioSpectrumLevels(data, drive.bands.length, sampleRate, drive.spectrum, dt, sensitivity);
  for (let i = 0; i < drive.bands.length; i++) {
    const detail = signals.detail?.detailAt(drive.spectrum.hz![i]) ?? 0;
    const amplitude = Math.min(1, finite(levels[i]) * (1 + .34 * detail));
    drive.bands[i] = approach(drive.bands[i], playing ? amplitude : 0, dt, BAND_RISE, BAND_FALL);
  }
  drive.loud = approach(drive.loud, playing ? finite(signals.level) : 0, dt, LOUD_RISE, LOUD_FALL);
  drive.bass = approach(drive.bass, playing ? finite(signals.low) : 0, dt, BASS_RISE, BASS_FALL);
  drive.mid = approach(drive.mid, playing ? finite(signals.mid) : 0, dt, LOUD_RISE, LOUD_FALL);
  drive.high = approach(drive.high, playing ? finite(signals.high) : 0, dt, BAND_RISE, BAND_FALL);

  if (playing && signals.beatHit) {
    drive.waveAge = 0;
    drive.waveStrength = Math.max(.3, Math.min(1, finite(signals.beatStrength)));
  } else if (drive.waveAge < WAVE_DONE) {
    drive.waveAge = Math.min(WAVE_DONE, drive.waveAge + dt);
    if (drive.waveAge >= WAVE_DONE) drive.waveStrength = 0;
  }

  const left = finite(signals.leftRms), right = finite(signals.rightRms);
  const balance = playing && left + right > 1e-4 ? (right - left) / (right + left) : 0;
  drive.roll = approach(drive.roll, balance * ROLL_MAX, dt, ROLL_SECONDS, ROLL_SECONDS);

  drive.motion = approach(drive.motion, playing ? 1 : 0, dt, PAUSE_IN, PAUSE_OUT);
  const pace = Math.max(0, speed) * drive.motion;
  drive.spin = (drive.spin + dt * pace * (SPIN_BASE + SPIN_LOUD * drive.loud)) % (Math.PI * 2);
  drive.ripple = (drive.ripple + dt * pace * (.7 + 1.6 * drive.mid)) % (Math.PI * 200);
  return drive;
}

/** The wave's current brightness and push (0–1): the beat's strength fading over WAVE_FADE_SECONDS. */
export const bloomWave = (drive: Pick<BloomDrive, "waveAge" | "waveStrength">) =>
  drive.waveStrength * Math.exp(-drive.waveAge / WAVE_FADE_SECONDS);

/** Paused and settled: nothing on the ring still moves or glows from the music. */
export function bloomSettled(drive: BloomDrive) {
  if (drive.motion > .01 || drive.loud > .004 || drive.bass > .004 || bloomWave(drive) > .004) return false;
  for (let i = 0; i < drive.bands.length; i++) if (drive.bands[i] > .004) return false;
  return true;
}
