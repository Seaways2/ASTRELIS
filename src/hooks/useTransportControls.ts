import { useRef, useState, type MutableRefObject } from "react";
import type { VideoState } from "../../electron/videoPlayer";
import type { ShellState } from "../app/appShell";
import { playbackClock } from "../app/playbackClock";
import { audioEngine } from "../audio/AudioEngine";
import { usePlayerStore } from "../stores/playerStore";
import type { Track } from "../types/audio";
import type { LocalPlayback } from "./useLocalPlayback";
import { usePlaybackShortcuts } from "./usePlaybackShortcuts";

/** The player bar's actions (and their shortcuts) for whichever source it controls: online page, video or local track. */
export function useTransportControls({
  state, current, playback, onlineSession, onlinePlaying, onlinePlaybackSession, nativePlayback, hdmiDirect,
  videoActive, videoState, videoDirect, displayDuration, lastAudibleVolume, setVisualStopped, setDeviceError
}: {
  state: ShellState; current: Track | undefined; playback: LocalPlayback;
  onlineSession: boolean; onlinePlaying: boolean; onlinePlaybackSession: boolean; nativePlayback: boolean; hdmiDirect: boolean;
  videoActive: boolean; videoState?: VideoState; videoDirect: boolean; displayDuration: number; lastAudibleVolume: MutableRefObject<number>;
  setVisualStopped(stopped: boolean): void; setDeviceError(message: string): void;
}) {
  const { localNativeReady, localWebSourceToken, webSeekTarget, stopLocalSourceForOnline, nextLocal } = playback;
  const onlineTransportPending = useRef(false);
  const [visualSeek,setVisualSeek] = useState(0);

  // The lyrics (here and in OBS) move with a seek at once, not at the backend's next
  // position report. Without a loaded source nothing seeks, and they stay too (false).
  const seekClock = (time: number) => {
    const ready = onlinePlaybackSession || (nativePlayback ? localNativeReady.current
      : localWebSourceToken.current === `${current?.id}:${state.localPlayRequest}`);
    if (ready) playbackClock.seek(time);
    return ready;
  };

  const previousLocal = () => {
    if (!state.tracks.length) return;
    if (usePlayerStore.getState().currentTime > 3) {
      seekClock(0);
      if (nativePlayback) void window.desktop?.nativeAudio.command({ type: "seek", position: 0 });
      else { webSeekTarget.current = 0; state.setTiming(0, state.duration); audioEngine.seek(0); }
      return;
    }
    void state.playTrack((state.currentIndex - 1 + state.tracks.length) % state.tracks.length, { navigateToNowPlaying: false });
  };

  const onlineAction = async (action: "toggle" | "stop" | "previous" | "next" | "seek" | "shuffle" | "repeat", value?: number) => {
    if (onlineTransportPending.current) return;
    if (action === "toggle") {
      onlineTransportPending.current = true;
      try {
        if (state.onlineMedia?.playing) {
          // Transport commands must take effect immediately. Waiting for a page
          // volume fade made every VST-backed pause feel hundreds of ms late.
          const paused = await window.desktop?.browser.mediaAction("pause");
          if (paused && !paused.ok) setDeviceError(paused.error || "YouTube 暂停失败");
          return;
        }

        // Moving from a local VST source to YouTube is a single transaction:
        // silence both local backends first, then start the browser source.
        await stopLocalSourceForOnline();
        const started = await window.desktop?.browser.mediaAction("play", value);
        if (started && !started.ok) { setDeviceError(started.error || "YouTube 播放失败"); return; }
        return;
      } catch (error) {
        setDeviceError(error instanceof Error ? error.message : "声源切换失败");
        return;
      } finally {
        onlineTransportPending.current = false;
      }
    }
    const result = await window.desktop?.browser.mediaAction(action, value);
    if (result && !result.ok) setDeviceError(result.error || "在线媒体控制失败");
  };
  const next = () => onlineSession ? void onlineAction("next") : nextLocal();
  const previous = () => onlineSession ? void onlineAction("previous") : previousLocal();
  const togglePlayback = () => onlineSession ? void onlineAction("toggle") : state.setPlaying(!state.playing);
  const stopPlayback = () => {
    if (videoActive && !onlineSession) { state.setPlaying(false); void window.desktop?.video.control("pause").then(() => window.desktop?.video.control("seek", 0)); return; }
    if (onlineSession) {
      if (onlinePlaying) void onlineAction("toggle");
      if (onlinePlaying || !state.playing) return;
    }
    audioEngine.resetAnalysis();
    setVisualStopped(true);
    state.setPlaying(false);
    // Said outright: right after a seek a report of 0 could pass for an old position.
    playbackClock.seek(0);
    state.setTiming(0, state.duration);
    if (nativePlayback) {
      void window.desktop?.nativeAudio.command({ type: "pause" });
      void window.desktop?.nativeAudio.command({ type: "seek", position: 0 });
    } else { webSeekTarget.current = 0; audioEngine.stop(); }
  };
  const seek = (time: number) => {
    setVisualSeek(value => value + 1);
    // The player bar may control the paused YouTube page while a local song plays on.
    const ready = onlineSession === onlinePlaybackSession && seekClock(time);
    if (ready && !onlineSession && !nativePlayback) {
      // The element reports the new position only once it has data there; Play may come before.
      webSeekTarget.current = time;
      state.setTiming(time, state.duration);
    }
    return videoActive && !onlineSession ? void window.desktop?.video.control("seek", time) : onlineSession ? void onlineAction("seek", time) : nativePlayback ? void window.desktop?.nativeAudio.command({ type: "seek", position: time }) : audioEngine.seek(time);
  };
  usePlaybackShortcuts({
    enabled: Boolean(current) && !onlineSession && state.activePage === "nowPlaying" && !(videoActive && videoState?.standalone),
    video: videoActive, direct: videoActive ? videoDirect : hdmiDirect,
    mediaKey: `${current?.id}:${state.localPlayRequest}`, duration: displayDuration, seek,
    restoreVolume: () => lastAudibleVolume.current
  });
  const toggleShuffle = () => onlineSession ? void onlineAction("shuffle") : state.setShuffle(!state.shuffle);
  const toggleRepeat = () => onlineSession ? void onlineAction("repeat") : state.cycleRepeat();

  return { visualSeek, onlineAction, next, previous, togglePlayback, stopPlayback, seek, toggleShuffle, toggleRepeat };
}
export type TransportControls = ReturnType<typeof useTransportControls>;
