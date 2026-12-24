import { useEffect } from "react";
import type { VideoState } from "../../electron/videoPlayer";
import { waitForAudioTransition, type ShellState, type Translate } from "../app/appShell";
import { playbackClock } from "../app/playbackClock";
import { audioEngine } from "../audio/AudioEngine";
import { ONLINE_RACK_DEMO_FALLBACK, markOnlineRackDemoFallback, onlineRackDemoNeedsPrepare, onlineRackDemoReady, withoutOnlineRackDemo } from "../features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import { awaitsDecodedSource, usePlayerStore } from "../stores/playerStore";
import { toNativeRackPayload, useVstRackStore } from "../stores/vstRackStore";
import type { Track } from "../types/audio";
import { isNativeEngineLost } from "../utils/nativeEngineNotice";
import { isOnlineStreamTrack } from "../utils/onlineTrack";
import type { LocalPlayback } from "./useLocalPlayback";

/** Loads the current entry into its backend (video, native host or Web Audio) for every play request and route change. */
export function useLocalPlaybackSource({
  state, current, playback, videoActive, videoState, videoDirect, videoRackEnabled, setVideoPreparing, nativePlayback,
  onlinePlaybackSession, streamOnlineSource, hdmiDirect, lowPerformanceMode, setVisualStopped, setDeviceError, t
}: {
  state: ShellState; current: Track | undefined; playback: LocalPlayback;
  videoActive: boolean; videoState?: VideoState; videoDirect: boolean; videoRackEnabled: boolean; setVideoPreparing(key: string): void;
  nativePlayback: boolean; onlinePlaybackSession: boolean; streamOnlineSource: boolean; hdmiDirect: boolean; lowPerformanceMode: boolean;
  setVisualStopped(stopped: boolean): void; setDeviceError(message: string): void; t: Translate;
}) {
  const {
    videoTransition, localBackendGeneration, localRouteSession, localNativeReady, completedLocalPlaybackToken, localWebSourceToken,
    webSeekTarget, failedLocalPlaybackToken, failedNativeLoadToken, videoOpenFailedToken, localTrackTransitionGeneration,
    playbackBackend, playbackExclusion, playExclusive, handleWebPlayRejection, reportNativeEngineLost, prepareCurrentEntry
  } = playback;
  // ONLINE-RACK-DEMO: the demo or native output was switched on (in settings, or from the VST
  // notice) while an online entry plays web direct: prepare it now, it moves into the rack
  // from where it is. Paused, Play prepares it.
  useEffect(() => {
    const live = usePlayerStore.getState();
    if (live.playing && onlineRackDemoNeedsPrepare(live.tracks[live.currentIndex], live.uiSettings)) void prepareCurrentEntry();
  }, [state.uiSettings.onlineRackDemo, state.uiSettings.nativeOutputEnabled, state.uiSettings.hdmiDirectEnabled, prepareCurrentEntry]);

  useEffect(() => {
    localWebSourceToken.current = "";
    if (!current) {
      setVideoPreparing(""); ++localBackendGeneration.current; localNativeReady.current = false;
      // The queue emptied under a playing track (its last row was removed):
      // silence the source it was using instead of leaving it audible.
      const previous = playbackBackend.current, routeSessionId = localRouteSession.current;
      if (previous.trackId) {
        playbackBackend.current = { native: false };
        if (previous.native && routeSessionId) void window.desktop?.nativeAudio.command({ type: "pause", routeSource: "local", routeSessionId, routeAction: "release" });
        else audioEngine.stop();
      }
      videoTransition.current = videoTransition.current.catch(() => undefined).then(async () => { await window.desktop?.video.control("close"); });
      return;
    }
    const backendGeneration = ++localBackendGeneration.current;
    if (videoActive) {
      setVideoPreparing("video.preparing.stop");
      localNativeReady.current = false;
      playbackExclusion.current.cancel();
      const token = `${current.id}:${state.localPlayRequest}`;
      const positionAtSwitch = usePlayerStore.getState().currentTime;
      videoTransition.current = videoTransition.current.catch(() => undefined).then(async () => {
        if (backendGeneration !== localBackendGeneration.current) return;
        // The store's position is the only bookmark: leaving the video queue
        // saved it, and choosing the video again from the top cleared it.
        const resumePosition = videoState?.playbackToken === token ? videoState.position : positionAtSwitch;
        await window.desktop?.video.control("close");
        await audioEngine.pause();
        audioEngine.stopNativePcmCapture(); audioEngine.resetAnalysis();
        if (usePlayerStore.getState().onlineMedia?.playing) await window.desktop?.browser.mediaAction("pause");
        if (backendGeneration !== localBackendGeneration.current) return;
        const vst = useVstRackStore.getState();
        const rackPlugins = videoRackEnabled && !videoDirect ? toNativeRackPayload(vst.videoRack) : null;
        setVideoPreparing(rackPlugins ? "video.preparing.rack" : "video.preparing.open");
        const result = await window.desktop?.video.open(current.sourcePath!, videoDirect, token, rackPlugins);
        if (!result?.ok) throw new Error(result?.error || "视频打开失败");
        if (backendGeneration !== localBackendGeneration.current) return;
        setVideoPreparing("video.preparing.align");
        const prepareControl = async (action: string, value?: number) => {
          if (backendGeneration !== localBackendGeneration.current) throw new Error("VIDEO_PREPARE_SUPERSEDED");
          const reply = await window.desktop?.video.control(action, value);
          if (!reply?.ok) throw new Error(reply?.error || "VIDEO_PREPARE_FAILED");
        };
        if (resumePosition > 0) await prepareControl("seek", resumePosition);
        const latest = usePlayerStore.getState();
        if (!videoDirect) await prepareControl("volume", latest.muted ? 0 : latest.volume * 100);
        await prepareControl(latest.playing ? "play" : "pause");
      }).catch(error => {
        if (backendGeneration !== localBackendGeneration.current) return;
        // Play on this item opens it again (transport effect).
        videoOpenFailedToken.current = token;
        state.setPlaying(false);
        // String(error) of an Error whose message is already "Error: …" doubled the prefix.
        setDeviceError((error instanceof Error ? error.message : String(error)).replace(/^(?:Error:\s*)+/, "") || t("video.failed"));
      }).finally(() => { if (backendGeneration === localBackendGeneration.current) setVideoPreparing(""); });
      return;
    }
    setVideoPreparing("");
    const previousRouteSession = localRouteSession.current;
    const routeSessionId = `local:${backendGeneration}`;
    const playbackToken = `${current.id}:${state.localPlayRequest}`;
    localNativeReady.current = false;
    // Playing goes on once the new source has sound (playExclusive, the element's events).
    playbackClock.hold();
    const backendSuperseded = () => backendGeneration !== localBackendGeneration.current;
    const previousBackend = playbackBackend.current;
    const switchingTrack = Boolean(previousBackend.trackId && previousBackend.trackId !== current.id);
    const previousTrackCompleted = Boolean(
      switchingTrack
      && previousBackend.playbackToken
      && completedLocalPlaybackToken.current === previousBackend.playbackToken
    );
    if (previousTrackCompleted) completedLocalPlaybackToken.current = "";
    const resumePosition = usePlayerStore.getState().currentTime;
    // Online tracks are deliberately hard-switched in stable mode.  Preserve
    // the configured transition only when both sides of the handoff are local.
    // ONLINE-RACK-DEMO: a demo entry plays its WAV natively (previousBackend.native), so it fades like a local file.
    const onlineTransition = streamOnlineSource || (isOnlineStreamTrack(previousBackend) && !previousBackend.native);
    const effectiveFadeMs = hdmiDirect || lowPerformanceMode || onlineTransition ? 0 : state.fadeMs;
    const trackTransitionWillFade = switchingTrack && !previousTrackCompleted && state.playing && effectiveFadeMs > 0;
    localTrackTransitionGeneration.current = trackTransitionWillFade ? backendGeneration : 0;
    const finishTrackTransition = () => {
      if (localTrackTransitionGeneration.current === backendGeneration) localTrackTransitionGeneration.current = 0;
    };
    playbackBackend.current = { trackId: current.id, native: nativePlayback, playbackToken, format: current.format, onlineSource: current.onlineSource };
    const fadeOutPreviousTrack = async () => {
      await videoTransition.current.catch(() => undefined);
      await window.desktop?.video.control("close");
      if (backendSuperseded()) return;
      if (usePlayerStore.getState().playing) { audioEngine.resumeAnalysis(); setVisualStopped(false); }
      if (!switchingTrack || previousTrackCompleted || !state.playing || effectiveFadeMs <= 0) return;
      if (previousBackend.native) {
        if (!previousRouteSession) return;
        await window.desktop?.nativeAudio.command({
          type: "pause", routeSource: "local", routeSessionId: previousRouteSession, routeAction: "release"
        });
        if (!backendSuperseded()) await waitForAudioTransition(effectiveFadeMs);
        return;
      }
      await audioEngine.pause();
    };
    if (nativePlayback) {
      localRouteSession.current = routeSessionId;
      void (async () => {
        try {
          await fadeOutPreviousTrack();
          if (backendSuperseded()) return;
          void audioEngine.pause();
          if (hdmiDirect) {
            await window.desktop?.nativeAudio.command({ type: "pause" });
            const probe = await window.desktop?.nativeAudio.command({ type: "direct-probe", endpointId: state.uiSettings.hdmiEndpointId });
            if (!probe?.ok) throw new Error(probe?.error || t("device.hdmiUnavailable"));
            setDeviceError(t("device.hdmiPreparing"));
            const prepared = await window.desktop?.library.prepareDirect(current.sourcePath || current.nativePath!);
            if (backendSuperseded()) return;
            if (!prepared?.ok) throw new Error(prepared?.error || t("device.hdmiUnavailable"));
            setDeviceError("");
          }
          await window.desktop?.nativeAudio.command({ type: "enable", enabled: true });
          if (backendSuperseded()) return;
          const vst = useVstRackStore.getState();
          if (!hdmiDirect) {
            const rackReply = await window.desktop?.nativeAudio.command({ type: "rack", plugins: vst.nativeEnabled ? toNativeRackPayload(vst.rack) : [] });
            // A host started for this load (after one exited) has the rack again.
            if (rackReply) useVstRackStore.setState({ runtimeReady: Boolean(rackReply.ok) });
          }
          if (backendSuperseded()) return;
          const loaded = await window.desktop?.nativeAudio.command({
            type: "load", path: current.nativePath,
            ...(hdmiDirect ? { direct: true, sourcePath: current.sourcePath || current.nativePath, endpointId: state.uiSettings.hdmiEndpointId } : {}),
            playbackToken,
            routeSource: "local", routeSessionId, routeAction: "prepare"
          });
          if (backendSuperseded()) return;
          // The host died (or hung) during the load, e.g. a plug-in crashing
          // in prepareToPlay: that is not this file's fault, and skipping on
          // would restart the host and reload that plug-in for every track.
          if (isNativeEngineLost(loaded)) { reportNativeEngineLost(playbackToken, loaded); return; }
          if (!loaded?.ok && onlineRackDemoReady(current, state.uiSettings)) {
            // ONLINE-RACK-DEMO: the demo's WAV could not be loaded (cleared or deleted meanwhile).
            // Without it the entry routes to web direct again (this effect runs anew and keeps
            // the position); choosing it again prepares a new WAV.
            markOnlineRackDemoFallback(current.id);
            usePlayerStore.setState(live => ({
              tracks: live.tracks.map(item => item.id === current.id ? withoutOnlineRackDemo(item) : item),
              libraryError: ONLINE_RACK_DEMO_FALLBACK
            }));
            return;
          }
          if (!loaded?.ok) {
            // Play on this request reports it again instead of a silent
            // "playing" (localNativeReady stays false, so nothing would start).
            failedNativeLoadToken.current = playbackToken;
            console.error(`[playback] native load failed for ${current.sourcePath || current.name}: ${loaded?.error || "unknown"}`);
            const live = usePlayerStore.getState();
            // A track the user chose is being prepared and replaces this one:
            // stopping would cancel it (as on Web Audio).
            if (live.hasPendingPlay()) { live.setPlaybackObserved(false); return; }
            // An automatic or Next request moves past it, as on Web Audio.
            const skipped = live.playing && live.skipUnplayableTrack();
            if (!skipped) live.setPlaying(false);
            setDeviceError(skipped ? t("playback.failedSkipped", { name: current.name }) : loaded?.error || "原生引擎无法加载音频");
            return;
          }
          if (resumePosition > 0) await window.desktop?.nativeAudio.command({ type: "seek", position: resumePosition });
          if (backendSuperseded()) return;
          {
            const live = usePlayerStore.getState();
            await window.desktop?.nativeAudio.command({ type: "volume", value: live.muted ? 0 : live.volume });
          }
          if (backendSuperseded()) return;
          localNativeReady.current = true;
          if (usePlayerStore.getState().playing) await playExclusive(true, routeSessionId);
          if (backendSuperseded()) return;
          audioEngine.clearOnlineAnalysis();
          audioEngine.useNativeAnalysis();
        } catch (error) {
          if (!backendSuperseded()) {
            if (isNativeEngineLost(error)) reportNativeEngineLost(playbackToken, error);
            else {
              usePlayerStore.getState().setPlaying(false);
              setDeviceError(error instanceof Error ? error.message : "声源切换失败");
            }
          }
        } finally {
          finishTrackTransition();
        }
      })();
    } else if (onlinePlaybackSession) {
      // The online capture effect reuses the same JUCE engine. Sending
      // enable(false) here races with pcm-start and can stop the new source.
      void audioEngine.pause();
      finishTrackTransition();
    } else {
      // Chromium cannot play an unprepared original file (awaitsDecodedSource)
      // and its "error" would read as a broken file, so it is not loaded. A
      // playing entry (a removal moved it into place) is prepared now, else on
      // Play. A prepared url of the same request is a new source, not failed.
      // ONLINE-RACK-DEMO: likewise an online entry the demo still has to prepare (not started web direct).
      const demoUnprepared = onlineRackDemoNeedsPrepare(current, state.uiSettings);
      const unprepared = awaitsDecodedSource(current);
      void (async () => {
        try {
          await fadeOutPreviousTrack();
          if (backendSuperseded()) return;
          if (previousBackend.native && previousRouteSession) await window.desktop?.nativeAudio.command({
            type: "pause", routeSource: "local", routeSessionId: previousRouteSession, routeAction: "release"
          });
          if (backendSuperseded()) return;
          await window.desktop?.nativeAudio.command({ type: "enable", enabled: false });
          if (backendSuperseded()) return;
          audioEngine.useLocalAnalysis();
          if (demoUnprepared) { audioEngine.stop(); if (usePlayerStore.getState().playing) void prepareCurrentEntry(); return; }
          if (unprepared) { audioEngine.stop(); if (usePlayerStore.getState().playing) void prepareCurrentEntry(); return; }
          failedLocalPlaybackToken.current = "";
          localWebSourceToken.current = playbackToken;
          audioEngine.load(current.url);
          webSeekTarget.current = resumePosition;
          // Waits in the engine for the metadata: a seek or Stop meanwhile, or
          // the next source, replaces it.
          if (resumePosition > 0) audioEngine.seek(resumePosition);
          if (usePlayerStore.getState().playing) {
            try { await playExclusive(false); }
            catch (error) { if (!backendSuperseded()) handleWebPlayRejection(error); }
          }
        } finally {
          finishTrackTransition();
        }
      })();
    }
  // Preparing APE/DSF/WMA keeps the track id but replaces its playable URL and
  // native path. Listen to both so the decoded cache file is actually loaded.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [current?.id, current?.url, current?.nativePath, state.localPlayRequest, nativePlayback, onlinePlaybackSession, hdmiDirect, state.uiSettings.hdmiEndpointId, videoActive, videoDirect, videoRackEnabled]);
}
