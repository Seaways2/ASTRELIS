import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MicVocal } from "lucide-react";
import { useI18n } from "../i18n";
import { usePlayerStore } from "../stores/playerStore";
import { useNowPlayingStore } from "../stores/nowPlayingStore";
import type { Track } from "../types/audio";
import { lyricIndexAt, parseLrc, type LyricLine } from "../utils/lrc";
import { isVideoTrack } from "../utils/videoTrack";

/**
 * Where a queue entry's lyrics come from, as a key: "online:<provider>:<id>"
 * for an online source, "local:<path>" for a local audio file, "" for none
 * (videos, missing files, the YouTube web player).
 */
export function lyricsKeyOf(track: Track | undefined) {
  if (!track || isVideoTrack(track) || track.missing) return "";
  const online = track.onlineSource;
  if (online) return `online:${online.provider}:${online.id}`;
  const file = track.sourcePath || track.nativePath;
  return file ? `local:${file}` : "";
}

/** Online errors that will not change on a retry; anything else (network, login, rate limit, disabled source) may. */
const LASTING_ONLINE_ERRORS: ReadonlySet<string> = new Set(["UNSUPPORTED", "INVALID_INPUT"]);

/**
 * Fetches the lyrics a key names: the online source's lyrics API or the main
 * process (sidecar .lrc, tags). `lasting` says whether a miss is a real answer
 * ("this song has none") that may be remembered, rather than a failure.
 */
async function loadLyrics(key: string): Promise<{ lyrics: { lrc: string; translated?: string } | null; lasting: boolean }> {
  if (key.startsWith("online:")) {
    const rest = key.slice("online:".length);
    const split = rest.indexOf(":");
    if (split <= 0) return { lyrics: null, lasting: true };
    const result = await window.desktop?.onlineSources?.lyrics(rest.slice(0, split) as OnlineProviderId, rest.slice(split + 1));
    if (!result) return { lyrics: null, lasting: false };
    if (!result.ok) return { lyrics: null, lasting: LASTING_ONLINE_ERRORS.has(result.error) };
    return { lyrics: result.lyrics?.lrc ? result.lyrics : null, lasting: true };
  }
  if (key.startsWith("local:")) {
    // A local miss is never remembered: an .lrc may be added beside the file.
    const result = await window.desktop?.library?.lyrics?.(key.slice("local:".length));
    return { lyrics: result?.ok && result.lyrics?.lrc ? { lrc: result.lyrics.lrc } : null, lasting: false };
  }
  return { lyrics: null, lasting: false };
}

// Parsed lyrics of recent tracks, so leaving and reopening the page does not ask again.
// An online song the source answered "no lyrics" for is kept too; a failed request
// (timeout, network, not signed in yet) and a local miss are asked again next time.
const CACHE_LIMIT = 40;
const cache = new Map<string, LyricLine[]>();
const remember = (key: string, lines: LyricLine[]) => {
  cache.delete(key);
  cache.set(key, lines);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
};

/**
 * Moves the list so `index` sits in the middle of the box. `instant` skips the
 * scroll transition (a first placement, a seek or a resize would otherwise sweep
 * through every line in between).
 */
function centreLine(box: HTMLElement, ol: HTMLElement, index: number, instant: boolean) {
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

/** How long "no lyrics" stays after a track without them starts. */
const EMPTY_HINT_MS = 4000;
/** The latest a scheduled check waits: it also catches drift between position reports. */
const MAX_WAIT_MS = 1000;

/**
 * Synced lyrics over the bottom of the visualizer: the current line in the
 * accent colour, its neighbours fading above and below, scrolled smoothly on
 * each change. React renders only when the line changes; between position
 * reports the time is extrapolated and one timer waits for the next line.
 */
export const NowPlayingLyrics = memo(function NowPlayingLyrics({ track }: { track?: Track }) {
  const { t } = useI18n();
  const enabled = useNowPlayingStore(store => store.settings.showLyrics);
  const key = enabled ? lyricsKeyOf(track) : "";
  const [loaded, setLoaded] = useState<{ key: string; lines: LyricLine[] } | null>(null);
  const [hintKey, setHintKey] = useState("");
  const [index, setIndex] = useState(-1);
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);

  // Load (or reuse) the lyrics of the shown track.
  useEffect(() => {
    if (!key) return;
    const known = cache.get(key);
    if (known) { setLoaded({ key, lines: known }); return; }
    let cancelled = false;
    void (async () => {
      let lines: LyricLine[] = [], lasting = false;
      try {
        const answer = await loadLyrics(key);
        lines = answer.lyrics ? parseLrc(answer.lyrics.lrc, answer.lyrics.translated) : [];
        lasting = answer.lasting;
      } catch { lines = []; }
      if (cancelled) return;
      if (lines.length || lasting) remember(key, lines);
      setLoaded({ key, lines });
    })();
    return () => { cancelled = true; };
  }, [key]);

  const lines = loaded?.key === key ? loaded.lines : null;

  // "No lyrics" shows briefly, then the area stays empty.
  useEffect(() => {
    if (!lines || lines.length) return;
    setHintKey(key);
    const timer = window.setTimeout(() => setHintKey(""), EMPTY_HINT_MS);
    return () => clearTimeout(timer);
  }, [lines, key]);

  // Follow the playback position. A layout effect, so the starting line is set
  // before the first paint: opening the page mid-song shows that line at once.
  const indexRef = useRef(-1);
  useLayoutEffect(() => {
    indexRef.current = -1;
    setIndex(-1);
    if (!lines?.length) return;
    const initial = usePlayerStore.getState();
    let anchor = { time: initial.currentTime, at: performance.now(), playing: initial.playing };
    let timer = 0;
    const update = () => {
      clearTimeout(timer);
      const time = anchor.playing ? anchor.time + (performance.now() - anchor.at) / 1000 : anchor.time;
      const next = lyricIndexAt(lines, time);
      if (next !== indexRef.current) { indexRef.current = next; setIndex(next); }
      const upcoming = lines[next + 1];
      if (anchor.playing && upcoming) timer = window.setTimeout(update, Math.max(16, Math.min(MAX_WAIT_MS, (upcoming.time - time) * 1000 + 10)));
    };
    const unsubscribe = usePlayerStore.subscribe((state, previous) => {
      if (state.currentTime === previous.currentTime && state.playing === previous.playing) return;
      anchor = { time: state.currentTime, at: performance.now(), playing: state.playing };
      update();
    });
    update();
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [lines]);

  // Centre the current line (before the first one, the first line waits in the middle).
  // A step of a line or two scrolls; the first placement of a list and a seek jump.
  const centred = useRef<{ ol: HTMLOListElement | null; lines: LyricLine[] | null; index: number }>({ ol: null, lines: null, index: -1 });
  useLayoutEffect(() => {
    const box = viewport.current, ol = list.current;
    if (!box || !ol || !lines) return;
    // The follow effect has just picked a newer line; its render centres that one.
    if (index !== indexRef.current) return;
    const last = centred.current;
    const instant = last.ol !== ol || last.lines !== lines || Math.abs(index - last.index) > 2;
    centred.current = { ol, lines, index };
    centreLine(box, ol, index, instant);
  }, [index, lines]);

  // The font size and width follow the window (immersive, fullscreen, the meters
  // folding away), which moves every line: re-centre when the box or list resizes.
  useLayoutEffect(() => {
    const box = viewport.current, ol = list.current;
    if (!box || !ol || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => centreLine(box, ol, centred.current.index, true));
    observer.observe(box);
    observer.observe(ol);
    return () => observer.disconnect();
  }, [lines]);

  if (!key) return null;
  if (!lines) return null;
  if (!lines.length) return hintKey === key ? <div className="np-lyrics np-lyrics-empty" aria-hidden="true">{t("nowplaying.lyrics.none")}</div> : null;
  return <div className="np-lyrics" aria-hidden="true">
    <div className="np-lyrics-viewport" ref={viewport}>
      <ol className="np-lyrics-lines" ref={list}>
        {lines.map((line, position) => <li key={position} className={`${position === index ? "current" : ""} ${line.text ? "" : "blank"}`}>
          <span>{line.text}</span>{line.translation ? <small>{line.translation}</small> : null}
        </li>)}
      </ol>
    </div>
  </div>;
});

/** The lyrics switch (remembered): in the now-playing head, and among the immersive controls. */
export function LyricsToggle({ hidden = false, className = "visual-tune-toggle" }: { hidden?: boolean; className?: string }) {
  const { t } = useI18n();
  const shown = useNowPlayingStore(store => store.settings.showLyrics);
  const update = useNowPlayingStore(store => store.update);
  const label = t(shown ? "nowplaying.lyrics.hide" : "nowplaying.lyrics.show");
  return <button type="button" style={hidden ? { display: "none" } : undefined} className={`${className} lyrics-toggle ${shown ? "active" : ""}`}
    title={label} aria-label={label} aria-pressed={shown} onClick={() => update({ showLyrics: !shown })}><MicVocal /></button>;
}
