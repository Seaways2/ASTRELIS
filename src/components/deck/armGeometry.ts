/**
 * The optical deck's laser arm reads the disc like a drive: while a track plays
 * it moves from the inner tracks (start) to the outer ones (end).
 *
 * Geometry follows the CSS (.cd-scene .laser-arm): the arm's right end is the
 * pivot, 10% in from the scene's right edge and 25% down; it is min(62px, 30%)
 * long, turned by rotate(angle) about that end and then shifted 2px towards
 * its tip (translateX(-2px)). Angles are CSS degrees (negative = counter-clockwise).
 */

/** Angle at the start and at the end of a track, and when paused or stopped (the rest position). */
export const ARM_START_DEG = -32;
export const ARM_END_DEG = 5;
export const ARM_REST_DEG = -59;
/** Angle used while playing when the length is unknown (a stream): the old fixed reading position. */
export const ARM_UNKNOWN_DEG = -27;

/** Reading angle for playback progress (0-1); undefined when the progress is unknown. */
export function armAngleForProgress(time: number, duration: number): number | undefined {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return undefined;
  const progress = Math.max(0, Math.min(1, time / duration));
  return ARM_START_DEG + (ARM_END_DEG - ARM_START_DEG) * progress;
}

export interface Point { x: number; y: number }

/** The arm's pivot, relative to the scene's centre, for a scene `size` CSS px square. */
export function armPivot(size: number): Point {
  return { x: .40 * size, y: -.25 * size + 2 };
}

/** The arm's tip (the reading head), relative to the scene's centre. */
export function armTip(size: number, angleDeg: number): Point {
  const pivot = armPivot(size), length = Math.min(62, .30 * size) + 2, angle = angleDeg * Math.PI / 180;
  return { x: pivot.x - length * Math.cos(angle), y: pivot.y - length * Math.sin(angle) };
}
