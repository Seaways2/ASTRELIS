import type { LyricsAnchor, LyricsClock } from "../features/lyrics/LyricsLines";

// The player's playback clock: one anchor (a position at a moment, playing or
// not) that the now-playing lyrics and the live output pages (OBS) follow, so
// both change line at the same moment. It is fed from the store's position
// reports (about 4 per second while playing, from the audio element or the
// native host), and corrects what those reports get wrong:
// - a seek moves it at once (native output reports the new position up to
//   250-500 ms later, and a report already on its way still has the old one);
// - a pause freezes it where it was (the store keeps the last report, up to
//   500 ms old, so the lyrics would jump back);
// - a report a few ms behind the running clock is jitter, not a step back
//   (it would flick the line back and forth at a line change);
// - while the player plays without sound (a source or the plug-in rack still
//   loading, a seek into a part not buffered yet, a lost output device) it
//   waits, instead of running ahead and jumping back. So every start waits for
//   its sound: release(), or reports that move on.

/** A report this little behind the running clock is jitter and kept out. */
export const CLOCK_JITTER_S = .04;
/** After a seek or a pause, reports of the old position may still arrive this long. */
export const CLOCK_SETTLE_MS = 800;
/** "The old position": further than this from where the clock was put. */
const STALE_S = .75;

export interface PlaybackAnchor extends LyricsAnchor {
  /** What this time belongs to: the queue entry's id, or the YouTube web player's song ("" with none). */
  key: string;
  /** `at` on the wall clock (Date.now()): the same in every process on this machine. */
  wall: number;
  /** The player plays but no sound comes yet: `playing` is false and the time stands still. */
  waiting: boolean;
}

export class PlaybackClock implements LyricsClock {
  private current: PlaybackAnchor = { key: "", position: 0, at: 0, wall: 0, playing: false, waiting: false };
  private run = 0;
  private held = false;
  private reported = 0;
  private seekUntil = 0;
  private pauseUntil = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly now = () => performance.now(), private readonly wallNow = () => Date.now()) {}

  anchor(): PlaybackAnchor { return this.current; }

  /** The position now (seconds). */
  position(now = this.now()) {
    const { position, at, playing } = this.current;
    return playing ? position + (now - at) / 1000 : position;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /**
   * A position report (the store's currentTime and playing state) of the entry
   * `key`. `run` counts its starts: the same entry started again is a new run.
   */
  report(key: string, position: number, playing: boolean, run = 0) {
    if (!Number.isFinite(position) || position < 0) position = 0;
    const now = this.now();
    const anchor = this.current;
    if (key !== anchor.key || run !== this.run) {
      // Another entry, or the same one started again: take it as it is.
      this.run = run;
      this.reported = position;
      this.seekUntil = this.pauseUntil = 0;
      this.held = playing;
      return this.set(key, position, playing, now);
    }
    const active = anchor.playing || anchor.waiting;
    const running = this.position(now);
    const seeking = now < this.seekUntil, pausing = now < this.pauseUntil;
    const stale = Math.abs(position - running) > STALE_S;
    const advanced = position - this.reported > CLOCK_JITTER_S;
    this.reported = position;
    if (active && playing) {
      if (seeking && stale) return;
      if (this.held) {
        // Reports that move on have sound, also after a jump elsewhere (the
        // YouTube web player says so in no other way). A single one may only
        // be the place the sound is about to come from.
        if (!advanced || (!stale && position <= running + CLOCK_JITTER_S)) return;
        this.held = false;
      } else if (position <= running && running - position < CLOCK_JITTER_S) return;
      return this.set(key, position, true, now);
    }
    if (active && !playing) {
      // Paused: freeze where the clock was. A report far from it is a real move
      // (a clock that ran on while the song was loading), but not right after a seek.
      this.held = false;
      this.pauseUntil = now + CLOCK_SETTLE_MS;
      return this.set(key, stale && !seeking ? position : running, false, now);
    }
    if (!active && !playing) {
      // The fade-out after a pause plays on a little; 0 is a stop.
      if ((seeking && stale) || (pausing && !stale && position !== 0) || position === anchor.position) return;
      return this.set(key, position, false, now);
    }
    // Resumed: from the report, unless it is still the one from before the seek or the pause.
    if (seeking && stale) position = anchor.position;
    else if (pausing && !stale) position = Math.max(position, anchor.position);
    this.held = true;
    return this.set(key, position, true, now);
  }

  /** The player asked to seek: the clock moves now, before any report. */
  seek(position: number) {
    if (!Number.isFinite(position) || position < 0) return;
    const now = this.now();
    this.seekUntil = now + CLOCK_SETTLE_MS;
    this.pauseUntil = 0;
    this.set(this.current.key, position, this.current.playing || this.current.waiting, now);
  }

  /** The sound stopped (at `position`): the time stands still until release(), or reports that move on. */
  hold(position = this.position()) {
    if (!this.current.playing) return;
    this.held = true;
    this.set(this.current.key, position, true, this.now());
  }

  /** The sound runs (again), at `position`. */
  release(position = this.current.position) {
    if (!this.current.waiting) return;
    this.held = false;
    this.set(this.current.key, position, true, this.now());
  }

  /** `active`: the player plays. The time runs unless the sound is waited for. */
  private set(key: string, position: number, active: boolean, now: number) {
    this.current = { key, position, at: now, wall: this.wallNow(), playing: active && !this.held, waiting: active && this.held };
    for (const listener of [...this.listeners]) listener();
  }
}

/** The clock of the player window. App feeds it (usePlaybackClockFeed). */
export const playbackClock = new PlaybackClock();

type SoundElement = Pick<HTMLMediaElement, "seeking" | "readyState" | "paused" | "currentTime" | "addEventListener" | "removeEventListener">;
/** HTMLMediaElement.HAVE_FUTURE_DATA: there is sound to play from here. */
const HAVE_FUTURE_DATA = 3;
const SOUND_EVENTS = ["seeking", "seeked", "waiting", "playing", "canplay"] as const;

/**
 * Stops the clock while the audio element has nothing to play (loading, a seek
 * into a part not buffered yet), and starts it with the sound.
 */
export function syncClockToSound(element: SoundElement, clock: Pick<PlaybackClock, "hold" | "release"> = playbackClock) {
  if (element.seeking || element.readyState < HAVE_FUTURE_DATA) clock.hold();
  else if (!element.paused) clock.release(element.currentTime);
}

/** Keeps the clock with the audio element's sound while `current` says it holds the song the clock is about. */
export function bindClockToSound(element: SoundElement, current: () => boolean, clock?: Pick<PlaybackClock, "hold" | "release">) {
  const check = () => { if (current()) syncClockToSound(element, clock); };
  for (const event of SOUND_EVENTS) element.addEventListener(event, check);
  return () => { for (const event of SOUND_EVENTS) element.removeEventListener(event, check); };
}
