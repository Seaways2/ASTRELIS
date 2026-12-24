import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { AudioCacheMaintenance } from "../audioCacheMaintenance";
import { AudioRouteCoordinator, type AudioRouteSource } from "../audioRouteCoordinator";
import { AUDIO_EXTENSIONS } from "../externalOpenPaths";
import type { DecodedAudioCache } from "../library/media/DecodedAudioCache";
import { parseAbsolutePath } from "../library/validation/LibraryIpcValidator";
import { writeNativeOutputState, type NativeOutputCandidate } from "../nativeOutputPersistence";
import { ensureNativeOutputRestored, pcmTransportStats, playbackEngineGate, resetPcmTransportStats, sendPlaybackCommand, sendPlaybackPcm } from "../nativePlaybackEngine";
import type { LocalMediaAccessPolicy } from "../security/ElectronSecurity";
import type { ScannedPluginPolicy } from "../security/PluginPathPolicy";
import { switchVstProfile, vstStateDirectory, vstStateFileForPlugin } from "../vstProfiles";
import { currentPluginWindowAppearance } from "./pluginWindowAppearanceIpc";

export interface NativeAudioIpcDeps {
  getMainWindow(): BrowserWindow | null;
  mainWindowHandle(): number;
  getLocalMediaAccess(): LocalMediaAccessPolicy | undefined;
  pluginPolicy: Pick<ScannedPluginPolicy, "checkRack">;
  audioCache: Pick<AudioCacheMaintenance, "use" | "protect">;
  decodedAudioCache: Pick<DecodedAudioCache, "prepare">;
  prepareHdmiSource(source: string): Promise<{ path: string; analysisPath?: string }>;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
  /** A video holds the native host or the output device; music commands are refused meanwhile. */
  videoOwnsOutput(): boolean;
  writeLog(level: string, message: string): void;
}

export type NativeAudio = ReturnType<typeof registerNativeAudioIpc>;

/** native-audio:* and audio-route:* — the player page's commands to the native host, run one after another. */
export function registerNativeAudioIpc({
  getMainWindow, mainWindowHandle, getLocalMediaAccess, pluginPolicy, audioCache, decodedAudioCache, prepareHdmiSource,
  trustedCacheRequest, videoOwnsOutput, writeLog
}: NativeAudioIpcDeps) {
  let nativeAudioActive = false;
  let rendererPcmCaptureActive = false;
  let nativeAudioCommandQueue: Promise<void> = Promise.resolve();
  const audioRoutes = new AudioRouteCoordinator();
  let nativeOutputGeneration = 0;
  let directGeneration = 0;
  ipcMain.on("native-audio:pcm-data", (event, packet) => {
    if (event.sender !== getMainWindow()?.webContents || !rendererPcmCaptureActive) return;
    sendPlaybackPcm(packet || {});
  });
  const handleNativeAudioCommand = async (command: Record<string, unknown>) => {
    if (!command || typeof command !== "object") return { ok: false, error: "无效的原生音频命令" };
    if (command.type === "direct-load" || command.type === "direct-analysis") return { ok: false, error: "DIRECT_LOAD_REQUIRES_AUTHORISED_SOURCE" };
    if (command.type === "rack" || (command.type === "state-remove" && command.plugins !== undefined)) {
      const rejected = pluginPolicy.checkRack(command.plugins);
      if (rejected) {
        writeLog("VST", `${String(command.type)} refused: ${rejected}`);
        return { ok: false, error: rejected };
      }
    }
    if (["rack", "state-delete", "state-remove"].includes(String(command.type))) await switchVstProfile("music");
    if (command.type === "state-delete" || command.type === "state-remove") {
      const pluginId = typeof command.id === "string" ? command.id.trim() : "";
      if (!pluginId || pluginId.length > 4096) return { ok: false, error: "INVALID_PLUGIN_STATE_ID" };
      let rackUpdated = false;
      if (command.type === "state-remove" && playbackEngineGate?.current() && !playbackEngineGate.current()?.killed) {
        const plugins = Array.isArray(command.plugins) ? command.plugins : null;
        if (!plugins) return { ok: false, error: "INVALID_PLUGIN_RACK" };
        const rackResult = await sendPlaybackCommand({
          type: "rack",
          plugins,
          stateDirectory: vstStateDirectory()
        }) as { ok?: boolean; error?: string };
        if (!rackResult?.ok) return { ok: false, error: rackResult?.error || "PLUGIN_RACK_REMOVE_FAILED" };
        rackUpdated = true;
      }
      const stateFile = vstStateFileForPlugin(pluginId);
      const existed = fs.existsSync(stateFile);
      try {
        fs.rmSync(stateFile, { force: true });
        writeLog("VST", `Cleared parameter memory for removed plugin ${pluginId}; existed=${existed}; rackUpdated=${rackUpdated}`);
        if (command.type === "state-remove") {
          getMainWindow()?.focus();
          getMainWindow()?.webContents.focus();
        }
        return { ok: true, deleted: existed, rackUpdated };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "PLUGIN_STATE_DELETE_FAILED" };
      }
    }
    if (command.type === "enable") {
      nativeAudioActive = Boolean(command.enabled);
      // Disabling the native path must also stop its transport. Otherwise the
      // renderer switches back to Web Audio while JUCE keeps playing invisibly.
      if (!nativeAudioActive && playbackEngineGate?.current() && !playbackEngineGate.current()?.killed) {
        try { await sendPlaybackCommand({ type: "pause" }); }
        catch { /* The engine may already be shutting down. */ }
      }
      return { ok: true, enabled: nativeAudioActive };
    }
    try {
      // Restore the persisted healthy route before evaluating a new intent.
      // The restore command talks directly to the host, so this cannot recurse
      // through the IPC command handler.
      await ensureNativeOutputRestored();
      const generation = ["load", "direct-close", "device-apply", "output"].includes(String(command.type)) ? ++directGeneration : directGeneration;
      let enriched: Record<string, unknown> = command.type === "editor" ? { ...command, owner: mainWindowHandle(), appearance: currentPluginWindowAppearance() } : { ...command };
      if (command.type === "load" && command.direct === true) {
        const source = parseAbsolutePath(command.sourcePath, "direct audio source");
        if (!AUDIO_EXTENSIONS.has(path.extname(source).toLowerCase()) || !(await getLocalMediaAccess()?.isAllowedAsync(source)))
          return { ok: false, error: "直通音源未授权" };
        const probe = await sendPlaybackCommand({ type: "direct-probe", endpointId: command.endpointId }) as { ok?: boolean; error?: string };
        if (!probe.ok) return probe;
        // Stop the outgoing source before slow preparation. Never keep stale audio audible.
        await sendPlaybackCommand({ type: "pause" });
        const directFormat = await audioCache.use(async () => {
          const prepared = await prepareHdmiSource(source);
          audioCache.protect("prepared-direct", [prepared.path, ...(prepared.analysisPath ? [prepared.analysisPath] : [])]);
          return prepared;
        });
        enriched = { ...enriched, type: "direct-load", directFormat };
      }
      let streamStopStatus: Record<string, unknown> | undefined;
      if (command.type === "device-apply" || command.type === "output")
        enriched = { ...enriched, generation: ++nativeOutputGeneration };
      if (command.type === "rack" || command.type === "state-save")
        enriched = { ...enriched, stateDirectory: vstStateDirectory() };
      if (["online-start", "online-stop", "process-start", "process-stop"].includes(String(command.type)))
        return { ok: false, error: "YouTube 仅支持网页直出；实验性 Native/VST 捕获已移除" };
      if (command.type === "stream-start") {
        rendererPcmCaptureActive = true;
        enriched = { ...command, type: "pcm-start" };
        resetPcmTransportStats();
        nativeAudioActive = true;
      } else if (command.type === "stream-stop") {
        try { streamStopStatus = await sendPlaybackCommand({ type: "status" }) as Record<string, unknown>; }
        catch { /* Diagnostics must not prevent stopping playback. */ }
        rendererPcmCaptureActive = false;
        nativeAudioActive = false;
        enriched = { ...command, type: "pcm-stop" };
      }
      const response = await sendPlaybackCommand(enriched) as { ok?: boolean; error?: string; [key: string]: unknown };
      if (command.type === "load" && response?.ok) {
        const format = enriched.directFormat as { path: string; codec: string; analysisPath?: string } | undefined;
        audioCache.protect("native", format ? [format.path, ...(format.analysisPath ? [format.analysisPath] : [])] : [String(command.path || "")]);
        if (format && !format.codec.startsWith("pcm") && !format.analysisPath) {
          // Audio is already ready; preparation of visualization never delays the load reply.
          void audioCache.use(async () => {
            const analysisPath = await decodedAudioCache.prepare(String(command.sourcePath));
            if (generation !== directGeneration) return;
            audioCache.protect("native-analysis", [analysisPath]);
            await sendPlaybackCommand({ type: "direct-analysis", playbackToken: command.playbackToken, path: analysisPath });
          }).catch(error => writeLog("AUDIO", "HDMI_ANALYSIS_UNAVAILABLE: " + String(error)));
        }
      }
      if ((command.type === "device-apply" || command.type === "output") && response?.ok
          && Boolean((response as Record<string, unknown>).committed)) {
        const responseRecord = response as Record<string, unknown>;
        const lkg = responseRecord.lastKnownGood as NativeOutputCandidate | undefined;
        const preferred = command.type === "device-apply"
          ? command.candidate as NativeOutputCandidate | undefined : lkg;
        if (lkg?.juceDeviceName) {
          writeNativeOutputState(app.getPath("userData"), {
            schemaVersion: 1,
            preferred: preferred?.juceDeviceName ? preferred : lkg,
            lastKnownGood: lkg,
            updatedAt: new Date().toISOString()
          });
        }
      }
      if (command.type === "stream-start" && !response?.ok) rendererPcmCaptureActive = false;
      if (command.type === "stream-start" && response?.ok)
        writeLog("AUDIO", "Renderer stream PCM engine ready");
      if (command.type === "stream-stop")
        writeLog("AUDIO", `Renderer stream PCM stopped after ${pcmTransportStats().packets} packets / ${pcmTransportStats().frames} frames; transport drops=${pcmTransportStats().transportDrops}; native underruns=${Number(streamStopStatus?.captureUnderruns) || 0}; buffer=${Number(streamStopStatus?.captureBufferFrames) || 0}/${Number(streamStopStatus?.captureTargetFrames) || 0}`);
      if (!response?.ok && ["rack", "load", "play", "editor"].includes(String(command.type)))
        writeLog("VST", `${String(command.type)} failed: ${response?.error || "unknown error"}`);
      return response;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "原生音频引擎通信失败" };
    }
  };
  ipcMain.handle("native-audio:command", (event, command: Record<string, unknown>) => {
    // Only the player page drives the engine; the YouTube view must not reach the native host.
    if (!trustedCacheRequest(event)) return Promise.resolve({ ok: false, error: "UNTRUSTED_SENDER" });
    if (!command || typeof command !== "object") return Promise.resolve({ ok: false, error: "无效的原生音频命令" });
    // All source and transport mutations share one ordered lane. Without this,
    // a late stop/enable(false) from the outgoing source can overtake pcm-start
    // or load/play for the incoming source.
    const result = nativeAudioCommandQueue
      .catch(() => undefined)
      .then(async () => {
        if (videoOwnsOutput()) return { ok: false, error: "VIDEO_OWNS_AUDIO_OUTPUT" };
        if (command.type === "route-status") return { ok: true, route: audioRoutes.snapshot() };
        const source = typeof command.routeSource === "string" ? command.routeSource as AudioRouteSource : undefined;
        const sessionId = typeof command.routeSessionId === "string" ? command.routeSessionId : undefined;
        const action = command.routeAction;
        if (!source || !sessionId || !["local", "netease", "youtube", "web-direct"].includes(source))
          return handleNativeAudioCommand(command);

        if (action === "prepare") {
          const prepared = audioRoutes.prepare(source, sessionId);
          if (!prepared.ok) return prepared;
          const response = await handleNativeAudioCommand(command) as { ok?: boolean; [key: string]: unknown };
          if (prepared.alreadyActive)
            return { ...response, route: audioRoutes.snapshot(), routeGeneration: prepared.generation };
          const transition = response?.ok
            ? audioRoutes.commit(prepared.generation)
            : audioRoutes.abort(prepared.generation);
          return { ...response, route: transition.snapshot, routeGeneration: prepared.generation };
        }
        if (action === "release") {
          if (!audioRoutes.owns(source, sessionId))
            return { ok: true, stale: true, ignored: "STALE_ROUTE_RELEASE", route: audioRoutes.snapshot() };
          const response = await handleNativeAudioCommand(command) as { ok?: boolean; [key: string]: unknown };
          const transition = response?.ok ? audioRoutes.release(source, sessionId) : { snapshot: audioRoutes.snapshot() };
          return { ...response, route: transition.snapshot };
        }
        if (action === "transport" && !audioRoutes.owns(source, sessionId))
          return { ok: true, stale: true, ignored: "STALE_ROUTE_TRANSPORT", route: audioRoutes.snapshot() };
        return handleNativeAudioCommand(command);
      });
    nativeAudioCommandQueue = result.then(() => undefined, () => undefined);
    return result;
  });
  ipcMain.handle("audio-route:claim", (_, source: AudioRouteSource, sessionId: string) => {
    const result = nativeAudioCommandQueue.catch(() => undefined).then(() => {
      if (!["local", "netease", "youtube", "web-direct"].includes(source))
        return { ok: false, error: "INVALID_ROUTE_SOURCE", route: audioRoutes.snapshot() };
      const prepared = audioRoutes.prepare(source, sessionId);
      if (!prepared.ok) return prepared;
      if (prepared.alreadyActive) return { ok: true, route: audioRoutes.snapshot() };
      const committed = audioRoutes.commit(prepared.generation);
      return { ...committed, route: committed.snapshot };
    });
    nativeAudioCommandQueue = result.then(() => undefined, () => undefined);
    return result;
  });
  ipcMain.handle("audio-route:release", (_, source: AudioRouteSource, sessionId: string) => {
    const result = nativeAudioCommandQueue.catch(() => undefined).then(() => {
      const released = audioRoutes.release(source, sessionId);
      return released.ok
        ? { ok: true, route: released.snapshot }
        : { ok: true, stale: true, ignored: released.error, route: released.snapshot };
    });
    nativeAudioCommandQueue = result.then(() => undefined, () => undefined);
    return result;
  });
  ipcMain.handle("audio-route:status", () => ({ ok: true, route: audioRoutes.snapshot() }));
  return {
    engineLost() { nativeAudioActive = false; },
    /** Settles once the commands already accepted have finished. */
    idle: () => nativeAudioCommandQueue.catch(() => undefined),
    /** Invalidates a decode for the music visualization that is still running. */
    dropPendingAnalysis() { ++directGeneration; },
    stopRendererCapture() { rendererPcmCaptureActive = false; }
  };
}
