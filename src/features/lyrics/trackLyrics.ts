import { useEffect, useState } from "react";
import type { Track } from "../../types/audio";
import { parseLrc, type LyricLine } from "../../utils/lrc";
import { isVideoTrack } from "../../utils/videoTrack";

// The lyrics of a queue entry, for the now-playing lyrics and the OBS lyrics
// page (live output) alike: one cache, one request per song.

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
/** Hears of lyrics that became known: one user's retry also helps another (the page, the OBS feed). */
const known = new Set<(key: string, lines: LyricLine[]) => void>();
const remember = (key: string, lines: LyricLine[]) => {
  cache.delete(key);
  cache.set(key, lines);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  for (const heard of [...known]) heard(key, lines);
};
/** Requests on their way: the page and the OBS feed asking at once share one. */
const pending = new Map<string, Promise<LyricLine[]>>();

/** The parsed lines of a key ([] for none); from the cache when known. Never rejects. */
export function fetchTrackLyrics(key: string): Promise<LyricLine[]> {
  if (!key) return Promise.resolve([]);
  const kept = cache.get(key);
  if (kept) return Promise.resolve(kept);
  const running = pending.get(key);
  if (running) return running;
  const request = (async () => {
    let lines: LyricLine[] = [], lasting = false;
    try {
      const answer = await loadLyrics(key);
      lines = answer.lyrics ? parseLrc(answer.lyrics.lrc, answer.lyrics.translated) : [];
      lasting = answer.lasting;
    } catch { lines = []; }
    if (lines.length || lasting) remember(key, lines);
    return lines;
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** The lines of a key, or null while they load (and for no key). */
export function useTrackLyrics(key: string): LyricLine[] | null {
  const [loaded, setLoaded] = useState<{ key: string; lines: LyricLine[] } | null>(() => {
    const kept = key ? cache.get(key) : undefined;
    return kept ? { key, lines: kept } : null;
  });
  useEffect(() => {
    if (!key) return;
    const heard = (name: string, lines: LyricLine[]) => { if (name === key) setLoaded({ key, lines }); };
    known.add(heard);
    const kept = cache.get(key);
    if (kept) heard(key, kept);
    else void fetchTrackLyrics(key).then(lines => { if (known.has(heard)) heard(key, lines); });
    return () => { known.delete(heard); };
  }, [key]);
  return key && loaded?.key === key ? loaded.lines : null;
}
