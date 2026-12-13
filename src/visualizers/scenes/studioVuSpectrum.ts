/**
 * Studio VU's spectrum: bands on a logarithmic axis from 20 Hz to 20 kHz
 * (evenly spaced octaves, like a hardware analyser), with heights on a dB
 * scale so the music keeps its shape: strong bass falling off towards the
 * treble. The other bar modes flatten the row on purpose (barSpectrumLevels);
 * this one does not.
 *
 * The analyser bytes are dB (web: -90…-10 dB over 0…255; the native host's
 * frames run about 35–40 bytes hotter), so the window is placed by a slowly
 * moving reference that follows the loudest bands: the reference sits near
 * the top and the window shows about 60 dB below it. That suits both sources
 * and every mastering level without pinning the bars. The reference has a
 * floor, so quiet passages fall instead of being turned up.
 *
 * The analyser has 256 bins (about 94 Hz each at 48 kHz): the lowest octaves
 * are interpolated between bin centres, and below 40 Hz the level rolls off
 * the way music does, so the bass is a rounded hump, not a flat shelf.
 */

export const STUDIO_SPECTRUM_LOW_HZ = 20;
export const STUDIO_SPECTRUM_HIGH_HZ = 20000;
/** Bytes per dB of the analyser's scale (web: 80 dB over 255). */
const BYTES_PER_DB = 255 / 80;
/** The window: this many dB from the bottom of the bars to the reference. */
const WINDOW_DB = 50;
/** Where the reference sits in the window (the loudest bands rise to about here). */
const REFERENCE_HEIGHT = .86;
/** Treble lift, dB per octave above 1 kHz, so the highs stay visible; the bass keeps its own level. */
const TILT_DB_PER_OCTAVE = 1;
/** The reference rises in about this long and falls in this long (seconds, time constants). */
const REFERENCE_RISE_S = .35, REFERENCE_FALL_S = 4;
/** Quiet music is not turned up past this (bytes, web scale ≈ -45 dB). */
const REFERENCE_FLOOR = 142;

export interface StudioSpectrumState {
  bands?: number;
  rate?: number;
  bins?: number;
  /** Per band: interpolation position between bin centres, or the first and last bin of a wider band. */
  position?: Float32Array;
  first?: Int16Array;
  last?: Int16Array;
  /** Per band: tilt and low roll-off, in bytes. */
  shape?: Float32Array;
  /** Band centre frequencies (Hz), for the axis labels. */
  hz?: Float32Array;
  reference?: number;
  levels?: Float32Array;
}

/** About one band per 14 CSS pixels of panel, 24 to 64. */
export function studioSpectrumBands(cssWidth: number, cssHeight: number): number {
  const panel = Math.min(Math.max(0, cssWidth), Math.max(0, cssHeight) * 1.75);
  return Math.max(24, Math.min(64, Math.round(panel * .93 / 14)));
}

const prepare = (state: StudioSpectrumState, bands: number, rate: number, bins: number) => {
  state.bands = bands;
  state.rate = rate;
  state.bins = bins;
  state.position = new Float32Array(bands);
  state.first = new Int16Array(bands);
  state.last = new Int16Array(bands);
  state.shape = new Float32Array(bands);
  state.hz = new Float32Array(bands);
  state.levels = new Float32Array(bands);
  const nyquist = rate / 2;
  const binHz = nyquist / bins;
  const high = Math.min(STUDIO_SPECTRUM_HIGH_HZ, nyquist);
  const span = Math.log(high / STUDIO_SPECTRUM_LOW_HZ);
  for (let i = 0; i < bands; i++) {
    const from = STUDIO_SPECTRUM_LOW_HZ * Math.exp(span * i / bands);
    const to = STUDIO_SPECTRUM_LOW_HZ * Math.exp(span * (i + 1) / bands);
    const centre = Math.sqrt(from * to);
    state.hz[i] = centre;
    // A band wider than about a bin and a half takes its loudest bin; a
    // narrower one reads between the two nearest bin centres.
    if ((to - from) / binHz >= 1.5) {
      state.first[i] = Math.min(bins - 1, Math.floor(from / binHz));
      state.last[i] = Math.min(bins - 1, Math.max(state.first[i], Math.ceil(to / binHz) - 1));
      state.position[i] = -1;
    } else {
      state.position[i] = Math.min(bins - 1, Math.max(0, centre / binHz - .5));
    }
    const octaves = Math.max(0, Math.log2(centre / 1000));
    const rollOff = centre < 40 ? 9 * Math.log2(40 / centre) : 0;
    state.shape[i] = (TILT_DB_PER_OCTAVE * octaves - rollOff) * BYTES_PER_DB;
  }
  state.reference = undefined;
};

/**
 * Heights 0–1 for `bands` bands from one analyser frame. `dt` is the frame's
 * length in seconds (the reference moves in real time); `sensitivity` > 1
 * narrows the window, so the bars stand taller.
 */
export function studioSpectrumLevels(
  data: ArrayLike<number>, bands: number, sampleRate: number, state: StudioSpectrumState, dt: number, sensitivity = 1
): Float32Array {
  const bins = data.length;
  const rate = sampleRate > 0 ? sampleRate : 48000;
  if (state.bands !== bands || state.rate !== rate || state.bins !== bins || !state.levels) prepare(state, bands, rate, Math.max(1, bins));
  const levels = state.levels!, position = state.position!, first = state.first!, last = state.last!, shape = state.shape!;
  if (!bins) { levels.fill(0); return levels; }
  let loudest = 0;
  for (let i = 0; i < bands; i++) {
    let value: number;
    if (position[i] < 0) {
      value = 0;
      for (let bin = first[i]; bin <= last[i]; bin++) value = Math.max(value, data[bin] || 0);
    } else {
      const at = position[i], lower = Math.floor(at), upper = Math.min(bins - 1, lower + 1), share = at - lower;
      // Smoothstep between bin centres: no kinks at the centres.
      const ease = share * share * (3 - 2 * share);
      value = (data[lower] || 0) * (1 - ease) + (data[upper] || 0) * ease;
    }
    // Silence stays silent: the shape only bends a signal that is there.
    const shaped = value > 0 ? value + shape[i] : 0;
    levels[i] = shaped;
    loudest = Math.max(loudest, shaped);
  }
  const step = Math.max(0, Math.min(.25, dt));
  const target = Math.max(REFERENCE_FLOOR, loudest);
  const reference = state.reference === undefined ? target
    : state.reference + (target - state.reference) * (1 - Math.exp(-step / (target > state.reference ? REFERENCE_RISE_S : REFERENCE_FALL_S)));
  state.reference = reference;
  const window = WINDOW_DB * BYTES_PER_DB * Math.max(.25, Number.isFinite(sensitivity) ? sensitivity : 1);
  for (let i = 0; i < bands; i++) {
    const level = levels[i] > 0 ? REFERENCE_HEIGHT + (levels[i] - reference) / window * REFERENCE_HEIGHT : 0;
    levels[i] = Math.max(0, Math.min(1, level));
  }
  return levels;
}

/** Band centre frequencies of the current layout (Hz); empty before the first frame. */
export const studioSpectrumHz = (state: StudioSpectrumState): Float32Array => state.hz ?? new Float32Array(0);
