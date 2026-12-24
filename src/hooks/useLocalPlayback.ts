import { useCallback, useRef } from "react";
import type { Translate } from "../app/appShell";
import { playbackClock, syncClockToSound } from "../app/playbackClock";
import { audioEngine } from "../audio/AudioEngine";
import { awaitsDecodedSource, usePlayerStore } from "../stores/playerStore";
import { useVstRackStore } from "../stores/vstRackStore";
import type { Track } from "../types/audio";
import { isNativeEngineLost, nativeEngineLostNotice, nativeReplyOf } from "../utils/nativeEngineNotice";
import { nextQueueIndex, nextQueueIndexAfterEnd, PlaybackEndLatch } from "../utils/playbackEndLatch";
import { PlaybackExclusion } from "../utils/playbackExclusion";
import { isVideoTrack } from "../utils/videoTrack";

/**
 * The local playback session: which backend holds which play request, and the
 * actions that start, stop, end and fail it. It owns these refs; the hooks
 * that load a source (useLocalPlaybackSource), run its transport
 * (useLocalTransport) and follow its progress (usePlaybackProgress) share
 * them. It has no effects of its own, so its place in App does not matter.
 */
export function useLocalPlayback({ videoActive, playing, setDeviceError, t }: {
  videoActive: boolean; playing: boolean; setDeviceError(message: string): void; t: Translate;
}) {
  const videoTransition = useRef<Promise<unknown>>(Promise.resolve());
  const videoActiveRef = useRef(false);
  videoActiveRef.current = videoActive;
  const previousLocalPlaying = useRef(playing);
  const localStopTransition = useRef<Promise<void>>(Promise.resolve());
  const localBackendGeneration = useRef(0);
  const localRouteSession = useRef("");
  const localNativeReady = useRef(false);
  const localPlaybackEndLatch = useRef(new PlaybackEndLatch());
  const completedLocalPlaybackToken = useRef("");
  // Play request whose source the shared audio element currently holds, and
  // the last one whose failure was already reported.
  const localWebSourceToken = useRef("");
  // Where that source was told to go (a saved position, a seek before its
  // metadata): until it is there it says 0, which is not the position.
  const webSeekTarget = useRef(0);
  const failedLocalPlaybackToken = useRef("");
  // Play request whose native source could not be loaded, and the one whose
  // native host exited under it (Play loads that one again).
  const failedNativeLoadToken = useRef("");
  const nativeEngineLostToken = useRef("");
  // The request whose lost-host notice was shown, and one whose stop waits
  // for a pending choice to settle.
  const nativeEngineLostNoticeToken = useRef("");
  const nativeEngineLostWait = useRef("");
  // Play request whose video could not be opened (Play opens it again).
  const videoOpenFailedToken = useRef("");
  // Playing as the video transport effect last saw it, so Play on a failed
  // video (false -> true) reopens it and nothing else does.
  const previousVideoPlaying = useRef(playing);
  const localTrackTransitionGeneration = useRef(0);
  const playbackBackend = useRef<{ trackId?: string; native: boolean; playbackToken?: string; format?: string; onlineSource?: Track["onlineSource"] }>({ native: false });
  const playbackExclusion = useRef(new PlaybackExclusion());
  const playExclusive = useCallback((native: boolean, routeSessionId = "") => {
    const requested = usePlayerStore.getState();
    const token = `${requested.tracks[requested.currentIndex]?.id}:${requested.localPlayRequest}`;
    const valid = () => {
      const s = usePlayerStore.getState();
      return !videoActiveRef.current && s.playing && !s.onlineMedia?.playing && !s.hasPendingPlay()
        && token === `${s.tracks[s.currentIndex]?.id}:${s.localPlayRequest}`
        && (!native || (localNativeReady.current && routeSessionId === localRouteSession.current));
    };
    return playbackExclusion.current.run(valid, async () => {
      if (usePlayerStore.getState().onlineMedia?.playing) {
        const result = await window.desktop?.browser.mediaAction("pause");
        if (!result?.ok) throw new Error(result?.error || "无法暂停 YouTube");
      }
      if (native) await audioEngine.pause();
      else if (localRouteSession.current) {
        const result = await window.desktop?.nativeAudio.command({type:"pause", routeSource:"local", routeSessionId:localRouteSession.current, routeAction:"release"});
        if (!result?.ok) throw new Error(result?.error || "无法暂停原生输出");
      }
    }, async () => {
      audioEngine.clearOnlineAnalysis();
      if (native) {
        const result = await window.desktop?.nativeAudio.command({type:"play",routeSource:"local",routeSessionId,routeAction:"transport"});
        // {ok:false} (NATIVE_ENGINE_LOST, say) is a failed start; the reply
        // rides along so callers can tell a lost host from other failures.
        if (!result?.ok) throw Object.assign(new Error(result?.error || "原生播放失败"), { nativeReply: result });
        if (valid()) playbackClock.release();
      } else {
        await audioEngine.play();
        if (valid()) syncClockToSound(audioEngine.element);
      }
    });
  }, []);
  const stopLocalSourceForOnline = useCallback(() => {
    playbackExclusion.current.cancel();
    const latest = usePlayerStore.getState();
    const releasingVideo = isVideoTrack(latest.tracks[latest.currentIndex]);
    const routeSessionId = localRouteSession.current;
    // Invalidate pending loads immediately. Render effects may already have
    // cleared readiness; the route session still identifies the native source.
    localBackendGeneration.current++;
    localNativeReady.current = false;
    latest.cancelPendingPlay();
    latest.setPlaying(false);
    const browserPause = audioEngine.pause();
    const transition = localStopTransition.current
      .catch(() => undefined)
      .then(async () => {
        await videoTransition.current.catch(() => undefined);
        const closed = await window.desktop?.video.control("close");
        if (closed && !closed.ok) throw new Error(closed.error || "视频输出无法停止");
        if (releasingVideo) { await browserPause; return; }
        if (latest.uiSettings.hdmiDirectEnabled) await window.desktop?.nativeAudio.command({ type: "direct-close" });
        if (!routeSessionId) { await browserPause; return; }
        const paused = await window.desktop?.nativeAudio.command({
          type: "pause", routeSource: "local", routeSessionId, routeAction: "release"
        });
        if (paused && !paused.ok) throw new Error(paused.error || "本地 VST 播放器无法停止");
        await browserPause;
      });
    localStopTransition.current = transition;
    return transition;
  }, []);

  const nextLocal = useCallback(() => {
    const latest = usePlayerStore.getState();
    const index = nextQueueIndex(latest.tracks.length, latest.currentIndex, latest.shuffle);
    if (index >= 0) void latest.playTrack(index, { navigateToNowPlaying: false, skipMissing: latest.tracks.length });
  }, []);

  const handleLocalEnded = useCallback((expectedToken?: string) => {
    const latest = usePlayerStore.getState();
    const track = latest.tracks[latest.currentIndex];
    if (!track) return;
    const token = `${track.id}:${latest.localPlayRequest}`;
    if (expectedToken && expectedToken !== token) return;
    // A user-selected track being prepared takes precedence over automatic
    // queue advancement. Mark the exhausted source idle without cancelling it.
    if (latest.hasPendingPlay()) {
      latest.setPlaybackObserved(false);
      return;
    }
    if (!localPlaybackEndLatch.current.claim(token)) return;
    if (isVideoTrack(track) && latest.repeat === "one") { void latest.playTrack(latest.currentIndex, { navigateToNowPlaying: false }); return; }

    if (latest.repeat !== "one") {
      // A video queue ends after its last video: looping back would start an
      // unrelated video (or the same film again) that nobody chose.
      const repeat = isVideoTrack(track) ? "off" : latest.repeat;
      const index = nextQueueIndexAfterEnd(latest.tracks.length, latest.currentIndex, latest.shuffle, repeat);
      if (index >= 0) {
        completedLocalPlaybackToken.current = token;
        void latest.playTrack(index, { navigateToNowPlaying: false, skipMissing: latest.tracks.length });
      } else {
        latest.setPlaying(false);
      }
      return;
    }

    void (async () => {
      const replayRouteSession = localRouteSession.current;
      const nativeReplay = playbackBackend.current.trackId === track.id
        && playbackBackend.current.native
        && localNativeReady.current;
      const replayIsCurrent = () => {
        const now = usePlayerStore.getState();
        const currentTrack = now.tracks[now.currentIndex];
        return currentTrack && `${currentTrack.id}:${now.localPlayRequest}` === token
          && !now.hasPendingPlay()
          && (!nativeReplay || (now.playing && localNativeReady.current
            && localRouteSession.current === replayRouteSession
            && playbackBackend.current.native && playbackBackend.current.trackId === track.id));
      };
      try {
        if (nativeReplay) {
          const seek = await window.desktop?.nativeAudio.command({ type: "seek", position: 0 });
          if (!replayIsCurrent()) return;
          if (seek && !seek.ok) throw new Error(seek.error || "原生播放器无法重置单曲循环");
          await playExclusive(true, replayRouteSession);
          if (!replayIsCurrent()) return;
        } else {
          audioEngine.seek(0);
          await playExclusive(false);
          if (!replayIsCurrent()) return;
        }
        playbackClock.seek(0);
        latest.setTiming(0, latest.duration);
      } catch (error) {
        if (!replayIsCurrent()) return;
        if (nativeReplay && isNativeEngineLost(error)) { reportNativeEngineLost(token, error); return; }
        usePlayerStore.getState().setPlaying(false);
        setDeviceError(error instanceof Error ? error.message : "单曲循环重新播放失败");
      } finally {
        localPlaybackEndLatch.current.release(token);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount
  }, []);

  // The Web Audio source of play request `token` failed to load or decode.
  const handleLocalPlaybackError = useCallback((token: string) => {
    const latest = usePlayerStore.getState();
    const track = latest.tracks[latest.currentIndex];
    if (!track || `${track.id}:${latest.localPlayRequest}` !== token || failedLocalPlaybackToken.current === token) return;
    const mediaError = audioEngine.element.error;
    // MEDIA_ERR_ABORTED: loading was stopped on purpose (a newer source).
    if (mediaError?.code === 1) return;
    failedLocalPlaybackToken.current = token;
    // A track the user chose is being prepared: it replaces this source, or
    // reports itself why it cannot. Stopping (setPlaying(false)) would cancel
    // it; only mark this source idle, and leave the report to that choice.
    if (latest.hasPendingPlay()) { latest.setPlaybackObserved(false); return; }
    console.error(`[playback] cannot play ${track.sourcePath || track.name}: MediaError ${mediaError?.code ?? "?"} ${mediaError?.message || ""}`.trim());
    const skipped = latest.skipUnplayableTrack();
    setDeviceError(t(skipped ? "playback.failedSkipped" : "playback.failed", { name: track.name }));
  }, [setDeviceError, t]);
  // play() was rejected. AbortError: a newer load or pause replaced the
  // request. NotSupportedError: the element reports it through "error".
  const handleWebPlayRejection = useCallback((error: unknown) => {
    const name = (error as { name?: unknown } | undefined)?.name;
    if (name === "AbortError" || name === "NotSupportedError") return;
    usePlayerStore.getState().setPlaying(false);
    setDeviceError(error instanceof Error && error.message ? error.message : t("playback.startFailed"));
  }, [setDeviceError, t]);
  // The native host exited under play request `token` and could not be
  // restored (main tries once by itself). Stop instead of showing "playing"
  // without sound, say so once, and let Play load the track on a new host.
  const reportNativeEngineLost = useCallback((token: string, reply?: unknown) => {
    const isCurrent = () => {
      const latest = usePlayerStore.getState();
      const track = latest.tracks[latest.currentIndex];
      return Boolean(track && `${track.id}:${latest.localPlayRequest}` === token);
    };
    if (!isCurrent()) return;
    localNativeReady.current = false;
    useVstRackStore.getState().markNativeUnavailable();
    // Play on this request loads the track again on a new host (transport
    // effect), also when a pending choice below fails and leaves it current.
    nativeEngineLostToken.current = token;
    const stop = () => {
      if (!isCurrent()) return;
      // A track the user just chose is loading: its load starts a new host.
      // If it cannot be prepared (a chosen entry only reports that), this
      // request stays current without a backend: stop it once that settles.
      if (usePlayerStore.getState().hasPendingPlay()) {
        if (nativeEngineLostWait.current === token) return;
        nativeEngineLostWait.current = token;
        const settle = () => {
          if (!isCurrent() || nativeEngineLostToken.current !== token) { nativeEngineLostWait.current = ""; return; }
          if (usePlayerStore.getState().hasPendingPlay()) { window.setTimeout(settle, 250); return; }
          nativeEngineLostWait.current = "";
          stop();
        };
        window.setTimeout(settle, 250);
        return;
      }
      usePlayerStore.getState().setPlaying(false);
      if (nativeEngineLostNoticeToken.current === token) return;
      nativeEngineLostNoticeToken.current = token;
      const rack = useVstRackStore.getState().rack;
      const loss = reply instanceof Error ? nativeReplyOf(reply) : reply as Parameters<typeof nativeEngineLostNotice>[1];
      console.error(`[playback] native host lost: ${loss?.error || (reply instanceof Error ? reply.message : "unknown")}`);
      setDeviceError(nativeEngineLostNotice(t, loss, id => rack.find(item => item.formatSpecificPluginId === id)?.name || id));
    };
    stop();
  }, [setDeviceError, t]);
  // A native play request failed: a lost host is reported as such, anything
  // else stops with its message.
  const handleNativePlayFailure = useCallback((token: string, error: unknown) => {
    if (isNativeEngineLost(error)) { reportNativeEngineLost(token, error); return; }
    const latest = usePlayerStore.getState();
    const track = latest.tracks[latest.currentIndex];
    if (!track || `${track.id}:${latest.localPlayRequest}` !== token) return;
    latest.setPlaying(false);
    setDeviceError(error instanceof Error && error.message ? error.message : t("playback.startFailed"));
  }, [reportNativeEngineLost, setDeviceError, t]);
  // Play on a current entry that was never prepared (awaitsDecodedSource):
  // decode it like a chosen track, keeping its position. When that fails
  // (playTrack reports why) it stops instead of silent "playing".
  const prepareCurrentEntry = useCallback(() => {
    const latest = usePlayerStore.getState();
    const track = latest.tracks[latest.currentIndex];
    if (!track || latest.hasPendingPlay()) return Promise.resolve();
    return latest.playTrack(latest.currentIndex, { navigateToNowPlaying: false, keepPosition: true }).then(() => {
      const now = usePlayerStore.getState();
      const entry = now.tracks[now.currentIndex];
      if (entry?.id === track.id && awaitsDecodedSource(entry) && !now.hasPendingPlay() && now.playing) now.setPlaying(false);
    });
  }, []);

  return {
    videoTransition, videoActiveRef, previousLocalPlaying, localBackendGeneration, localRouteSession, localNativeReady,
    localPlaybackEndLatch, completedLocalPlaybackToken, localWebSourceToken, webSeekTarget, failedLocalPlaybackToken,
    failedNativeLoadToken, nativeEngineLostToken, videoOpenFailedToken, previousVideoPlaying, localTrackTransitionGeneration,
    playbackBackend, playbackExclusion,
    playExclusive, stopLocalSourceForOnline, nextLocal, handleLocalEnded, handleLocalPlaybackError, handleWebPlayRejection,
    reportNativeEngineLost, handleNativePlayFailure, prepareCurrentEntry
  };
}
export type LocalPlayback = ReturnType<typeof useLocalPlayback>;
