/**
 * The optical deck's disc spins up and coasts to a stop like a real drive.
 * Rates are playback rates of a 4.2 s turn: 1 is full speed, 0 still.
 */

/** Milliseconds from still to full speed, and from full speed to still. */
export const SPIN_UP_MS = 800;
export const SPIN_DOWN_MS = 1200;
/**
 * A track change can report "stopped" for a moment before the next track
 * plays; a stop must last this long before the disc brakes.
 */
export const STOP_DEBOUNCE_MS = 150;
/** A rate this close to its target counts as arrived (the last step is too small to see). */
export const SPIN_REST = .004;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
/** Spin-up eases out (a motor reaching speed); braking eases in and out (friction). */
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;

/** Time a full change takes in the given direction. */
export function spinDuration(from: number, to: number) {
  const span = Math.abs(to - from);
  return (to > from ? SPIN_UP_MS : SPIN_DOWN_MS) * span;
}

/**
 * The rate `elapsed` ms into a change from `from` to `to`. A change that
 * starts part-way (a pause during spin-up) takes the matching share of time.
 */
export function spinRateAt(from: number, to: number, elapsed: number) {
  const duration = spinDuration(from, to);
  if (!(duration > 0) || !Number.isFinite(elapsed)) return to;
  const t = clamp01(elapsed / duration);
  const eased = to > from ? easeOut(t) : easeInOut(t);
  const rate = from + (to - from) * eased;
  return t >= 1 || Math.abs(rate - to) < SPIN_REST ? to : rate;
}
