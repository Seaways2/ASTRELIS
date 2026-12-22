/**
 * Calls onTick once per interval. Limits are counted in these ticks and not by
 * the clock: after the computer sleeps, every deadline would have passed before
 * a disk or network share had a chance to answer. A tick that comes much too
 * late (sleep, or a frozen app) goes to onWake, which starts the counts again.
 */
export function awakeTicks(intervalMs: number, onTick: () => void, onWake: () => void, now: () => number = Date.now) {
  let last = now();
  return setInterval(() => {
    const current = now(), late = current - last > Math.max(intervalMs * 3, 1000);
    last = current;
    if (late) onWake();
    else onTick();
  }, intervalMs);
}
