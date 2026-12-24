import { useEffect } from "react";
import type { ShellState } from "../app/appShell";
import type { Track } from "../types/audio";
import { prefetchTarget } from "../utils/playbackResources";

/** Keeps the current track's cache files and prepares the predictable next one ahead of time. */
export function usePlaybackPrefetch({ state, current, onlineDirectSource, hdmiDirect }: {
  state: ShellState; current: Track | undefined; onlineDirectSource: boolean; hdmiDirect: boolean;
}) {
  useEffect(() => {
    void window.desktop?.cache?.protect([current?.nativePath, current?.sourcePath].filter((file): file is string => !!file));
  }, [current?.nativePath, current?.sourcePath]);
  useEffect(() => {
    const nextTrack = prefetchTarget(state.tracks, state.currentIndex, state.playing, onlineDirectSource, state.shuffle, state.repeat);
    if (!nextTrack) return;
    // Only the predictable next local song, after playback has settled.
    let cancelled = false;
    let timer = window.setTimeout(async function prepareNext() {
      try {
        const result = await window.desktop?.library.prefetch(nextTrack.sourcePath!, hdmiDirect);
        if (!cancelled && result?.busy) timer = window.setTimeout(prepareNext, 5000);
      } catch { /* Speculation never changes the current playback or its errors. */ }
    }, 5000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [current?.id, state.tracks, state.currentIndex, state.playing, state.shuffle, state.repeat, onlineDirectSource, hdmiDirect]);
}
