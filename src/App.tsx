import { createPortal } from "react-dom";
import { usePawBand } from "./app/usePawBand";
import { useSkin } from "./stores/skinStore";
import { resolveSkin, skinBrightness } from "./utils/skin";
import { aeroSheet, aeroTint, colorModeOf } from "./utils/aeroGlass";
import { LibraryMatchTaskHost } from "./components/LibraryMatchTaskHost";
import { useAtmosphereStore } from "./stores/atmosphereStore";
import { isVideoTrack } from "./utils/videoTrack";
import type { VideoState } from "../electron/videoPlayer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Power, Volume2, X, Zap } from "lucide-react";
import { audioEngine } from "./audio/AudioEngine";
import { BackgroundSlideshow } from "./components/BackgroundSlideshow";
import { useCustomBackground } from "./app/useCustomBackground";
import { AppSidebar } from "./components/AppSidebar";
import { AppTitlebar } from "./components/AppTitlebar";
import { MeterPanel } from "./components/MeterPanel";
import { NowPlayingStage } from "./components/NowPlayingStage";
import { QueuePanel } from "./components/QueuePanel";
import { TransportBar } from "./components/TransportBar";
import { VideoChannelStrip } from "./components/VideoChannelStrip";
import { WindowResizeHandles } from "./components/WindowResizeHandles";
import { WorkspacePage } from "./components/WorkspacePage";
import { AtmosphereLayer } from "./components/AtmosphereLayer";
import { AmbientBackground } from "./components/AmbientBackground";
import { usePlayerStore } from "./stores/playerStore";
import { useShallow } from "zustand/react/shallow";
import { WithStoreVolume } from "./components/WithStoreVolume";
import { TITLEBAR_CONTROLS, selectShellState } from "./app/appShell";
import { useImmersiveMode } from "./app/useImmersiveMode";
import { useVolumeRouting } from "./app/useVolumeRouting";
import { useWindowPresence } from "./app/useWindowPresence";
import { liveAccentOf, liveVisualizerFed, liveVisualizerShown, useLiveOutputFeed, useLiveOutputInfo, useLiveOutputState } from "./app/useLiveOutput";
import { playingKeyOf, usePlaybackClockFeed } from "./app/usePlaybackClockFeed";
import { useAnalysisRouting } from "./hooks/useAnalysisRouting";
import { useBackgroundMenu } from "./hooks/useBackgroundMenu";
import { useFileDrop } from "./hooks/useFileDrop";
import { useLocalPlayback } from "./hooks/useLocalPlayback";
import { useLocalPlaybackSource } from "./hooks/useLocalPlaybackSource";
import { useLocalTransport } from "./hooks/useLocalTransport";
import { useOnlineRoute } from "./hooks/useOnlineRoute";
import { useOutputDevice } from "./hooks/useOutputDevice";
import { usePageTransition } from "./hooks/usePageTransition";
import { usePlaybackPrefetch } from "./hooks/usePlaybackPrefetch";
import { usePlaybackProgress } from "./hooks/usePlaybackProgress";
import { usePlayerStartup } from "./hooks/usePlayerStartup";
import { useReducedMotion } from "./hooks/useReducedMotion";
import { useShellAccent } from "./hooks/useShellAccent";
import { useTitlebarGrace } from "./hooks/useTitlebarGrace";
import { useTransportControls } from "./hooks/useTransportControls";
import { useVisualizerBackend } from "./hooks/useVisualizerBackend";
import { useVisualizerWheel } from "./hooks/useVisualizerWheel";
import { useWindowAppearance } from "./hooks/useWindowAppearance";
import { useWindowModeKeys } from "./hooks/useWindowModeKeys";
import { lyricsKeyOf } from "./features/lyrics/trackLyrics";
import { encodeLiveScene } from "./live/liveScene";
import { readMetersShown, writeMetersShown } from "./utils/metersShown";
import { useVstRackStore } from "./stores/vstRackStore";
import type { OutputDevice } from "./types/audio";
import { isOnlineStreamTrack } from "./utils/onlineTrack";
import { onlineRackDemoReady } from "./features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import { OnlineRackDemoToast } from "./features/onlineRackDemo/OnlineRackDemoToast"; // ONLINE-RACK-DEMO
import { ToastStack, ToastText } from "./components/ToastStack";
import { ConvertToast } from "./features/audioConvert/ConvertToast";
import { UpdateNotice } from "./components/UpdateCheck";
import { useVisualTuningRequest } from "./stores/visualTuningRequestStore";
import { OnlineRackDemoOffer } from "./features/onlineRackDemo/OnlineRackDemoOffer"; // ONLINE-RACK-DEMO
import { visualizerCalm } from "./visualizers/visualizerCalm";
import { resolveVisualizerSettings } from "./utils/visualizerSettings";
import { visualizerBudgetOf, visualQualityOf } from "./utils/visualQuality";
import { useI18n } from "./i18n";
import { useThemeFade } from "./app/useThemeFade";
import type { NativeOutputNotice } from "./utils/nativeEngineNotice";
import { vstControlState } from "./utils/vstControl";
import {
  probeGpuVisualCapabilities,
  type GpuVisualQuality
} from "./visualizers/gpuVisualRuntime";

export default function App() {
  const state = usePlayerStore(useShallow(selectShellState));
  const { pageVisible, windowBackgrounded, maximized, clickThrough, setClickThrough, systemLight } = useWindowPresence();
  const [videoState, setVideoState] = useState<VideoState>();
  const [videoPreparing, setVideoPreparing] = useState("");
  const [videoWindowBusy, setVideoWindowBusy] = useState(false);
  const [videoDirect, setVideoDirect] = useState(false);
  const [videoRackEnabled, setVideoRackEnabled] = useState(() => localStorage.getItem("astrelis.video.rack") === "true");
  const setVideoRack = (enabled: boolean) => { localStorage.setItem("astrelis.video.rack", String(enabled)); setVideoRackEnabled(enabled); };
  const [videoLanding, setVideoLanding] = useState(false);
  const [lastVideoId, setLastVideoId] = useState<string>();
  const { t, tm, resolvedLanguage } = useI18n();
  const gpuCapabilities = useMemo(probeGpuVisualCapabilities, []);
  const [vstNotice, setVstNotice] = useState("");
  const colorMode = colorModeOf(state.uiSettings);
  const lightTheme = colorMode === "light" || (colorMode === "system" && systemLight);
  const lowPerformanceMode = state.uiSettings.lowPerformanceMode;
  const motionEnabled = state.uiSettings.animations && !lowPerformanceMode;
  // Visualizer hover and press effects follow their own setting, and stay off
  // in ECO, in OBS mode (a stray click must not show on stream) and with reduced motion.
  const reducedMotion = useReducedMotion();
  // A short colour cross-fade when the window switches between dark and light.
  const themeFading = useThemeFade(lightTheme, motionEnabled && !reducedMotion);
  const visualizerInteractive = state.visualSettings.pointerInteraction && !lowPerformanceMode && !reducedMotion && !state.obsMode;
  // Calm visuals with the animations switch off or reduced motion (OBS: the switch only).
  const visualizerCalmed = visualizerCalm(state.uiSettings.animations, reducedMotion, state.obsMode);
  const effectiveGlowStrength = lowPerformanceMode ? 0 : state.uiSettings.glowStrength;
  const customBackgroundActive = Boolean(
    state.uiSettings.customBackgroundUrl
    && !state.obsMode
    && state.uiSettings.glassMaterial !== "none"
    && !lowPerformanceMode
  );
  const skin = useSkin(s=>s.active);
  // Immersive mode hides the chrome, but the scene keeps its theme.
  // Only OBS needs the shell out of the transparent capture.
  const shell = state.obsMode ? null : resolveSkin(skin);
  const fixedShell = !!shell;
  // Windows 7-style glass: blurred by Windows, tinted and polished by appearance/aero.css.
  const aeroGlass = !fixedShell && !state.obsMode && !lowPerformanceMode && !customBackgroundActive && state.uiSettings.glassMaterial === "aero";
  const lightSurface = useMemo(() => {
    const mix = Math.max(0, Math.min(1, (state.uiSettings.windowOpacity - .25) / .75));
    const channel = (dim: number, bright: number) => Math.round(dim + (bright - dim) * mix);
    return `rgb(${channel(178, 239)} ${channel(198, 247)} ${channel(202, 248)})`;
  }, [state.uiSettings.windowOpacity]);
  const current = state.tracks[state.currentIndex];
  // The web player's state counts while it plays, or while it is the YouTube tab's mode;
  // a page loaded only to sign in (or left behind) does not take over the player bar.
  const onlinePlaybackSession = Boolean(state.onlineMedia && (state.onlineMedia.playing
    || (state.youtubeWebMode && !state.playing && (state.activePage === "online" || audioEngine.analysisMode === "online"))));
  const videoActive = isVideoTrack(current) && !onlinePlaybackSession;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed to the track id and play request: the track object changes identity on unrelated metadata updates
  useEffect(() => { if (current || onlinePlaybackSession) setVideoLanding(false); }, [current?.id, state.localPlayRequest, onlinePlaybackSession]);
  // Prepared once per picture and blur (scaled, blurred) and framed; the lens gets the same picture.
  const customBackground=useCustomBackground(customBackgroundActive ? state.uiSettings.customBackgroundUrl : "",state.uiSettings.blurStrength,state.uiSettings.backgroundFraming);
  // Keep playback ownership separate from the control target. Opening the
  // online page must make the footer control YouTube, but it must not tear down
  // a still-playing local VST backend until the user actually starts YouTube.

  const onlineSession = Boolean(state.onlineMedia && (onlinePlaybackSession || (state.youtubeWebMode && state.activePage === "online")));
  // The player bar's way back to the web player: the YouTube Music tab, in web mode.
  const openYouTubeWebPlayer = () => {
    state.setYoutubeWebMode(true);
    try { localStorage.setItem("auralis.online.provider", "youtube"); } catch { /* The page falls back to its last tab. */ }
    window.dispatchEvent(new CustomEvent("auralis:online-tab", { detail: "youtube" }));
    state.setActivePage("online");
  };
  const onlinePlaying = Boolean(onlineSession && state.onlineMedia?.playing);
  const displayName = onlineSession ? state.onlineMedia!.title : current?.name;
  const displayArtist = onlineSession ? (state.onlineMedia!.artist || "YouTube Music") : current?.artist ? tm(current.artist) : undefined;
  const displayAlbum = onlineSession ? state.onlineMedia!.album : current?.album;
  const displayCover = onlineSession ? state.onlineMedia!.artwork : current?.coverUrl;
  const { shellRef, accentTarget, interfaceAccent, ambientAccent } =
    useShellAccent({ state, displayCover, lightTheme, lightSurface, motionEnabled, reducedMotion });
  // Only whether playback has moved off zero matters here; the position itself
  // is rendered by WithDisplayTime so ticks do not re-render the shell.
  const hasPlaybackProgress = usePlayerStore(store => (onlineSession ? store.onlineMedia?.currentTime ?? 0 : store.currentTime) > .05);
  const backendDuration = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : 0;
  const metadataDuration = Number.isFinite(current?.duration) && (current?.duration || 0) > 0 ? current!.duration! : 0;
  const displayDuration = onlineSession ? state.onlineMedia!.duration : backendDuration || metadataDuration;
  const playbackActive = state.playing || onlinePlaying;
  const controlPlaying = onlineSession ? onlinePlaying : state.playing;
  const playbackState = playbackActive ? "playing" : (current || onlineSession) && hasPlaybackProgress ? "paused" : "stopped";
  const fileRef = useRef<HTMLInputElement>(null);
  // The native output condition last shown, so a poll never repeats it.
  const [outputNotice, setOutputNotice] = useState<NativeOutputNotice | null>(null);
  const outputNoticeId = useRef("");
  const [queueOpen, setQueueOpen] = useState(false);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const [videoVolumeOpen, setVideoVolumeOpen] = useState(false);
  const [devices, setDevices] = useState<OutputDevice[]>([]);
  const [deviceError, setDeviceError] = useState("");
  const [directOutputLabel, setDirectOutputLabel] = useState("");
  const [visualSettingsOpen, setVisualSettingsOpen] = useState(false);
  const immersive = useImmersiveMode({ clickThrough, holdControls: visualSettingsOpen && !videoActive, onEnter: () => cancelDrag() });
  const { immersiveMode, immersiveSensorHovered, immersiveFullscreen, immersiveCursorHidden } = immersive;
  // 2.18.43: click-through works in fullscreen too (2.18.15 turned it off there):
  // a transparent fullscreen window, locked, is a desktop background (user). While
  // locked, fullscreen behaves as the locked window does (useImmersiveMode).
  // Locked while the pointer already rests on the sensor (the lock button, or
  // Ctrl+Shift+L): its mouseenter has passed, so the buttons would show but
  // let clicks through to the window behind. Let them take clicks now.
  useEffect(() => {
    if (clickThrough && immersiveMode && immersiveSensorHovered.current) window.desktop?.setClickThroughBypass(true);
  }, [clickThrough, immersiveMode, immersiveSensorHovered]);
  const visualsVisible = pageVisible && !windowBackgrounded && !videoActive;
  const [channelStripOpen, setChannelStripOpen] = useState(false);
  const atmosphere = useAtmosphereStore(store => store.settings);
  const [visualStopped, setVisualStopped] = useState(false);
  // One remembered choice for every page, window size and zoom (metersShown.ts).
  const [showMeters, setShowMeters] = useState(() => readMetersShown(window.localStorage));
  useEffect(() => { writeMetersShown(window.localStorage, showMeters); }, [showMeters]);
  const [compactMode, setCompactMode] = useState(false);
  const artReady = useSkin(s=>s.artReady);
  const shellLight = shell?.light ?? lightTheme;
  const chromeAccent = shell?.accent ?? interfaceAccent;
  // A fixed theme's own brightness: a black veil over the opaque shell (no filter, which
  // would move fixed menus under the raised paw band and re-render the window each frame).
  const shellDim = shell ? skinBrightness(skin) : 1;
  // A fixed theme hides the wallpaper (skins.css), so nothing may still show or sample it.
  const wallpaperShown = customBackgroundActive && !fixedShell;
  const { backgroundMenu, setBackgroundMenu, nextBackground } = useBackgroundMenu(state, wallpaperShown);
  const atmosphereNeedsAudio = !compactMode && !immersiveMode && !state.obsMode && motionEnabled
    && atmosphere.intensity > 0 && atmosphere.glassEdges && atmosphere.response > 0;
  // An OBS page is connected to live output: it draws the visualizer, so the
  // player stops its own and keeps analysing, also minimized or in the tray.
  const liveOutput = useLiveOutputState();
  const liveOutputActive = liveVisualizerShown(liveOutput);
  const nativeVstEnabled = useVstRackStore(store => store.nativeEnabled);
  const videoRackItems = useVstRackStore(store => store.videoRack);
  const gpuEffectsRequested = state.uiSettings.gpuAccelerationEnabled
    && !lowPerformanceMode
    && !state.obsMode;
  const gpuEffectsActive = gpuEffectsRequested && gpuCapabilities.webgl2;
  // The WebGL2 modes (Particle Bloom) need GPU acceleration and are off in the global low-performance mode;
  // unlike the page effects they also run in OBS output. Unavailable, they show the bar spectrum.
  const glVisualsAvailable = state.uiSettings.gpuAccelerationEnabled && !lowPerformanceMode && gpuCapabilities.webgl2;
  const visualTheme = shell?.visual ?? accentTarget;
  const visualizerBackend = useVisualizerBackend({ state, glVisualsAvailable, visualTheme, displayCover });
  const { displayedVisualizer, stars, studio, aurora, visualizerAccent } = visualizerBackend;
  const gpuEffectsQuality: GpuVisualQuality = state.uiSettings.gpuQuality;
  const { switchVisualizer, handleVisualizerWheel } = useVisualizerWheel(state, glVisualsAvailable);
  const { renderedPage, pageSwitchPhase } = usePageTransition(state, motionEnabled);
  useEffect(() => {
    if (!videoActive || renderedPage !== "nowPlaying" || compactMode) setVideoVolumeOpen(false);
  }, [videoActive, renderedPage, compactMode]);
  const analysisNeeded = playbackActive && (liveVisualizerFed(liveOutput) || (visualsVisible && (
    (!compactMode && (renderedPage === "nowPlaying" || showMeters)) || channelStripOpen || atmosphereNeedsAudio
  )));
  const mediaKeyHandler = useRef<(action: "toggle" | "previous" | "next" | "stop") => void>(() => undefined);
  const onlinePlayIntentHandler = useRef<() => void>(() => undefined);
  // JUCE's built-in reader must never receive containers it cannot decode
  // (notably WMA). Such tracks are prepared to WAV before native playback.
  const nativeReadable = Boolean(current?.nativePath && /\.(wav|wave|flac|mp3|aiff|aif|ogg)$/i.test(current.nativePath));
  // ONLINE-RACK-DEMO: an online entry the demo decoded to a local WAV is routed like a local
  // file (native, VST, fades); with the demo off this is exactly isOnlineStreamTrack(current).
  const streamOnlineSource = isOnlineStreamTrack(current) && !onlineRackDemoReady(current, state.uiSettings);
  const onlineDirectSource = onlinePlaybackSession || streamOnlineSource;
  const hdmiDirect = state.uiSettings.hdmiDirectEnabled && !onlineDirectSource;
  const nativePlayback = !isVideoTrack(current) && Boolean((hdmiDirect && current) || (state.uiSettings.nativeOutputEnabled && nativeReadable && !onlineDirectSource));
  const lastAudibleVolume = useVolumeRouting({
    nativePlayback, onlineSession,
    videoFollowsVolume: Boolean(videoActive && videoState?.ready && !videoState.standalone && !videoDirect)
  });
  usePlaybackPrefetch({ state, current, onlineDirectSource, hdmiDirect });
  const previousHdmiDirect = useRef(false);
  useEffect(() => {
    if (previousHdmiDirect.current && !hdmiDirect) void window.desktop?.nativeAudio.command({ type: "direct-close" });
    previousHdmiDirect.current = hdmiDirect;
    setDirectOutputLabel("");
  }, [hdmiDirect, state.uiSettings.hdmiEndpointId]);
  const vstControl = vstControlState({
    state, videoActive, videoRackEnabled, videoDirect, hdmiDirect, onlineDirectSource, lowPerformanceMode, nativeVstEnabled, t
  });
  const toggleContextualVst = useCallback(() => {
    if (videoActive) { setVstNotice(t(videoRackEnabled && !videoDirect ? "video.rackHint" : "video.bypass")); return; }
    if (hdmiDirect) { setVstNotice(t("device.hdmiHint")); return; }
    if (onlineDirectSource) {
      setVstNotice(t("vst.onlineWebDirect"));
      return;
    }
    if (lowPerformanceMode) {
      setVstNotice(t("vst.lowPerformanceNotice"));
      return;
    }
    if (!state.requestNativeOutputForVst()) return;
    void useVstRackStore.getState().toggleNativeEngine();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [videoActive, videoRackEnabled, videoDirect, hdmiDirect, onlineDirectSource, lowPerformanceMode, state.requestNativeOutputForVst, t]);
  usePlayerStartup({ state, setDeviceError, t });
  const toggleMaximize = () => window.desktop?.maximize();
  const { titlebarGrace, releaseTitlebar, holdTitlebarForDoubleClick } = useTitlebarGrace();

  const playback = useLocalPlayback({ videoActive, playing: state.playing, setDeviceError, t });
  const { handleLocalEnded, prepareCurrentEntry, stopLocalSourceForOnline } = playback;
  useLocalPlaybackSource({
    state, current, playback, videoActive, videoState, videoDirect, videoRackEnabled, setVideoPreparing, nativePlayback,
    onlinePlaybackSession, streamOnlineSource, hdmiDirect, lowPerformanceMode, setVisualStopped, setDeviceError, t
  });
  useLocalTransport({ state, current, playback, videoActive, videoState, videoPreparing, nativePlayback, setDeviceError, t });

  useEffect(() => window.desktop?.video.onState(next => {
    setVideoState(next);
    const latest = usePlayerStore.getState(), track = latest.tracks[latest.currentIndex];
    const token = `${track?.id}:${latest.localPlayRequest}`;
    if (!isVideoTrack(track) || next.playbackToken !== token) return;
    if (next.error) { setDeviceError(next.error); latest.setPlaying(false); return; }
    if (!next.ready) return;
    latest.setTiming(next.position, next.duration);
    if (next.standalone) {
      if (latest.playing === next.paused) latest.setPlaying(!next.paused);
      if (!next.direct) { if (Math.abs(latest.volume-next.volume/100)>.001) latest.setVolume(next.volume/100); if (latest.muted!==Boolean(next.muted)) latest.setMuted(Boolean(next.muted)); }
    }
    if (next.ended) handleLocalEnded(token);
  }), [handleLocalEnded]);
  const detachVideo = useCallback(async () => {
    if (videoWindowBusy) return;
    setVideoWindowBusy(true);
    try {
      // The embedded player only ever hears 0 while muted, so tell it the
      // level a fullscreen mute stands for (the store's, not an older one).
      const audio = usePlayerStore.getState();
      await window.desktop?.video.control("mutedVolume", audio.muted ? audio.volume * 100 : -1);
      const result=await window.desktop?.video.control("detach",resolvedLanguage); if (!result?.ok) setDeviceError(result?.error || t("video.failed"));
    }
    finally { setVideoWindowBusy(false); }
  }, [videoWindowBusy, resolvedLanguage, t]);

  useEffect(() => {
    if (!videoActive && (state.playing || onlinePlaying)) {
      audioEngine.resumeAnalysis();
      setVisualStopped(false);
    }
  }, [state.playing, onlinePlaying, videoActive]);
  useAnalysisRouting({ state, lowPerformanceMode, streamOnlineSource, nativePlayback, analysisNeeded });
  usePlaybackProgress({
    state, current, playback, videoActive, nativePlayback, hdmiDirect, analysisNeeded, metadataDuration,
    outputNoticeId, setOutputNotice, setDirectOutputLabel, setDeviceError, t
  });

  const controls = useTransportControls({
    state, current, playback, onlineSession, onlinePlaying, onlinePlaybackSession, nativePlayback, hdmiDirect,
    videoActive, videoState, videoDirect, displayDuration, lastAudibleVolume, setVisualStopped, setDeviceError
  });
  const { visualSeek, onlineAction, next, previous, togglePlayback, stopPlayback } = controls;
  mediaKeyHandler.current = (action) => {
    if (action === "toggle") togglePlayback();
    else if (action === "previous") previous();
    else if (action === "next") next();
    else stopPlayback();
  };
  onlinePlayIntentHandler.current = () => { void onlineAction("toggle"); };

  const refreshDevices = useCallback(async () => {
    try { setDevices(await audioEngine.listOutputs()); } catch (error) { setDeviceError((error as Error).message); }
  }, []);
  useEffect(() => {
    void refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refreshDevices);
  }, [refreshDevices]);

  useWindowModeKeys({ state, immersive, videoActiveRef: playback.videoActiveRef, detachVideo, setVisualSettingsOpen });
  useEffect(() => {
    void useVstRackStore.getState().setPerformanceSuspended(lowPerformanceMode);
  }, [lowPerformanceMode]);
  useWindowAppearance({ state, shell, fixedShell, shellLight, lightTheme, accentTarget, chromeAccent, lowPerformanceMode, customBackgroundActive });

  useEffect(() => window.desktop?.browser.onMedia((media) => {
    const latest = usePlayerStore.getState();
    // The view closed: nothing plays there any more (the route and analysis follow the falling edge).
    if (!media) { latest.setOnlineMedia(null); return; }
    if (media.playing &&(!latest.onlineMedia?.playing || latest.playing || latest.hasPendingPlay())) {
      void stopLocalSourceForOnline().catch(error => {
        void window.desktop?.browser.mediaAction("pause");
        setDeviceError(error instanceof Error ? error.message : "无法暂停其他声源");
      });
    }
    latest.setOnlineMedia(media);
  }), [stopLocalSourceForOnline]);
  useEffect(() => window.desktop?.browser.onPlayIntent(() => onlinePlayIntentHandler.current()), []);
  useEffect(() => window.desktop?.onMediaKey((action) => mediaKeyHandler.current(action)), []);
  const importFiles = (files: File[]) => state.addTracks(files);
  const { dragging, cancelDrag, dropHandlers } = useFileDrop({ immersiveMode, importFiles });
  // The appearance page's "full visual tuning" button: go to Now Playing and open the popover.
  const visualTuningRequest = useVisualTuningRequest(store => store.request);
  useEffect(() => {
    if (!visualTuningRequest) return;
    usePlayerStore.getState().setActivePage("nowPlaying");
    setQueueOpen(false);
    setVisualSettingsOpen(true);
  }, [visualTuningRequest]);
  useEffect(() => {
    if (!queueOpen && !videoVolumeOpen && !visualSettingsOpen) return;
    const closePopoversOutside = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // A press on the bare titlebar may be the first half of a double-click.
      if (event.button === 0 && target.closest(".titlebar") && !target.closest(TITLEBAR_CONTROLS)) holdTitlebarForDoubleClick();
      if (visualSettingsOpen && !target.closest(".visual-settings-panel") && !target.closest(".visual-settings-trigger")) {
        setVisualSettingsOpen(false);
      }
      if (queueOpen && !target.closest(".queue-drawer") && !target.closest(".playback-queue-button") && !target.closest(".video-queue-trigger")) {
        setQueueOpen(false);
      }
      if (videoVolumeOpen && !target.closest(".video-volume-drawer") && !target.closest(".video-volume-trigger")) {
        setVideoVolumeOpen(false);
      }
    };
    document.addEventListener("pointerdown", closePopoversOutside, true);
    return () => document.removeEventListener("pointerdown", closePopoversOutside, true);
  }, [queueOpen, videoVolumeOpen, visualSettingsOpen, holdTitlebarForDoubleClick]);
  useOnlineRoute({ state, stopLocalSourceForOnline, setDeviceError });
  const { deviceId, selectDevice } = useOutputDevice({ devices, setDevices, setDeviceError });

  const activeError = deviceError || state.libraryError;
  const dismissError = useCallback(() => {
    setDeviceError("");
    usePlayerStore.setState({ libraryError: "" });
  }, []);
  useEffect(() => {
    if (!activeError) return;
    const timer = window.setTimeout(dismissError, 4500);
    return () => window.clearTimeout(timer);
  }, [activeError, dismissError]);
  useEffect(() => {
    if (!vstNotice || windowBackgrounded || !pageVisible) return;
    // ONLINE-RACK-DEMO: the online notice carries a button (OnlineRackDemoOffer), so it stays longer.
    const timer = window.setTimeout(() => setVstNotice(""), vstNotice === t("vst.onlineWebDirect") ? 12000 : 6500);
    return () => window.clearTimeout(timer);
  }, [vstNotice, windowBackgrounded, pageVisible, t]);
  // A substitute device is a passing notice; a lost or stalled one stays until
  // the device is back (the status poll clears it) or it is closed.
  useEffect(() => {
    if (!outputNotice || outputNotice.persistent || windowBackgrounded || !pageVisible) return;
    const timer = window.setTimeout(() => setOutputNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [outputNotice, windowBackgrounded, pageVisible]);
  useEffect(() => {
    if (nativePlayback && !hdmiDirect) return;
    outputNoticeId.current = "";
    setOutputNotice(null);
  }, [nativePlayback, hdmiDirect]);

  const deviceName = devices.find((device) => device.id === deviceId)?.label || t("common.defaultOutput");
  const effectiveVisualSettings = useMemo(
    () => resolveVisualizerSettings(state.visualSettings, lowPerformanceMode),
    [state.visualSettings, lowPerformanceMode]
  );
  // The visual quality level also sets the visualizer's resolution and particle budget.
  const visualizerBudget = visualizerBudgetOf(visualQualityOf(state.uiSettings, atmosphere), state.uiSettings.gpuQuality);
  const videoSidebarMode = (videoActive || videoLanding) && renderedPage === "nowPlaying" && !compactMode;
  const videoSidebarControls = useMemo(() => videoSidebarMode
    ? <WithStoreVolume>{(volume, muted) => <VideoChannelStrip direct={videoDirect} rackAudio={Boolean(videoState?.rackAudio)}
        volume={volume} muted={muted} restoreVolume={lastAudibleVolume.current} plugins={videoRackItems}
        onVolume={state.setVolume} onMuted={state.setMuted} />}</WithStoreVolume>
    : undefined,
    [videoSidebarMode, videoDirect, videoState?.rackAudio, videoRackItems, state.setVolume, state.setMuted, lastAudibleVolume]);
  const toggleVideoQueue = () => { setVideoVolumeOpen(false); setVisualSettingsOpen(false); setQueueOpen(open => !open); };
  const toggleVideoVolume = () => { setQueueOpen(false); setVisualSettingsOpen(false); setVideoVolumeOpen(open => !open); };

  // A press on a drag region (the titlebar) is a Windows caption click and never
  // reaches the page, so click-outside handlers cannot see it. While a popover
  // is open the titlebar stops being a drag region; the first press closes the
  // popover and dragging works again right after.
  const transientPopoverOpen = queueOpen || videoVolumeOpen || visualSettingsOpen || channelStripOpen;
  // A double-click whose first press closed a popover reached Windows only as a
  // single caption click, so it did not maximize. That press keeps the titlebar
  // a page element for a double-click's span, and the page handles the double-click.
  const titlebarHoldsForDoubleClick = titlebarGrace || transientPopoverOpen;
  // The light theme shows the visualizers as ink (workspace-modules.css); the
  // scene paints what must stay dark to match. Not over a custom background or in OBS.
  const ears = !immersiveMode && fixedShell && artReady
    && (skin.themeFamily==="pawCafe" ? skin.pawEars : skin.themeFamily==="lamb" && skin.lambEars);
  const band = usePawBand(ears && !maximized,compactMode);
  // The original light Aurora shader bakes in a navy background. Themed
  // windows have their own backing, so keep its normal alpha output.
  const visualizerInk = shellLight && aurora.palette.preset === "theme" && !studio.options
    && (fixedShell ? displayedVisualizer !== "liquidAurora" : !customBackgroundActive) && !state.obsMode;
  const visualSourceKey = `${onlineSession ? state.onlineMedia?.trackId : current?.id}:${onlineSession}:${nativePlayback}:${state.localPlayRequest}:${visualSeek}`;
  // The output page (OBS, Spout) draws the visualizer as shown here (always the dark version, no pointer effects).
  const liveScene = liveOutput.feed.on ? encodeLiveScene({
    mode: displayedVisualizer, accent: visualizerAccent, sourceKey: visualSourceKey,
    stopped: displayedVisualizer === "studioVu" && visualStopped,
    studio: studio.options, gpuStars: stars.enabled, starDepth: stars.enabled ? stars.depth : undefined, aurora: aurora.options,
    settings: effectiveVisualSettings, glowStrength: effectiveGlowStrength,
    playbackActive: lowPerformanceMode ? false : playbackActive, playing: playbackActive,
    calm: visualizerCalmed, budget: visualizerBudget
  }) : "";
  useLiveOutputFeed(liveOutput, liveScene, displayedVisualizer === "studioVu", playbackActive);
  // One playback clock for the lyrics here and the OBS pages (app/playbackClock).
  usePlaybackClockFeed(onlinePlaybackSession);
  // The OBS lyrics and song card pages show what is heard, which is not always what the player
  // bar controls (onlineSession). Dark pages: the accent as it reads on the dark theme.
  const liveMedia = onlinePlaybackSession ? state.onlineMedia : undefined;
  useLiveOutputInfo(liveOutput, {
    key: playingKeyOf(state, onlinePlaybackSession),
    title: liveMedia ? liveMedia.title : current?.name,
    artist: liveMedia ? liveMedia.artist || "YouTube Music" : current?.artist ? tm(current.artist) : undefined,
    album: liveMedia ? liveMedia.album : current?.album,
    cover: liveMedia ? liveMedia.artwork : current?.coverUrl,
    lyricsKey: liveMedia ? "" : lyricsKeyOf(current)
  }, liveAccentOf(shell?.accent ?? accentTarget));
  return <main
    ref={shellRef}
    data-theme-family={shell ? skin.themeFamily : "classic"}
    data-gold-finish={shell && skin.themeFamily === "reference" ? skin.goldFinish : undefined}
    data-paw-palette={skin.pawPalette}
    data-ear-mode={ears ? (band ? "raised" : "inline") : undefined}
    data-decor={shell && artReady ? "on" : undefined}
    data-skin-motion={motionEnabled && !lowPerformanceMode && !reducedMotion && pageVisible && !windowBackgrounded ? "on" : undefined}
    data-skin-playing={playbackActive ? "on" : undefined}
    className={`app-shell ${videoSidebarMode ? `video-layout ${queueOpen ? "video-queue-open" : ""} ${videoVolumeOpen ? "video-volume-open" : ""}` : ""} ${visualsVisible ? "" : "visuals-suspended"} ${shellLight ? "theme-light" : "theme-dark"} ${shellLight ? "visual-light" : ""} ${maximized ? "maximized" : ""} ${titlebarHoldsForDoubleClick ? "popover-open" : ""} ${dragging ? "dragging" : ""} ${state.obsMode ? "obs-mode" : ""} ${!fixedShell && !state.obsMode && !lowPerformanceMode && state.uiSettings.glassMaterial !== "none" ? (!customBackgroundActive ? "native-glass" : "css-glass") : "glass-off"} ${aeroGlass ? "aero-glass" : ""} ${immersiveMode ? "immersive-mode" : ""} ${immersiveMode && immersiveFullscreen ? "immersive-fullscreen" : ""} ${immersiveCursorHidden ? "immersive-cursor-hidden" : ""} ${compactMode ? "compact-mode" : ""} ${!fixedShell && customBackgroundActive ? "has-custom-background" : ""} ${motionEnabled ? "" : "animations-off"} ${lowPerformanceMode ? "low-performance-mode" : ""} ${gpuEffectsActive ? `gpu-effects-on gpu-effects-${gpuEffectsQuality}` : ""}`}
    style={{
      ...(shell && {
        "--ear-band":band * 100 + "vh", "--skin-base":shell.base, "--skin-panel":shell.panel, "--skin-text":shell.text, "--skin-muted":shell.muted,
        "--skin-accent":shell.accent, "--skin-button":shell.button, "--skin-wave":shell.wave
      }),
      "--window-opacity": fixedShell || lowPerformanceMode ? 1 : state.uiSettings.windowOpacity,
      ...(aeroGlass && { "--aero-tint": aeroTint(state.uiSettings.windowOpacity, compactMode), "--aero-sheet": aeroSheet(state.uiSettings.windowOpacity) }),
      "--custom-background-brightness": 1,
      "--custom-background-opacity": state.uiSettings.backgroundOpacity,
      "--light-surface": lightSurface,
      // blurStrength now blurs the custom background itself (prepared once per
      // picture); the window's own backdrop blur keeps the 18px it always had.
      "--window-blur": fixedShell || lowPerformanceMode || state.uiSettings.glassMaterial === "none" ? "0px" : "18px",
      "--glow-strength": effectiveGlowStrength,
      "--corner-radius": "0px"
    } as React.CSSProperties}
    data-theme-fade={themeFading ? "true" : undefined}
    {...dropHandlers}
  >
    <AmbientBackground enabled={!state.obsMode && !lowPerformanceMode}
      accent={ambientAccent} light={lightTheme} lightSurface={lightSurface}
      opacity={aeroGlass ? aeroTint(state.uiSettings.windowOpacity, compactMode) : state.uiSettings.windowOpacity} customBackground={customBackgroundActive}
      gpu={gpuEffectsActive} quality={gpuEffectsQuality} />
    {aeroGlass && !immersiveMode && <div className="aero-sheen" aria-hidden="true"><i /></div>}
    {wallpaperShown && <BackgroundSlideshow url={customBackground.url} position={customBackground.position} />}
    {backgroundMenu && <div className="background-menu-backdrop" onClick={()=>setBackgroundMenu(null)} onContextMenu={e=>{e.preventDefault();setBackgroundMenu(null);}}>
      <button className="background-menu-item" role="menuitem" autoFocus style={{left:backgroundMenu.x,top:backgroundMenu.y}} onKeyDown={e=>{if(e.key==="Escape")setBackgroundMenu(null);}} onClick={nextBackground}>{t("background.next")}</button>
    </div>}
    <AtmosphereLayer accent={accentTarget} cover={displayCover} trackKey={`${onlineSession ? displayName : current?.id || ""}|${displayCover || ""}`}
      playing={playbackActive} disabled={fixedShell || videoActive || lowPerformanceMode || state.obsMode || compactMode || immersiveMode}
      motion={motionEnabled} visible={visualsVisible} />

    {ears && band > 0 && createPortal(<div className="paw-band" aria-hidden="true" style={{height:band * 100 + "vh", filter:shellDim < 1 ? `brightness(${shellDim})` : undefined}}
      data-theme-family={skin.themeFamily} data-paw-palette={skin.pawPalette} data-playing={playbackActive}
      data-motion={motionEnabled && !lowPerformanceMode && !reducedMotion && pageVisible && !windowBackgrounded}>
      <i/><i/>
    </div>,document.body)}
    <AppTitlebar shell={shell} skin={skin} ears={ears} band={band} maximized={maximized} compactMode={compactMode} setCompactMode={setCompactMode}
      displayName={displayName} vstControl={vstControl} titlebarGrace={titlebarGrace} releaseTitlebar={releaseTitlebar} toggleMaximize={toggleMaximize} />
    {immersiveMode && !immersiveFullscreen && <div
      className="immersive-drag-zone"
      title={t("visual.dragMaxRestore")}
    />}
    {/* Keep the upper grips mounted if the ears fold during a drag. */}
    <WindowResizeHandles maximized={maximized} immersiveMode={immersiveMode} immersiveFullscreen={immersiveFullscreen} ears={ears} compactMode={compactMode} />

    <div className={`workspace ${showMeters ? "" : "workspace-focus"}`} onContextMenu={e=>{
      if(renderedPage!=="nowPlaying" || !wallpaperShown || state.uiSettings.backgroundImages.length<2) return;
      e.preventDefault();setBackgroundMenu({x:Math.max(0,Math.min(e.clientX,window.innerWidth-180)),y:Math.max(0,Math.min(e.clientY,window.innerHeight-50))});
    }}>
      <AppSidebar state={state} shell={shell} skin={skin} artReady={artReady} fileRef={fileRef} importFiles={importFiles} lastVideoId={lastVideoId}
        closeQueue={closeQueue} setChannelStripOpen={setChannelStripOpen} setVideoLanding={setVideoLanding} />

      <div className={`workspace-page-transition ${state.activePage === "online" || renderedPage === "online" ? "native-browser-page" : ""} page-transition-${state.uiSettings.visualTransition} ${pageSwitchPhase === "idle" ? "" : `page-switch-${pageSwitchPhase}`}`}>
      {renderedPage === "nowPlaying" ? <NowPlayingStage
        state={state} current={current} onlineSession={onlineSession} displayName={displayName} displayArtist={displayArtist} displayCover={displayCover}
        videoActive={videoActive} videoLanding={videoLanding} setVideoLanding={setVideoLanding} videoState={videoState} videoPreparing={videoPreparing}
        videoDirect={videoDirect} setVideoDirect={setVideoDirect} videoRackEnabled={videoRackEnabled} setVideoRack={setVideoRack}
        videoWindowBusy={videoWindowBusy} detachVideo={detachVideo} setLastVideoId={setLastVideoId} setVideoVolumeOpen={setVideoVolumeOpen}
        backend={visualizerBackend} glVisualsAvailable={glVisualsAvailable} switchVisualizer={switchVisualizer} handleVisualizerWheel={handleVisualizerWheel}
        visualStopped={visualStopped} liveOutputActive={liveOutputActive} visualSourceKey={visualSourceKey} effectiveVisualSettings={effectiveVisualSettings}
        effectiveGlowStrength={effectiveGlowStrength} visualizerBudget={visualizerBudget} visualizerCalmed={visualizerCalmed}
        visualizerInteractive={visualizerInteractive} visualizerInk={visualizerInk} playbackActive={playbackActive} visualsVisible={visualsVisible}
        wallpaperShown={wallpaperShown} customBackground={customBackground} lowPerformanceMode={lowPerformanceMode} motionEnabled={motionEnabled} reducedMotion={reducedMotion}
        immersive={immersive} clickThrough={clickThrough} setClickThrough={setClickThrough} maximized={maximized} toggleMaximize={toggleMaximize}
        pageVisible={pageVisible} windowBackgrounded={windowBackgrounded} compactMode={compactMode} dragging={dragging} channelStripOpen={channelStripOpen}
        visualSettingsOpen={visualSettingsOpen} setVisualSettingsOpen={setVisualSettingsOpen} setQueueOpen={setQueueOpen} closeQueue={closeQueue}
        fileRef={fileRef}
      /> : <WorkspacePage
        page={renderedPage}
        devices={devices}
        deviceId={deviceId}
        deviceError={tm(deviceError)}
        onDevice={(id) => void selectDevice(id)}
        onImport={() => fileRef.current?.click()}
      />}
      </div>

      {showMeters && <MeterPanel visible={pageVisible && !windowBackgrounded} lowPerformance={lowPerformanceMode} format={onlineSession ? "STREAM" : current?.format || ""} device={deviceName} coverUrl={displayCover} name={displayName || ""} artist={displayArtist} playbackState={playbackState} duration={displayDuration} online={onlineSession} />}
      {/* A faint triangle on the meters' edge, shown only when the pointer comes near:
          it folds the meters away, and from the window's right edge brings them back.
          The choice is remembered and the same on every page, size and zoom; the
          fullscreen views (immersive, OBS) have no meters and no toggle. */}
      {!immersiveMode && !state.obsMode && <button type="button"
        className={`meter-edge-toggle ${showMeters ? "expanded" : "collapsed"}`}
        aria-pressed={showMeters}
        aria-label={t(showMeters ? "layout.hideMeters" : "layout.showMeters")}
        title={t(showMeters ? "layout.hideMeters" : "layout.showMeters")}
        onClick={() => setShowMeters(shown => !shown)}><i aria-hidden="true" /></button>}
    </div>

    <TransportBar
      state={state} current={current} displayName={displayName} displayArtist={displayArtist} displayAlbum={displayAlbum} displayCover={displayCover} displayDuration={displayDuration}
      onlineSession={onlineSession} onlinePlaying={onlinePlaying} onlineDirectSource={onlineDirectSource} controlPlaying={controlPlaying} playbackActive={playbackActive}
      controls={controls} openYouTubeWebPlayer={openYouTubeWebPlayer}
      videoActive={videoActive} videoDirect={videoDirect} videoSidebarMode={videoSidebarMode} hdmiDirect={hdmiDirect} directOutputLabel={directOutputLabel}
      shell={shell} fixedShell={fixedShell} shellLight={shellLight} lightSurface={lightSurface} interfaceAccent={interfaceAccent} chromeAccent={chromeAccent}
      effectiveGlowStrength={effectiveGlowStrength} compactMode={compactMode} lowPerformanceMode={lowPerformanceMode} pageVisible={pageVisible} windowBackgrounded={windowBackgrounded}
      lastAudibleVolume={lastAudibleVolume} setChannelStripOpen={setChannelStripOpen}
      vstControl={vstControl} toggleContextualVst={toggleContextualVst} setVstNotice={setVstNotice}
      queueOpen={queueOpen} setQueueOpen={setQueueOpen} setVisualSettingsOpen={setVisualSettingsOpen}
      videoVolumeOpen={videoVolumeOpen} toggleVideoQueue={toggleVideoQueue} toggleVideoVolume={toggleVideoVolume}
    />

    {queueOpen && <QueuePanel onClose={closeQueue} video={videoSidebarMode} />}
    {videoVolumeOpen && videoSidebarControls && <div className="queue-drawer panel video-volume-drawer">
      <div className="queue-title"><div><Volume2 size={18} /> {t("video.sidebar.volume")}</div><button title={t("common.close")} onClick={() => setVideoVolumeOpen(false)}><X size={18} /></button></div>
      {videoSidebarControls}
    </div>}
    <ToastStack>
    <OnlineRackDemoToast />{/* ONLINE-RACK-DEMO: download/decode progress */}
    <ConvertToast />
    <UpdateNotice />
    {activeError && <div className="error-toast" role="status" aria-live="polite"><div><b>{t("common.operationFailed")}</b><ToastText text={tm(activeError)} /></div><button title={t("common.close")} onClick={dismissError}><X /></button></div>}
    {vstNotice && <div className="vst-notice-toast" role="status" aria-live="polite"><Power /><div><b>{t("vst.modeNotice")}</b><span>{vstNotice}</span>
      {vstNotice === t("vst.onlineWebDirect") && <OnlineRackDemoOffer onPrepare={() => void prepareCurrentEntry()} onDone={setVstNotice} />}{/* ONLINE-RACK-DEMO */}
    </div><button title={t("common.close")} onClick={() => setVstNotice("")}><X /></button></div>}
    {outputNotice && <div className="vst-notice-toast output-notice-toast" role="status" aria-live="polite"><Volume2 /><div><b>{t("native.outputNotice")}</b><ToastText text={outputNotice.text} /></div><button title={t("common.close")} onClick={() => setOutputNotice(null)}><X /></button></div>}
    </ToastStack>
    {dragging && !immersiveMode && <div className="drop-overlay"><div><Zap /><b>{t("drop.releaseImport")}</b><span>{t("drop.addToQueue")}</span></div></div>}
    <LibraryMatchTaskHost/>
    {shellDim < 1 && <div className="skin-dimmer" aria-hidden="true" style={{ opacity: 1 - shellDim }} />}
  </main>;
}
