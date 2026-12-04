/**
 * LRC lyrics: parsing and finding the line for a playback position.
 * Pure functions, shared by the now-playing lyrics and their tests.
 */

export interface LyricLine {
  /** Start, in seconds of the track, after the file's [offset:]. */
  time: number;
  text: string;
  /** The translated line (a separate translated LRC, or a second line at the same time). */
  translation?: string;
}

/** Far more than any song has; a damaged file stops here. */
export const MAX_LYRIC_LINES = 2000;
const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_TAG = /^\s*\[offset:\s*([+-]?\d+)\s*\]/im;
/** Word timing of "enhanced" LRC (<mm:ss.xx>) is not shown. */
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;
/** Two times this close are the same line. */
const SAME_TIME = .02;

const fraction = (digits: string | undefined) => digits ? Number(digits) / 10 ** digits.length : 0;

function timedEntries(lrc: string) {
  // [offset:+500] shows the lyrics 0.5 s sooner.
  const offset = Number(lrc.match(OFFSET_TAG)?.[1] || 0) / 1000;
  const entries: Array<{ time: number; text: string; order: number }> = [];
  let order = 0;
  for (const raw of lrc.split(/\r\n|\r|\n/)) {
    TIME_TAG.lastIndex = 0;
    const times: number[] = [];
    let match: RegExpExecArray | null;
    let end = 0;
    // Only the tags at the start of the line ([00:12.00][00:45.00]text).
    while ((match = TIME_TAG.exec(raw)) && match.index === end) {
      const seconds = Number(match[1]) * 60 + Number(match[2]) + fraction(match[3]);
      if (Number.isFinite(seconds)) times.push(Math.max(0, seconds - offset));
      end = TIME_TAG.lastIndex;
    }
    if (!times.length) continue;
    const text = raw.slice(end).replace(WORD_TAG, "").trim();
    for (const time of times) entries.push({ time, text, order: order++ });
    if (entries.length >= MAX_LYRIC_LINES * 2) break;
  }
  // Stable: lines at the same time keep their order in the file.
  return entries.sort((a, b) => a.time - b.time || a.order - b.order);
}

/**
 * Lines of an LRC text, in time order. A line that shares its time with the
 * one before is that line's translation (bilingual files), unless a separate
 * translated LRC is given, whose lines are matched by time.
 */
export function parseLrc(lrc: string, translated?: string): LyricLine[] {
  if (typeof lrc !== "string" || !lrc) return [];
  const lines: LyricLine[] = [];
  for (const entry of timedEntries(lrc)) {
    const previous = lines[lines.length - 1];
    if (previous && Math.abs(entry.time - previous.time) < SAME_TIME && previous.text && entry.text && !translated) {
      if (!previous.translation) previous.translation = entry.text;
      continue;
    }
    lines.push({ time: entry.time, text: entry.text });
    if (lines.length >= MAX_LYRIC_LINES) break;
  }
  if (typeof translated === "string" && translated) {
    const extra = timedEntries(translated).filter(entry => entry.text);
    let cursor = 0;
    for (const line of lines) {
      while (cursor < extra.length && extra[cursor].time < line.time - SAME_TIME) cursor++;
      if (cursor < extra.length && Math.abs(extra[cursor].time - line.time) < SAME_TIME && line.text && extra[cursor].text !== line.text)
        line.translation = extra[cursor].text;
    }
  }
  // A file of only blank timed lines has nothing to show.
  return lines.some(line => line.text) ? lines : [];
}

/** Index of the line playing at `time` (the last one started), or -1 before the first. */
export function lyricIndexAt(lines: readonly LyricLine[], time: number) {
  if (!lines.length || !Number.isFinite(time) || time < lines[0].time) return -1;
  let low = 0, high = lines.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lines[middle].time <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}
