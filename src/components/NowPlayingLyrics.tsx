import { memo, useEffect, useState } from "react";
import { MicVocal } from "lucide-react";
import { useI18n } from "../i18n";
import { useNowPlayingStore } from "../stores/nowPlayingStore";
import type { Track } from "../types/audio";
import { playbackClock } from "../app/playbackClock";
import { LyricsLines } from "../features/lyrics/LyricsLines";
import { lyricsKeyOf, useTrackLyrics } from "../features/lyrics/trackLyrics";


/** How long "no lyrics" stays after a track without them starts. */
const EMPTY_HINT_MS = 4000;

/**
 * Synced lyrics over the bottom of the visualizer, following the player's
 * playback clock (the same clock the OBS lyrics page follows). The lyrics come
 * from the online source or the local file (features/lyrics/trackLyrics).
 */
export const NowPlayingLyrics = memo(function NowPlayingLyrics({ track }: { track?: Track }) {
  const { t } = useI18n();
  const enabled = useNowPlayingStore(store => store.settings.showLyrics);
  const key = enabled ? lyricsKeyOf(track) : "";
  const lines = useTrackLyrics(key);
  const [hintKey, setHintKey] = useState("");

  // "No lyrics" shows briefly, then the area stays empty.
  useEffect(() => {
    if (!lines || lines.length) return;
    setHintKey(key);
    const timer = window.setTimeout(() => setHintKey(""), EMPTY_HINT_MS);
    return () => clearTimeout(timer);
  }, [lines, key]);

  if (!key) return null;
  if (!lines) return null;
  if (!lines.length) return hintKey === key ? <div className="np-lyrics np-lyrics-empty" aria-hidden="true">{t("nowplaying.lyrics.none")}</div> : null;
  return <div className="np-lyrics" aria-hidden="true"><LyricsLines lines={lines} clock={playbackClock} /></div>;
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
