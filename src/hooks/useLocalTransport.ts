import { useEffect } from "react";
import type { VideoState } from "../../electron/videoPlayer";
import type { ShellState, Translate } from "../app/appShell";
import { audioEngine } from "../audio/AudioEngine";
import { onlineRackDemoNeedsPrepare } from "../features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import { awaitsDecodedSource, usePlayerStore } from "../stores/playerStore";
import type { Track } from "../types/audio";
import type { LocalPlayback } from "./useLocalPlayback";

/** Applies play and pause to the backend that holds the current entry (useLocalPlaybackSource loads it). */
export function useLocalTransport({ state, current, playback, videoActive, videoState, videoPreparing, nativePlayback, setDeviceError, t }: {
  state: ShellState; current: Track | undefined; playback: LocalPlayback;
  videoActive: boolean; videoState?: VideoState; videoPreparing: string; nativePlayback: boolean;
  setDeviceError(message: string): void; t: Translate;
}) {
  const {
    previousLocalPlaying, localBackendGeneration, localRouteSession, localNativeReady, localPlaybackEndLatch, localWebSourceToken,
    failedLocalPlaybackToken, failedNativeLoadToken, nativeEngineLostToken, videoOpenFailedToken, previousVideoPlaying,
    localTrackTransitionGeneration, playExclusive, handleWebPlayRejection, handleNativePlayFailure, prepareCurrentEntry
  } = playback;
  useEffect(() => {
    if (!current) return;
    if (videoActive) {
      previousLocalPlaying.current = false;
      const startedVideo = state.playing && !previousVideoPlaying.current;
      previousVideoPlaying.current = state.playing;
      const token = `${current.id}:${state.localPlayRequest}`;
      if (!videoPreparing && videoState?.ready && videoState.playbackToken === token)
        void window.desktop?.video.control(state.playing ? "play" : "pause");
      // Play after this request failed (it could not be opened, or the player
      // reported a load/decode error) opens it again instead of showing
      // "running" with nothing playing. This effect is always mounted, so Play
      // from the footer or a media key works on every page, not only where
      // VideoView shows the failure.
      const openFailed = videoOpenFailedToken.current === token;
      const playerFailed = Boolean(videoState?.error) && !videoState?.ready && videoState?.playbackToken === token;
      if (state.playing && !videoPreparing && (openFailed || playerFailed) && !state.hasPendingPlay()) {
        if (startedVideo) {
          videoOpenFailedToken.current = "";
          // A new request for the same entry that keeps its position: choosing
          // it again (playTrack) would start from the top and drop the bookmark.
          state.reloadCurrentTrack();
        } else state.setPlaying(false);
      }
      return;
    }
    if (state.onlineMedia?.playing) {
      previousLocalPlaying.current = false;
      return;
    }
    const startedLocal = state.playing && !previousLocalPlaying.current;
    if (startedLocal && state.onlineMedia?.playing) {
      // Keep the browser and both local playback backends mutually exclusive.
      void window.desktop?.browser.mediaAction("pause");
    }
    if (startedLocal && nativePlayback) {
      // Native visualization comes directly from JUCE's post-VST buffer and
      // does not depend on a Windows loopback endpoint.
      audioEngine.clearOnlineAnalysis();
      audioEngine.useNativeAnalysis();
    } else if (startedLocal) {
      audioEngine.clearOnlineAnalysis();
      audioEngine.useLocalAnalysis();
    }
    // Starting again after the queue ended is a new run of the same request:
    // its completion must be able to stop (or advance) playback once more.
    const playToken = `${current.id}:${state.localPlayRequest}`;
    const timing = usePlayerStore.getState();
    // A native reader that played to the end stays there; Play after the
    // queue ended starts the track again instead of silent "playing".
    const nativeRewind = startedLocal && nativePlayback && localNativeReady.current
      && timing.duration > 0 && timing.currentTime >= timing.duration - .05;
    // Rewinding releases the latch only after the seek: a status reply that
    // was requested before it still reports the end and would stop again.
    if (startedLocal && !nativeRewind) localPlaybackEndLatch.current.release(playToken);
    if (localTrackTransitionGeneration.current === localBackendGeneration.current) {
      previousLocalPlaying.current = state.playing;
      return;
    }
    if (nativePlayback) {
      // Loading owns the initial play decision. Transport effects may only
      // address a backend that has completed enable/rack/load successfully.
      if (localNativeReady.current) {
        if (state.playing) {
          const routeSessionId = localRouteSession.current;
          void (async () => {
            if (nativeRewind) {
              await window.desktop?.nativeAudio.command({ type: "seek", position: 0 });
              localPlaybackEndLatch.current.release(playToken);
            }
            await playExclusive(true, routeSessionId);
          })().catch(error => handleNativePlayFailure(playToken, error));
        }
        else void window.desktop?.nativeAudio.command({type:"pause",routeSource:"local",routeSessionId:localRouteSession.current,routeAction:"transport"});
      } else if (startedLocal && !usePlayerStore.getState().hasPendingPlay()) {
        // No backend holds this request's source, so Play alone would show
        // "playing" without sound. A host that exited is replaced by loading
        // the track again from where it stopped; a source that could not be
        // loaded is reported again.
        if (nativeEngineLostToken.current === playToken) usePlayerStore.getState().reloadCurrentTrack();
        else if (failedNativeLoadToken.current === playToken) {
          state.setPlaying(false);
          setDeviceError(t("playback.failed", { name: current.name }));
        }
      }
      previousLocalPlaying.current = state.playing;
      return;
    }
    if (state.playing) {
      // Like Native: the load chain starts a source it is loading. Playing the
      // element before then would replay the previous (or a cleared) track.
      // An entry that was never prepared has no source yet: prepare it.
      if (onlineRackDemoNeedsPrepare(current, state.uiSettings)) void prepareCurrentEntry(); // ONLINE-RACK-DEMO: download + decode first
      else if (awaitsDecodedSource(current)) void prepareCurrentEntry();
      else if (localWebSourceToken.current === playToken) {
        // A source that failed to load cannot start (play() rejects without a
        // new "error" event): Play reports it again instead of silent "playing".
        if (failedLocalPlaybackToken.current !== playToken) playExclusive(false).catch(handleWebPlayRejection);
        else if (!usePlayerStore.getState().hasPendingPlay()) {
          state.setPlaying(false);
          setDeviceError(t("playback.failed", { name: current.name }));
        }
      }
    } else audioEngine.pause();
    previousLocalPlaying.current = state.playing;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [state.playing, nativePlayback, state.onlineMedia?.playing, videoActive, videoState?.ready, videoPreparing]);
}
