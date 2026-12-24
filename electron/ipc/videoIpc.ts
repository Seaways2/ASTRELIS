import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import {
  ensureNativeOutputRestored, playbackEngineGate, resetNativeRuntimeAfterEngineLoss, sendPlaybackCommand, sendPlaybackPcm, stopPlaybackEngine
} from "../nativePlaybackEngine";
import { openDialog } from "../openDialog";
import type { LocalMediaAccessPolicy } from "../security/ElectronSecurity";
import type { ScannedPluginPolicy } from "../security/PluginPathPolicy";
import { VideoPcmBridge } from "../videoPcmBridge";
import { VideoPlayer, emptyVideoState, videoExtensions, validateVideoFile } from "../videoPlayer";
import { VideoSurface } from "../videoSurface";
import { switchVstProfile, vstStateDirectory, vstStateFileForPlugin } from "../vstProfiles";
import type { NativeAudio } from "./nativeAudioIpc";
import { currentPluginWindowAppearance } from "./pluginWindowAppearanceIpc";

export interface VideoIpcDeps {
  getMainWindow(): BrowserWindow | null;
  mainWindowHandle(): number;
  getLocalMediaAccess(): LocalMediaAccessPolicy | undefined;
  pluginPolicy: Pick<ScannedPluginPolicy, "checkRack">;
  nativeAudio: Pick<NativeAudio, "idle" | "dropPendingAnalysis" | "stopRendererCapture">;
  findFfmpeg(): string;
  isQuitting(): boolean;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
  writeLog(level: string, message: string): void;
}

export type VideoIpc = ReturnType<typeof registerVideoIpc>;

/**
 * video:* — the mpv player, embedded or in standalone fullscreen, and the
 * bridge that plays its sound through the VST rack.
 */
export function registerVideoIpc({
  getMainWindow, mainWindowHandle, getLocalMediaAccess, pluginPolicy, nativeAudio, findFfmpeg, isQuitting,
  trustedCacheRequest, sendToMainWindow, writeLog
}: VideoIpcDeps) {
  const mainWindowOpen = () => {
    const mainWindow = getMainWindow();
    return Boolean(mainWindow && !mainWindow.isDestroyed());
  };
  let videoPlayer: VideoPlayer | undefined;
  let videoSurface: VideoSurface | undefined;
  let videoReserved = false;
  let videoDetached = false, videoReturning = false;
  // The renderer always closes before opening the next queue item. A close
  // during standalone fullscreen leaves this intent behind so the next video
  // opens fullscreen too; if no video follows soon, the main window returns.
  let videoStandaloneLanguage = "zh-CN";
  let videoStandaloneCarry: { language: string; volume: number; muted: boolean } | undefined;
  let videoStandaloneCarryTimer: NodeJS.Timeout | undefined;
  let videoRackAudio = false, videoRackFile = "", videoRackAudioIndex = 0;
  let videoRackPluginIds = new Set<string>();
  let videoRackKnownIds = new Set<string>();
  let videoClockCorrecting = false;
  let videoRackLastPaused = true, videoRackLastPosition = 0, videoRackLastLevel = -1, videoRackTransition = false;
  let videoPcm: VideoPcmBridge | undefined;
  let videoPcmQueue: Promise<unknown> = Promise.resolve();
  const enqueueVideoPcm = <T>(task: () => Promise<T>) => {
    const next = videoPcmQueue.catch(() => undefined).then(task);
    videoPcmQueue = next.catch(() => undefined);
    return next;
  };
  const startVideoPcm = async (position: number) => {
    if (!videoPcm || !videoPlayer?.state.ready) throw new Error("VIDEO_PCM_NOT_READY");
    const state = videoPlayer.state;
    if (!state.tracks.some(track => track.type === "audio")) throw new Error("VIDEO_PCM_NO_AUDIO_TRACK");
    await videoPcm.start(videoRackFile, videoRackAudioIndex, Math.max(0, position), state.muted ? 0 : state.volume / 100);
  };
  const resyncVideoPcm = (position: number) => enqueueVideoPcm(async () => {
    if (!videoRackAudio || !videoPcm || !videoPlayer?.state.active) return;
    videoRackTransition = true;
    try {
      const wasPlaying = !videoPlayer.state.paused;
      if (wasPlaying) await videoPlayer.control("pause");
      await videoPcm.stop();
      if (wasPlaying) { await startVideoPcm(position); await videoPlayer.control("play"); }
      videoRackLastPaused = !wasPlaying;
      videoRackLastPosition = position;
    } finally { videoRackTransition = false; }
  });
  let videoWindowQueue: Promise<unknown> = Promise.resolve();
  const switchVideoWindow = (detached: boolean, language = "zh-CN") => {
    const task = videoWindowQueue.catch(()=>undefined).then(async()=>{
      try {
        // An explicit seek may still be priming PCM while detach is requested.
        // Observe the final playback state only after that lane has settled.
        if (videoRackAudio) await enqueueVideoPcm(async () => undefined);
        const resumeRack = videoRackAudio && videoPlayer!.state.ready && !videoPlayer!.state.paused;
        const resumePosition = videoPlayer!.state.position;
        writeLog("VIDEO", `rehost ${detached ? "standalone" : "embedded"}: ready=${videoPlayer!.state.ready} paused=${videoPlayer!.state.paused} pcm=${videoPcm?.running} resume=${resumeRack}`);
        if (videoRackAudio) {
          videoRackTransition = true;
          const bridge = videoPcm;
          if (bridge) await enqueueVideoPcm(() => bridge.stop());
        }
        await videoPlayer!.rehost(detached,language);
        if (resumeRack) {
          await enqueueVideoPcm(() => startVideoPcm(resumePosition));
          await videoPlayer!.control("play");
          const deadline = Date.now() + 2000;
          while (videoPlayer!.state.paused && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 20));
          if (videoPlayer!.state.paused) throw new Error("VIDEO_REHOST_RESUME_FAILED");
        }
        videoRackLastPaused = !resumeRack;
        videoRackLastPosition = resumePosition;
        videoRackTransition = false;
        if (videoRackAudio && mainWindowOpen())
          sendToMainWindow("video:state", videoPlayer!.state);
        videoDetached=detached;
        if (detached) { videoSurface?.hide();getMainWindow()?.hide(); }
        else { getMainWindow()?.show();getMainWindow()?.focus(); }
      } catch(error) { videoRackTransition=false;videoDetached=false;getMainWindow()?.show();throw error; }
    });
    videoWindowQueue=task;return task;
  };
  videoPlayer = new VideoPlayer(
    path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "video-engine", "mpv.exe"),
    path.join(app.getPath("userData"), "logs", "video-player.log"),
    state => {
      if (state.standalone && (state.returnRequested || (!state.active && videoDetached)) && !videoReturning && !isQuitting()) {
        videoReturning=true;
        void switchVideoWindow(false).catch(error=>writeLog("VIDEO",String(error))).finally(()=>{videoReturning=false;});
        return;
      }
      if (!state.active) {
        videoSurface?.hide();
        if (videoPcm) {
          const bridge = videoPcm; videoPcm = undefined; videoRackAudio = false; videoRackPluginIds.clear(); videoRackKnownIds.clear();
          void enqueueVideoPcm(() => bridge.stop()).finally(() => { videoReserved = false; });
        } else videoReserved = false;
      } else if (videoRackAudio && state.ready && !videoRackTransition) {
        const selected = state.tracks.filter(track => track.type === "audio").findIndex(track => track.selected);
        const trackChanged = selected >= 0 && selected !== videoRackAudioIndex;
        const pauseChanged = state.paused !== videoRackLastPaused;
        const jumped = !videoClockCorrecting && !state.paused && Math.abs(state.position - videoRackLastPosition) > 3 && videoRackLastPosition > 0;
        if (trackChanged) videoRackAudioIndex = selected;
        videoRackLastPaused = state.paused;
        if (state.paused && pauseChanged) {
          const bridge = videoPcm;
          if (bridge) void enqueueVideoPcm(() => bridge.stop()).catch(error => writeLog("VIDEO", String(error)));
        }
        else if (!state.paused && (trackChanged || jumped || (pauseChanged && !videoPcm?.running)))
          void resyncVideoPcm(state.position).catch(error => {
            writeLog("VIDEO", String(error)); videoPlayer?.reportError(String(error));
            void videoPlayer?.control("pause").catch(() => undefined);
          });
        videoRackLastPosition = state.position;
        const level = state.muted ? 0 : state.volume / 100;
        if (videoPcm?.running && level !== videoRackLastLevel) {
          videoRackLastLevel = level;
          void videoPcm.setVolume(level).catch(error => writeLog("VIDEO", String(error)));
        }
      }
      if (mainWindowOpen() && !(videoRackAudio && videoRackTransition))
        sendToMainWindow("video:state", state);
    }, path.join(app.getPath("userData"), "video-dsp.json"));
  ipcMain.handle("video:choose", async event => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    const picked = await openDialog(getMainWindow()!, { properties: ["openFile"], filters: [{ name: "Video", extensions: videoExtensions }] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, canceled: true };
    try {
      const file = await validateVideoFile(picked.filePaths[0]);
      getLocalMediaAccess()?.authorizeFile(file);
      return { ok: true, path: file };
    } catch (error) { return { ok: false, error: String(error) }; }
  });
  videoPlayer.onInput = input => {
    if (mainWindowOpen()) sendToMainWindow("video:input", input);
  };
  ipcMain.handle("video:state", event => trustedCacheRequest(event) ? videoPlayer?.state : emptyVideoState());
  // A refused or failed open is published, so the video surface shows the
  // reason instead of "preparing" forever. Only a failure of the file or its
  // engine carries the play request's token: the surface then says the video
  // cannot be played and offers Retry. A refusal of the path, the plugin
  // rack or the native host shows its reason without blaming the file, and
  // Play opens the item again. A refusal comes before any engine work and
  // never touches a live engine (another video).
  const refuseVideoOpen = (playbackToken: unknown, error: string) => {
    if (typeof playbackToken === "string" && playbackToken && !videoPlayer?.state.active) videoPlayer?.fail(undefined, error);
    return { ok: false, error };
  };
  ipcMain.handle("video:open", async (event, file: unknown, direct: unknown, playbackToken: unknown, rackPlugins: unknown) => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    // Checked before the reservation test: nothing may await between that test and taking the reservation.
    const allowed = typeof file === "string" && await getLocalMediaAccess()?.isAllowedAsync(file) === true;
    if (videoReserved) return { ok: false, error: "VIDEO_ALREADY_ACTIVE" };
    if (typeof file !== "string" || !allowed || typeof direct !== "boolean" || typeof playbackToken !== "string") return refuseVideoOpen(playbackToken, "VIDEO_FILE_NOT_AUTHORIZED");
    const requestedRack = rackPlugins !== null && rackPlugins !== undefined;
    if (requestedRack) {
      const rejected = direct ? "DIRECT_OUTPUT_HAS_NO_RACK" : pluginPolicy.checkRack(rackPlugins);
      if (rejected) {
        writeLog("VST", `video rack refused: ${rejected}`);
        return refuseVideoOpen(playbackToken, "VIDEO_RACK_INVALID");
      }
    }
    videoReserved = true;
    const standalone = videoStandaloneCarry;
    videoStandaloneCarry = undefined; clearTimeout(videoStandaloneCarryTimer);
    nativeAudio.dropPendingAnalysis(); // Invalidate an outstanding music analysis decode before retiring its host.
    // Whether a failure concerns the file (checking it, or the engine opening
    // it) rather than the rack, the plugins or the native host before it.
    let openingFile = false;
    try {
      // Drain earlier native work; prevent later requests from reopening WASAPI.
      await nativeAudio.idle();
      if (requestedRack) {
        // Checked before the native host is touched: a missing file is the file's failure.
        openingFile = true;
        const rackFile = await validateVideoFile(file);
        openingFile = false;
        await ensureNativeOutputRestored();
        await sendPlaybackCommand({ type: "pause" });
        await switchVstProfile("video");
        const loaded = await sendPlaybackCommand({ type: "rack", plugins: rackPlugins, stateDirectory: vstStateDirectory() }) as { ok?: boolean; error?: string };
        if (!loaded.ok) throw new Error(loaded.error || "VIDEO_RACK_LOAD_FAILED");
        videoRackPluginIds = new Set((rackPlugins as { id: string; enabled: boolean }[]).filter(plugin => plugin.enabled).map(plugin => plugin.id));
        videoRackKnownIds = new Set((rackPlugins as { id: string }[]).map(plugin => plugin.id));
        videoRackAudio = true; videoRackFile = rackFile;
        videoRackAudioIndex = 0; videoRackLastPaused = true; videoRackLastPosition = 0; videoRackLastLevel = -1;
        videoPcm = new VideoPcmBridge(
          findFfmpeg(),
          async command => await sendPlaybackCommand(command) as { ok?: boolean; error?: string },
          packet => sendPlaybackPcm(packet),
          error => { writeLog("VIDEO", String(error)); videoPlayer?.reportError(error.message); void videoPlayer?.control("pause"); },
          clock => {
            if (videoRackTransition || videoClockCorrecting || !videoPlayer || videoPlayer.state.paused) return;
            videoClockCorrecting = true;
            void videoPlayer.synchronizeAudioClock(clock).catch(error => writeLog("VIDEO_CLOCK", String(error)))
              .finally(() => { videoRackLastPosition = videoPlayer?.state.position || 0; videoClockCorrecting = false; });
          }
        );
      } else {
        const engine = playbackEngineGate?.current();
        if (engine && !engine.killed) {
          const saved = await sendPlaybackCommand({ type: "state-save", stateDirectory: vstStateDirectory(), closeEditors: true }) as { ok?: boolean; error?: string };
          if (!saved.ok) throw new Error(saved.error || "VST_STATE_SAVE_FAILED");
          await stopPlaybackEngine(engine);
          playbackEngineGate?.clearIfCurrent(engine);
          resetNativeRuntimeAfterEngineLoss();
        }
      }
      nativeAudio.stopRendererCapture();
      openingFile = true;
      videoSurface ??= new VideoSurface(getMainWindow()!);
      const parent = videoSurface.attach();
      // A queue advance inside standalone fullscreen stays fullscreen, with
      // the main window still hidden and the viewer's volume carried over.
      if (standalone) videoDetached = true;
      await videoPlayer!.open(file, direct, standalone ? undefined : parent, playbackToken, Boolean(standalone), standalone?.language ?? "zh-CN", requestedRack, standalone);
      {
        const deadline = Date.now() + 10000;
        while (!videoPlayer!.state.ready || (requestedRack && !videoPlayer!.state.tracks.some(track => track.type === "audio"))) {
          if (!videoPlayer!.state.active || videoPlayer!.state.error || Date.now() > deadline)
            throw new Error(videoPlayer!.state.error || (requestedRack ? "VIDEO_PCM_AUDIO_TRACK_UNAVAILABLE" : "VIDEO_PREPARE_TIMEOUT"));
          await new Promise(resolve => setTimeout(resolve, 40));
        }
      }
      // The renderer copies a standalone engine's paused state. A rack engine
      // starts paused until its audio track is known, so resume the carried
      // advance before video:open returns instead of reading it as a pause.
      if (standalone && videoPlayer!.state.paused) {
        await videoPlayer!.control("play");
        const deadline = Date.now() + 2000;
        while (videoPlayer!.state.paused && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      }
      return { ok: true };
    } catch (error) {
      // A carried fullscreen advance hid the main window before this open; it
      // comes back whether the failure came before or after the engine started.
      if (standalone) { videoDetached = false; const mainWindow = getMainWindow(); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show(); }
      if (videoPcm) { await videoPcm.stop().catch(() => undefined); videoPcm = undefined; }
      videoRackAudio = false; videoRackPluginIds.clear(); videoRackKnownIds.clear();
      await videoPlayer?.close().catch(() => undefined);
      // The plain code: the renderer wraps it in its own Error, so String(error)
      // would read "Error: Error: …". A failure before the engine ran (the rack,
      // the native host, a timeout) is recorded here, after close() published
      // the engine's exit, so the surface keeps the reason; with this token
      // only when the file or its engine failed (see refuseVideoOpen).
      const message = error instanceof Error ? error.message : String(error);
      videoPlayer?.fail(openingFile ? playbackToken : undefined, message);
      videoReserved = false;
      writeLog("VIDEO", `open failed: ${message}`);
      return { ok: false, error: message };
    }
  });
  ipcMain.on("video:bounds", (event, bounds: unknown) => {
    const mainWindow = getMainWindow();
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return;
    try { if (videoDetached) return; videoSurface ??= new VideoSurface(mainWindow); videoSurface.set(bounds); }
    catch (error) { writeLog("VIDEO", String(error)); }
  });
  ipcMain.handle("video:control", async (event, action: unknown, value: unknown) => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    try {
      if (action === "detach") {
        if (!["zh-CN","en-US","ja-JP"].includes(String(value))) throw new Error("VIDEO_VALUE_INVALID");
        videoStandaloneLanguage = String(value);
        await switchVideoWindow(true,String(value));
      } else if (action === "return") await switchVideoWindow(false);
      else if (action === "close") {
        await videoWindowQueue.catch(()=>undefined);
        const wasDetached=videoDetached;videoDetached=false;
        const carry = wasDetached && videoPlayer?.state.standalone
          ? { language: videoStandaloneLanguage, volume: videoPlayer.state.volume, muted: Boolean(videoPlayer.state.muted) } : undefined;
        const bridge = videoPcm;
        if (bridge) await enqueueVideoPcm(() => bridge.stop());
        videoPcm = undefined; videoRackAudio = false; videoRackPluginIds.clear(); videoRackKnownIds.clear();
        await videoPlayer?.close();
        if (carry) {
          // Wait briefly for the next video:open (a queue advance) before
          // showing the main window for music, a stop or the end of the queue.
          clearTimeout(videoStandaloneCarryTimer);
          videoStandaloneCarry = carry;
          videoStandaloneCarryTimer = setTimeout(() => {
            videoStandaloneCarry = undefined;
            const mainWindow = getMainWindow();
            if (!isQuitting() && mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
          }, 1500);
        } else if (wasDetached) getMainWindow()?.show();
      } else if (action === "editor") {
        if (!videoRackAudio || !videoPlayer?.state.active || !videoPlayer.state.ready || videoPlayer.state.standalone)
          throw new Error("VIDEO_RACK_EDITOR_UNAVAILABLE");
        if (typeof value !== "string" || !videoRackPluginIds.has(value)) throw new Error("PLUGIN_NOT_IN_LIVE_CHAIN");
        await enqueueVideoPcm(async () => {
          if (!videoRackAudio || !videoPcm || !videoRackPluginIds.has(value)) throw new Error("VIDEO_RACK_EDITOR_UNAVAILABLE");
          const result = await videoPcm.withStatusPaused(() => sendPlaybackCommand({ type: "editor", id: value, owner: mainWindowHandle(), appearance: currentPluginWindowAppearance() })) as { ok?: boolean; error?: string };
          if (!result.ok) throw new Error(result.error || "VIDEO_RACK_EDITOR_FAILED");
        });
      } else if (action === "rack") {
        if (!videoRackAudio || !videoPlayer?.state.active || !videoPlayer.state.ready || videoPlayer.state.standalone)
          throw new Error("VIDEO_RACK_UNAVAILABLE");
        if (typeof value !== "string" || value.length > 131072) throw new Error("VIDEO_RACK_INVALID");
        const request: unknown = JSON.parse(value);
        if (!request || typeof request !== "object") throw new Error("VIDEO_RACK_INVALID");
        const { plugins, removedId } = request as { plugins?: unknown; removedId?: unknown };
        if (!Array.isArray(plugins) || pluginPolicy.checkRack(plugins) ||
          (removedId !== undefined && (typeof removedId !== "string" || !videoRackKnownIds.has(removedId) || plugins.some(plugin => plugin.id === removedId))))
          throw new Error("VIDEO_RACK_INVALID");
        await enqueueVideoPcm(async () => {
          if (!videoRackAudio || !videoPlayer?.state.active || !videoPlayer.state.ready) throw new Error("VIDEO_RACK_UNAVAILABLE");
          if (!videoPcm) throw new Error("VIDEO_RACK_UNAVAILABLE");
          const result = await videoPcm.withStatusPaused(() => sendPlaybackCommand({ type: "rack", plugins, stateDirectory: vstStateDirectory() })) as { ok?: boolean; error?: string };
          if (!result.ok) throw new Error(result.error || "VIDEO_RACK_UPDATE_FAILED");
          videoRackPluginIds = new Set(plugins.filter(plugin => plugin.enabled).map(plugin => plugin.id));
          videoRackKnownIds = new Set(plugins.map(plugin => plugin.id));
          if (typeof removedId === "string") fs.rmSync(vstStateFileForPlugin(removedId), { force: true });
        });
      } else if (videoRackAudio && ["play", "pause", "toggle", "seek", "audio", "volume"].includes(String(action))) {
        await enqueueVideoPcm(async () => {
          const player = videoPlayer!;
          const resume = action === "play" || (action === "toggle" && (player.state.paused || player.state.ended));
          const suspend = action === "pause" || (action === "toggle" && !resume);
          videoRackTransition = true;
          try {
            if (resume) {
              if (!player.state.paused && videoPcm?.running) return;
              const position = player.state.ended ? 0 : player.state.position;
              await startVideoPcm(position);
              await player.control("play");
              videoRackLastPaused = false; videoRackLastPosition = position;
            } else if (suspend) {
              await player.control("pause"); await videoPcm?.stop();
              videoRackLastPaused = true;
            } else if (action === "seek" || action === "audio") {
              const wasPlaying = !player.state.paused;
              if (wasPlaying) await player.control("pause");
              await videoPcm?.stop();
              await player.control(action, value);
              if (action === "audio") videoRackAudioIndex = player.state.tracks.filter(track => track.type === "audio").findIndex(track => track.id === value);
              const position = action === "seek" ? Math.max(0, Math.min(player.state.duration, Number(value))) : player.state.position;
              videoRackLastPosition = position;
              if (wasPlaying) { await startVideoPcm(position); await player.control("play"); }
              videoRackLastPaused = !wasPlaying;
            } else if (action === "volume") {
              const level = player.state.muted ? 0 : Number(value) / 100;
              videoRackLastLevel = level;
              await player.control("volume", value);
              if (videoPcm?.running) await videoPcm.setVolume(level);
            }
          } catch (error) {
            await videoPcm?.stop().catch(() => undefined);
            await player.control("pause").catch(() => undefined);
            throw error;
          } finally { videoRackTransition = false; }
        });
      } else await videoPlayer?.control(action, value);
      return { ok: true };
    } catch (error) { return { ok: false, error: String(error) }; }
  });
  ipcMain.handle("video:subtitle", async event => {
    if (!trustedCacheRequest(event) || !videoPlayer?.state.ready) return { ok: false, error: "VIDEO_NOT_READY" };
    const picked = await openDialog(getMainWindow()!, { properties: ["openFile"], filters: [{ name: "Subtitles", extensions: ["srt", "ass", "ssa", "vtt", "sub"] }] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, canceled: true };
    try { await videoPlayer.addSubtitle(picked.filePaths[0]); return { ok: true }; }
    catch (error) { return { ok: false, error: String(error) }; }
  });
  return {
    /** A video is opening or open; the output device is its own until it closes. */
    reserved: () => videoReserved,
    dispose: () => videoPlayer?.dispose()
  };
}
