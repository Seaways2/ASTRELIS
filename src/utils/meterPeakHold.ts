/**
 * Peak hold for the channel meters, in meter positions (0-100 % of the
 * -60..0 dBFS scale). The mark holds `holdMs` (the visual settings' peak hold,
 * 650 ms by default), then falls softly at about 12 dB a second. Reaching
 * -0.5 dBFS lights the clip cell, which stays lit for CLIP_HOLD_MS after the
 * last such peak and then fades (CSS), so it never flickers.
 */
export interface PeakHold { position: number; heldAt: number; lastAt: number; clipAt: number }

export const PEAK_HOLD_EMPTY: PeakHold = { position: 0, heldAt: 0, lastAt: 0, clipAt: 0 };
/** 12 dB per second on the 60 dB scale. */
export const PEAK_FALL_PER_SECOND = 20;
/** -0.5 dBFS on the 60 dB scale. */
export const CLIP_POSITION = (59.5 / 60) * 100;
export const CLIP_HOLD_MS = 1500;

export function stepPeakHold(hold: PeakHold, level: number, now: number, holdMs: number): PeakHold {
  const seconds = hold.lastAt ? Math.max(0, Math.min(.5, (now - hold.lastAt) / 1000)) : 0;
  let { position, heldAt } = hold;
  if (level >= position) { position = level; heldAt = now; }
  else if (now - heldAt >= Math.max(0, holdMs)) position = Math.max(level, position - PEAK_FALL_PER_SECOND * seconds);
  if (position < .5 && level <= 0) position = 0;
  return { position, heldAt, lastAt: now, clipAt: level >= CLIP_POSITION ? now : hold.clipAt };
}

export const clipLit = (hold: PeakHold, now: number) => hold.clipAt > 0 && now - hold.clipAt < CLIP_HOLD_MS;

/** Still moving: the mark has not fallen to the level, or the clip cell is still lit. */
export const peakHoldActive = (hold: PeakHold, now: number) => hold.position > 0 || clipLit(hold, now);
