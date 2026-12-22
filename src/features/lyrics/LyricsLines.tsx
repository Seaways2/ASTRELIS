import { memo, useLayoutEffect, useRef, useState } from "react";
import { lyricIndexAt, type LyricLine } from "../../utils/lrc";

// The scrolling lyric lines, shared by the now-playing lyrics (the player's
// playback clock) and the OBS lyrics page (the clock streamed from the
// player). Both follow the same clock with the same timer, so they change
// line together. No store, no i18n: the OBS page has neither.

/** A playback position: `position` seconds at `at` (performance.now() of this page); it runs on while playing. */
export interface LyricsAnchor { position: number; at: number; playing: boolean }

/** Where the lines read the time; listeners hear every new anchor (a report, a seek, a pause). */
export interface LyricsClock {
  anchor(): LyricsAnchor;
  subscribe(listener: () => void): () => void;
}

/** The position an anchor gives now (seconds). */
export function anchorTime(anchor: LyricsAnchor, now = performance.now()) {
  return anchor.playing ? anchor.position + (now - anchor.at) / 1000 : anchor.position;
}

/** The latest a scheduled check waits: it also catches drift between position reports. */
const MAX_WAIT_MS = 1000;

/**
 * Moves the list so `index` sits in the middle of the box. `instant` skips the
 * scroll transition (a first placement, a seek or a resize would otherwise sweep
 * through every line in between).
 */
export function centreLine(box: HTMLElement, ol: HTMLElement, index: number, instant: boolean) {
  const line = ol.children[Math.max(0, index)] as HTMLElement | undefined;
  if (!line) return;
  const offset = box.clientHeight / 2 - (line.offsetTop + line.offsetHeight / 2);
  const transform = `translate3d(0, ${Math.round(offset)}px, 0)`;
  if (!instant) { ol.style.transform = transform; return; }
  ol.style.transition = "none";
  ol.style.transform = transform;
  ol.getBoundingClientRect(); // commit the jump before the transition comes back
  ol.style.transition = "";
}

/**
 * The current line in the accent colour, its neighbours fading above and
 * below, scrolled smoothly on each change. React renders only when the line
 * changes; between anchors the time is extrapolated and one timer waits for
 * the next line.
 */
export const LyricsLines = memo(function LyricsLines({ lines, clock }: { lines: readonly LyricLine[]; clock: LyricsClock }) {
  const [index, setIndex] = useState(-1);
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);

  // Follow the clock. A layout effect, so the starting line is set before the
  // first paint: opening the page mid-song shows that line at once.
  const indexRef = useRef(-1);
  useLayoutEffect(() => {
    indexRef.current = -1;
    setIndex(-1);
    if (!lines.length) return;
    let timer = 0;
    const update = () => {
      clearTimeout(timer);
      const anchor = clock.anchor();
      const time = anchorTime(anchor);
      const next = lyricIndexAt(lines, time);
      if (next !== indexRef.current) { indexRef.current = next; setIndex(next); }
      const upcoming = lines[next + 1];
      if (anchor.playing && upcoming) timer = window.setTimeout(update, Math.max(16, Math.min(MAX_WAIT_MS, (upcoming.time - time) * 1000 + 10)));
    };
    const unsubscribe = clock.subscribe(update);
    update();
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [lines, clock]);

  // Centre the current line (before the first one, the first line waits in the middle).
  // A step of a line or two scrolls; the first placement of a list and a seek jump.
  const centred = useRef<{ ol: HTMLOListElement | null; lines: readonly LyricLine[] | null; index: number }>({ ol: null, lines: null, index: -1 });
  useLayoutEffect(() => {
    const box = viewport.current, ol = list.current;
    if (!box || !ol) return;
    // The follow effect has just picked a newer line; its render centres that one.
    if (index !== indexRef.current) return;
    const last = centred.current;
    const instant = last.ol !== ol || last.lines !== lines || Math.abs(index - last.index) > 2;
    centred.current = { ol, lines, index };
    centreLine(box, ol, index, instant);
  }, [index, lines]);

  // The font size and width follow the window (immersive, fullscreen, the meters
  // folding away, the OBS source's size), which moves every line: re-centre when
  // the box or list resizes.
  useLayoutEffect(() => {
    const box = viewport.current, ol = list.current;
    if (!box || !ol || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => centreLine(box, ol, centred.current.index, true));
    observer.observe(box);
    observer.observe(ol);
    return () => observer.disconnect();
  }, [lines]);

  return <div className="np-lyrics-viewport" ref={viewport}>
    <ol className="np-lyrics-lines" ref={list}>
      {lines.map((line, position) => <li key={position} className={`${position === index ? "current" : ""} ${line.text ? "" : "blank"}`}>
        <span>{line.text}</span>{line.translation ? <small>{line.translation}</small> : null}
      </li>)}
    </ol>
  </div>;
});
