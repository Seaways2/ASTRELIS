import { useEffect } from "react";
import { usePlayerStore } from "../stores/playerStore";
import { playbackClock } from "./playbackClock";

type PlayerState = ReturnType<typeof usePlayerStore.getState>;

/** Names what is playing: the queue entry's id, or the YouTube web player's song while it is the session ("" for nothing). */
export const playingKeyOf = (state: Pick<PlayerState, "tracks" | "currentIndex" | "onlineMedia">, online: boolean) => online
  ? `yt:${state.onlineMedia?.trackId || state.onlineMedia?.title || ""}`
  : state.tracks[state.currentIndex]?.id || "";

/**
 * Feeds the playback clock (app/playbackClock) from the store: the local
 * position and play state, or the YouTube web player's while it is the
 * session. The song is read with the position, so a song change reaches the
 * clock as one step (never the old song at 0).
 */
export function usePlaybackClockFeed(online: boolean) {
  useEffect(() => {
    const read = (state: PlayerState) => online
      ? { key: playingKeyOf(state, true), run: 0, position: state.onlineMedia?.currentTime ?? 0, playing: Boolean(state.onlineMedia?.playing) }
      : { key: playingKeyOf(state, false), run: state.localPlayRequest, position: state.currentTime, playing: state.playing };
    const report = (next: ReturnType<typeof read>) => playbackClock.report(next.key, next.position, next.playing, next.run);
    report(read(usePlayerStore.getState()));
    return usePlayerStore.subscribe((state, previous) => {
      const next = read(state), last = read(previous);
      if (next.position === last.position && next.playing === last.playing && next.key === last.key && next.run === last.run) return;
      report(next);
    });
  }, [online]);
}
