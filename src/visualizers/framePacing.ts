// rAF timestamps jitter around the vsync period; without slack a 30 FPS
// target on a 60 Hz display randomly waits an extra frame.
export const FRAME_PACING_SLACK_MS = 2;

/**
 * A scene that has not drawn for this long (at rest, stopped, context lost)
 * restarts its clock when woken. A running scene keeps it: messages such as
 * each pointer move wake it too, and a restart would freeze it meanwhile.
 */
export const RESTART_AFTER_MS = 250;

export function frameIsDue(now: number, nextDue: number) {
  return now - nextDue >= -FRAME_PACING_SLACK_MS;
}

// Keeps the average at the target rate on displays whose period does not
// divide it (30 FPS at 72/144 Hz alternates 2 and 3 frames), but never tries
// to catch up after a long pause or a skipped frame budget.
export function nextFrameDue(now: number, nextDue: number, frameInterval: number) {
  if (now - nextDue > frameInterval) return now + frameInterval;
  return Math.max(nextDue + frameInterval, now + frameInterval / 2);
}

// The same attack time at 30, 60 and 120 Hz. Only the displayed level
// is eased: the peak marker still samples the original transient.
export function spectrumRise(dt: number, calm = false) {
  return 1 - Math.exp(-dt / (calm ? .075 : .034));
}
