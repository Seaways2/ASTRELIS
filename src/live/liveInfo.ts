import type { LyricsAnchor, LyricsClock } from "../features/lyrics/LyricsLines";
import type { LyricLine } from "../utils/lrc";

// What the lyrics and song card pages hear from the player (main checked it:
// electron/liveOutput/liveOutputProtocol.ts). Read defensively all the same.

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const parse = (data: string): unknown => { try { return JSON.parse(data); } catch { return undefined; } };
const string = (value: unknown) => typeof value === "string" ? value : "";
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The pages' accent (#rrggbb), or undefined. */
export function decodeLiveStyle(data: string): string | undefined {
  const value = parse(data);
  return record(value) && typeof value.accent === "string" && /^#[0-9a-f]{6}$/i.test(value.accent) ? value.accent : undefined;
}

export interface LiveTrackEvent {
  /** Names what is playing ("" for nothing). */
  key: string;
  title: string;
  artist: string;
  album: string;
  /** A URL (a music service's https image, or the player's /live/cover/<version>), or null. */
  cover: string | null;
  /** The cover image is on its way from the player. */
  pending: boolean;
}

export function decodeLiveTrack(data: string): LiveTrackEvent | undefined {
  const value = parse(data);
  if (!record(value) || typeof value.key !== "string") return undefined;
  return {
    key: value.key, title: string(value.title), artist: string(value.artist), album: string(value.album),
    cover: typeof value.cover === "string" && value.cover ? value.cover : null,
    pending: value.pending === true
  };
}

export interface LiveLyricsEvent { key: string; lines: LyricLine[] }

/** One song's lyrics ([time, text, translation?] rows), or undefined. */
export function decodeLiveLyrics(data: string): LiveLyricsEvent | undefined {
  const value = parse(data);
  if (!record(value) || typeof value.key !== "string" || !Array.isArray(value.lines)) return undefined;
  const lines: LyricLine[] = [];
  for (const row of value.lines) {
    if (!Array.isArray(row) || !finite(row[0]) || typeof row[1] !== "string") return undefined;
    lines.push(typeof row[2] === "string" && row[2] ? { time: row[0], text: row[1], translation: row[2] } : { time: row[0], text: row[1] });
  }
  return { key: value.key, lines };
}

export interface LiveClockEvent {
  key: string; position: number; at: number; playing: boolean;
  /** The player plays, but its sound is still loading: the time stands still. */
  waiting: boolean;
}

/** The playback clock: `position` seconds at wall-clock `at` (Date.now() ms). */
export function decodeLiveClock(data: string): LiveClockEvent | undefined {
  const value = parse(data);
  if (!record(value) || typeof value.key !== "string" || !finite(value.position) || !finite(value.at) || typeof value.playing !== "boolean") return undefined;
  return { key: value.key, position: Math.max(0, value.position), at: value.at, playing: value.playing, waiting: value.waiting === true };
}

/**
 * The player's playback clock on this page. The player and OBS are on one
 * machine, so Date.now() is the same clock in both: a position taken at wall
 * time `at` is moved to this page's performance.now() and runs on from there.
 */
export class StreamClock {
  private key = "";
  private latest: LyricsAnchor = { position: 0, at: 0, playing: false };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly now = () => performance.now(), private readonly wallNow = () => Date.now()) {}

  /** A clock from the player. An `at` in the future (should not happen) counts as now. */
  set(clock: LiveClockEvent) {
    const age = Math.max(0, this.wallNow() - clock.at);
    this.key = clock.key;
    this.latest = { position: clock.position, at: this.now() - age, playing: clock.playing };
    this.notify();
  }

  /** The player is gone: stop where the clock is. */
  freeze() {
    if (!this.latest.playing) return;
    this.latest = this.stopped(this.latest);
    this.notify();
  }

  /**
   * The clock of one song's lyrics. When the player goes on to another song it
   * stops where it was, so lyrics fading out never jump to the new song's time.
   */
  song(key: string): LyricsClock {
    let held: LyricsAnchor = { position: 0, at: 0, playing: false };
    return {
      anchor: () => {
        if (this.key === key) held = this.latest;
        else if (held.playing) held = this.stopped(held);
        return held;
      },
      subscribe: listener => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      }
    };
  }

  private stopped({ position, at }: LyricsAnchor): LyricsAnchor {
    const now = this.now();
    return { position: position + (now - at) / 1000, at: now, playing: false };
  }

  private notify() { for (const listener of [...this.listeners]) listener(); }
}
