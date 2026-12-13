/**
 * The Studio VU needles: scale, calibration and ballistics, as pure functions
 * so the scene and the tests use the same model.
 *
 * A VU meter's needle follows the rectified signal, so its scale is linear in
 * amplitude: 0 VU sits at about 71% of the arc and +3 VU at its end. Positions
 * here are that share of the arc (0 at rest, 1 at +3 VU). Working in amplitude
 * keeps silence at 0 without a log of zero, and the needle's dynamics run in
 * the same domain.
 *
 * This is a simulated meter: the response is modelled on the usual VU
 * description (about 300 ms to 99% of a step, about 1–1.5% overshoot) but has
 * not been checked against a meter standard.
 */

/** The arc ends at this reading. */
export const VU_FULL_SCALE = 3;
/** The needle's stop, a little past +3 VU. */
export const VU_PIN = 1.06;
/**
 * Which dBFS RMS reads 0 VU; the tuning panel offers these. -18 is the usual
 * recording alignment, but mastered music averages about -13 to -17 dBFS RMS
 * (measured on the library, choruses a few dB louder), which pins the needles
 * there; at -12 songs swing round 0 VU, as on a playback deck.
 */
export const VU_REFERENCE_OPTIONS = [-20, -18, -14, -12, -10] as const;
export const DEFAULT_VU_REFERENCE_DBFS = -12;

/** Printed scale marks (VU), left to right. */
export const VU_MARKS: readonly number[] = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];

/** Arc share of a VU reading; -Infinity (silence) is 0. */
export function vuPosition(vu: number): number {
  if (Number.isNaN(vu)) return 0;
  return Math.min(VU_PIN, 10 ** ((vu - VU_FULL_SCALE) / 20));
}

/** A reference choice, kept to the offered values. */
export function vuReferenceOf(value: unknown): number {
  return VU_REFERENCE_OPTIONS.includes(value as typeof VU_REFERENCE_OPTIONS[number]) ? value as number : DEFAULT_VU_REFERENCE_DBFS;
}

/** The VU reading of a linear RMS amplitude (1 = full scale sine peak), at the given 0 VU reference. */
export function vuOfRms(rms: number, referenceDbfs = DEFAULT_VU_REFERENCE_DBFS): number {
  return 20 * Math.log10(Math.max(Number.isFinite(rms) ? rms : 0, 1e-8)) - referenceDbfs;
}

/** The arc share a steady RMS settles at; 0 for silence or bad input, never past the stop. */
export function vuTargetOfRms(rms: number, referenceDbfs = DEFAULT_VU_REFERENCE_DBFS): number {
  if (!(rms > 0) || !Number.isFinite(rms)) return 0;
  return Math.min(VU_PIN, rms / 10 ** ((referenceDbfs + VU_FULL_SCALE) / 20));
}

/** One needle's state; start from {position: 0, velocity: 0}. */
export interface VuNeedle {
  position: number;
  velocity: number;
}

/**
 * Damping ratio and natural frequency, solved numerically so that a step
 * from rest first reaches 99% of its size after 300 ms and overshoots by
 * about 1.25% (the slower return spring below adds to the overshoot, so ζ is
 * above the textbook 0.81).
 */
export const VU_DAMPING = .8275;
export const VU_RISE_OMEGA = 14.1;
export const VU_FALL_OMEGA = VU_RISE_OMEGA * .72;
/** Integration step: small enough that 30 and 144 FPS move the needle alike. */
const VU_SUBSTEP = .001;
/** Longer gaps (a hidden window coming back) are not integrated beyond this. */
const VU_MAX_DT = .25;

/**
 * Moves a needle towards a target position over dt seconds (a damped spring,
 * integrated in fixed sub-steps so the frame rate does not change the feel).
 * Mutates and returns the needle.
 */
export function stepVuNeedle(needle: VuNeedle, target: number, dt: number): VuNeedle {
  const goal = Number.isFinite(target) ? Math.max(0, Math.min(VU_PIN, target)) : 0;
  let remaining = Number.isFinite(dt) ? Math.max(0, Math.min(VU_MAX_DT, dt)) : 0;
  let { position, velocity } = needle;
  if (!Number.isFinite(position)) position = 0;
  if (!Number.isFinite(velocity)) velocity = 0;
  while (remaining > 1e-9) {
    const h = Math.min(VU_SUBSTEP, remaining);
    const omega = goal >= position ? VU_RISE_OMEGA : VU_FALL_OMEGA;
    velocity += (omega * omega * (goal - position) - 2 * VU_DAMPING * omega * velocity) * h;
    position += velocity * h;
    // The stops: the needle rests on them instead of bouncing.
    if (position < 0) { position = 0; if (velocity < 0) velocity = 0; }
    if (position > VU_PIN) { position = VU_PIN; if (velocity > 0) velocity = 0; }
    remaining -= h;
  }
  needle.position = position;
  needle.velocity = velocity;
  return needle;
}

/** The needle's angle from vertical (radians) for an arc share; the drawing and the needle share it. */
export function vuNeedleAngle(position: number, halfSweep: number): number {
  return -halfSweep + Math.max(-.02, Math.min(VU_PIN, position)) * 2 * halfSweep;
}
