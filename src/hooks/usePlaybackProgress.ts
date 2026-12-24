import { useEffect, type MutableRefObject } from "react";
import type { ShellState, Translate } from "../app/appShell";
import { bindClockToSound, playbackClock } from "../app/playbackClock";
import { audioEngine } from "../audio/AudioEngine";
import { clearNativeOutputFormat, reportNativeOutputFormat } from "../stores/outputFormatStore";
import { usePlayerStore } from "../stores/playerStore";
import { useVstRackStore } from "../stores/vstRackStore";
import type { Track } from "../types/audio";
import { isNativeEngineLost, nativeOutputNotice, type NativeOutputNotice } from "../utils/nativeEngineNotice";
import { nativeStatusReady } from "../utils/nativeStatusReady";
import { nativeStatusCompletesTrack } from "../utils/playbackEndLatch";
import { isVideoTrack } from "../utils/videoTrack";
import { bindWebPlaybackEvents } from "../utils/webPlaybackEvents";
import type { LocalPlayback } from "./useLocalPlayback";

/** Follows the local backend's position, end and health: the native host by polling, Web Audio by its element's events. */
export function usePlaybackProgress({
  state, current, playback, videoActive, nativePlayback, hdmiDirect, analysisNeeded, metadataDuration,
  outputNoticeId, setOutputNotice, setDirectOutputLabel, setDeviceError, t
}: {
  state: ShellState; current: Track | undefined; playback: LocalPlayback;
  videoActive: boolean; nativePlayback: boolean; hdmiDirect: boolean; analysisNeeded: boolean; metadataDuration: number;
  outputNoticeId: MutableRefObject<string>; setOutputNotice(notice: NativeOutputNotice | null): void;
  setDirectOutputLabel(label: string): void; setDeviceError(message: string): void; t: Translate;
}) {
  const {
    localNativeReady, localWebSourceToken, webSeekTarget, playbackBackend,
    handleLocalEnded, handleLocalPlaybackError, reportNativeEngineLost
  } = playback;
  // The meters' stream data shows the native output's format only while it plays.
  useEffect(() => { if (!nativePlayback || videoActive) clearNativeOutputFormat(); }, [nativePlayback, videoActive]);
  useEffect(() => {
    if (videoActive) return;
    if (nativePlayback) {
      const statusTrackToken = current ? `${current.id}:${state.localPlayRequest}` : "";
      let nativeStatusCancelled = false;
      let statusTicks = 0;
      let statusPending = false;
      let statusFailures = 0;
      let playingAt: number | undefined;
      const statusStillCurrent = () => {
        const latest = usePlayerStore.getState();
        const track = latest.tracks[latest.currentIndex];
        return nativeStatusReady({
          cancelled: nativeStatusCancelled, ready: localNativeReady.current,
          native: playbackBackend.current.native, video: isVideoTrack(track),
          expected: statusTrackToken, backend: playbackBackend.current.playbackToken,
          current: track ? `${track.id}:${latest.localPlayRequest}` : ""
        });
      };
      const timer = window.setInterval(async () => {
        if (statusPending || !statusStillCurrent()) return;
        statusPending = true;
        let status: Awaited<ReturnType<NonNullable<typeof window.desktop>["nativeAudio"]["command"]>> | undefined;
        try {
          status = await window.desktop?.nativeAudio.command({ type: "status", analysis: analysisNeeded });
        } catch (error) {
          // A rejected call (not an ok:false reply) says nothing about the
          // engine: try again on the next tick instead of stopping the poll
          // that drives the clock and the end of the track.
          console.warn("Native status request failed", error);
          return;
        } finally {
          statusPending = false;
        }
        // Clearing an interval cannot cancel a status request that is already
        // in flight.  Once the route changes, never let its late reply switch
        // analysisSource back to a stale Native spectrum.
        if (!statusStillCurrent()) return;
        if (!status?.ok) {
          // The host exited and main could not restore it: stop and say so
          // once (this poll stops with localNativeReady); Play reloads. Main
          // answers every later status the same way (a direct source has no
          // restore plan), so this comes before the HDMI branch too.
          if (isNativeEngineLost(status)) {
            if (hdmiDirect) setDirectOutputLabel("");
            reportNativeEngineLost(statusTrackToken, status);
            return;
          }
          if (hdmiDirect) {
            usePlayerStore.getState().setPlaying(false);
            setDirectOutputLabel("");
            setDeviceError(`${t("device.hdmiStopped")}: ${status?.error || t("device.hdmiUnavailable")}`);
            return;
          }
          statusFailures++;
          if (statusFailures >= 1) {
            useVstRackStore.getState().markNativeUnavailable();
            setDeviceError("原生音频设备被中断，已保留播放位置并切回安全播放后端");
          }
          return;
        }
        statusFailures = 0;
        reportNativeOutputFormat(status);
        // A missing, stalled or substituted output device is reported beside
        // ok:true: the backend is fine and main reopens the device when it
        // returns, so it is a notice, never markNativeUnavailable.
        const output = nativeOutputNotice(t, status);
        if ((output?.id || "") !== outputNoticeId.current) {
          outputNoticeId.current = output?.id || "";
          setOutputNotice(output);
        }
        if (analysisNeeded) audioEngine.setNativeAnalysis(status);
        // Analysis packets run at ~30 Hz; keep React timing updates near 6 Hz
        // so the canvas remains imperative and the application UI stays calm.
        if (nativePlayback && (!analysisNeeded || (statusTicks++ % 5) === 0)) {
          if (status.directOutput) setDirectOutputLabel(`${status.directCodec?.toUpperCase()} · ${status.sampleRate?.toLocaleString()} Hz · ${status.outputBitDepth} bit · ${status.outputChannels} ch`);
          const latest = usePlayerStore.getState();
          const latestTrack = latest.tracks[latest.currentIndex];
          if (!latestTrack || `${latestTrack.id}:${latest.localPlayRequest}` !== statusTrackToken) return;
          const reportedDuration = typeof status.duration === "number" && Number.isFinite(status.duration) && status.duration > 0 ? status.duration : metadataDuration;
          latest.setTiming(status.position || 0, reportedDuration);
          // Playing without moving on: the output device is gone or frozen, and so is the sound.
          if (latest.playing && playingAt === status.position) playbackClock.hold(status.position);
          playingAt = latest.playing ? status.position : undefined;
          const backendReadyForTrack = localNativeReady.current
            && playbackBackend.current.native
            && playbackBackend.current.trackId === latestTrack.id;
          if (latest.playing && nativeStatusCompletesTrack(status, statusTrackToken, backendReadyForTrack))
            handleLocalEnded(statusTrackToken);
        }
      }, analysisNeeded ? 50 : 500);
      return () => {
        nativeStatusCancelled = true;
        window.clearInterval(timer);
      };
    }
    if (!current) return;
    const sync = () => {
      if (audioEngine.element.currentTime > 0) webSeekTarget.current = 0;
      const currentTime = audioEngine.element.currentTime || webSeekTarget.current;
      const mediaDuration = audioEngine.element.duration;
      const duration = Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : metadataDuration;
      state.setTiming(currentTime, duration);
    };
    // Events of the previous source (its fade-out pause, a late end) are
    // ignored until this request's source is loaded into the element.
    const token = `${current.id}:${state.localPlayRequest}`;
    const unbindSound = bindClockToSound(audioEngine.element, () => localWebSourceToken.current === token);
    const unbindEvents = bindWebPlaybackEvents(audioEngine, token, () => localWebSourceToken.current, {
      sync,
      ended: () => handleLocalEnded(token),
      observed: playing => state.setPlaybackObserved(playing),
      failed: () => handleLocalPlaybackError(token)
    });
    return () => { unbindSound(); unbindEvents(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [handleLocalEnded, handleLocalPlaybackError, nativePlayback, state.localPlayRequest, current?.id, metadataDuration, hdmiDirect, analysisNeeded, videoActive]);
}
