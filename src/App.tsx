import { createPortal } from "react-dom";
import { usePawBand } from "./app/usePawBand";
import { CafeSilhouette } from "./components/CafeSilhouette";
import { useSkin } from "./stores/skinStore";
import { skinCaption } from "./components/SkinChooser";
import { LambFigure } from "./components/LambFigure";
import { resolveSkin, skinBrightness } from "./utils/skin";
import { useStudio } from "./app/StudioControls";
import { useStarfieldBackend } from "./app/StarfieldBackend";
import { useAurora } from "./app/AuroraControls";
import { LibraryMatchTaskHost } from "./components/LibraryMatchTaskHost";
import { usePlaybackShortcuts } from "./hooks/usePlaybackShortcuts";
import { nativeStatusReady } from "./utils/nativeStatusReady";
import { useAtmosphereStore } from "./stores/atmosphereStore";
import { VideoView } from "./components/VideoView";
import { VisualizerPicker } from "./app/VisualizerPicker";
import { VisualTuningPanel } from "./app/VisualTuningPanel";
import { isVideoTrack } from "./utils/videoTrack";
import type { VideoState } from "../electron/videoPlayer";
import { prefetchTarget } from "./utils/playbackResources";
import { useCallback, useEffect, useMemo, useRef, useState, type WheelEvent as ReactWheelEvent } from "react";
import {
  Blend, Blocks, CircleStop, Copy, Disc3, Expand, Import, ListMusic, Lock, Maximize, Minimize, Minus,
  Pause, PictureInPicture2, Play, Power, Repeat, Repeat1, Square,
  Shuffle, SkipBack, SkipForward, SlidersHorizontal,
  Film, Volume2, X, Zap
} from "lucide-react";
import { ANALYSIS_FFT_SIZE, LOW_PERFORMANCE_FFT_SIZE, audioEngine } from "./audio/AudioEngine";
import { BackgroundSlideshow } from "./components/BackgroundSlideshow";
import { useCustomBackground } from "./app/useCustomBackground";
import { nextBackgroundIndex } from "./utils/backgroundDisplay";
import { PlaybackExclusion } from "./utils/playbackExclusion";
import { MeterPanel } from "./components/MeterPanel";
import { QueuePanel } from "./components/QueuePanel";
import { VideoChannelStrip } from "./components/VideoChannelStrip";
import { WorkspacePage } from "./components/WorkspacePage";
import { WaveformTimeline } from "./components/WaveformTimeline";
import { AtmosphereLayer } from "./components/AtmosphereLayer";
import { NowPlayingCaption } from "./components/NowPlayingCaption";
import { LyricsToggle, NowPlayingLyrics } from "./components/NowPlayingLyrics";
import { AmbientBackground } from "./components/AmbientBackground";
import { ChannelStripPopover } from "./components/ChannelStripPopover";
import { VolumeLevelIcon } from "./components/VolumeLevelIcon";
import { awaitsDecodedSource, usePlayerStore } from "./stores/playerStore";
import { useShallow } from "zustand/react/shallow";
import { WithStoreVolume } from "./components/WithStoreVolume";
import { formatTime, isAudioFileDrag, modes, nav, selectShellState, visualTransitionTimings, waitForAudioTransition } from "./app/appShell";
import { WithDisplayTime } from "./app/WithDisplayTime";
import { useImmersiveMode } from "./app/useImmersiveMode";
import { useVolumeRouting } from "./app/useVolumeRouting";
import { useWindowPresence } from "./app/useWindowPresence";
import { liveAccentOf, liveVisualizerFed, liveVisualizerShown, useLiveOutputFeed, useLiveOutputInfo, useLiveOutputState } from "./app/useLiveOutput";
import { bindClockToSound, playbackClock, syncClockToSound } from "./app/playbackClock";
import { playingKeyOf, usePlaybackClockFeed } from "./app/usePlaybackClockFeed";
import { lyricsKeyOf } from "./features/lyrics/trackLyrics";
import { encodeLiveScene } from "./live/liveScene";
import { readMetersShown, writeMetersShown } from "./utils/metersShown";
import { toNativeRackPayload, useVstRackStore } from "./stores/vstRackStore";
import type { OutputDevice, Track, VisualizerMode } from "./types/audio";
import { isOnlineStreamTrack } from "./utils/onlineTrack";
import { ONLINE_RACK_DEMO_FALLBACK, markOnlineRackDemoFallback, onlineRackDemoNeedsPrepare, onlineRackDemoReady, withoutOnlineRackDemo } from "./features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import { OnlineRackDemoToast } from "./features/onlineRackDemo/OnlineRackDemoToast"; // ONLINE-RACK-DEMO
import { ToastStack, ToastText } from "./components/ToastStack";
import { ConvertToast } from "./features/audioConvert/ConvertToast";
import { UpdateNotice } from "./components/UpdateCheck";
import { useVisualTuningRequest } from "./stores/visualTuningRequestStore";
import { clearNativeOutputFormat, reportNativeOutputFormat } from "./stores/outputFormatStore";
import { ScrollingTitle } from "./components/ScrollingTitle";
import { CompactCoverTint } from "./components/CompactCoverTint";
import { OnlineRackDemoOffer } from "./features/onlineRackDemo/OnlineRackDemoOffer"; // ONLINE-RACK-DEMO
import { VisualizerTransition } from "./visualizers/VisualizerTransition";
import { VisualizerCanvas } from "./visualizers/VisualizerCanvas";
import { GL_VISUALIZER_MODES } from "./visualizers/visualizerScene";
import { visualizerCalm } from "./visualizers/visualizerCalm";
import { resolveVisualizerSettings } from "./utils/visualizerSettings";
import { visualizerBudgetOf, visualQualityOf } from "./utils/visualQuality";
import { useI18n } from "./i18n";
import type { PageId } from "./types/audio";
import { DARK_THEME_SURFACE, coverAccent, readableAccent } from "./utils/color";
import { pluginWindowAppearanceOf } from "./utils/pluginWindowAppearance";
import { useCoverPalette } from "./app/useCoverPalette";
import { useSteppedAccent } from "./app/useSteppedAccent";
import { useSystemAccent } from "./app/useSystemAccent";
import { useThemeFade } from "./app/useThemeFade";
import { amplitudeToFaderPercent } from "./utils/volumeFaderScale";
import { nativeStatusCompletesTrack, nextQueueIndex, nextQueueIndexAfterEnd, PlaybackEndLatch } from "./utils/playbackEndLatch";
import { bindWebPlaybackEvents } from "./utils/webPlaybackEvents";
import { isNativeEngineLost, nativeEngineLostNotice, nativeOutputNotice, nativeReplyOf, type NativeOutputNotice } from "./utils/nativeEngineNotice";
import {
  probeGpuVisualCapabilities,
  type GpuVisualQuality
} from "./visualizers/gpuVisualRuntime";

/** Titlebar elements with their own click action; a press on them is not a caption press. */
const TITLEBAR_CONTROLS = "button, a, input, select, [role='button']";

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
  const videoTransition = useRef<Promise<unknown>>(Promise.resolve());
  const videoActiveRef = useRef(false);
  const { t, tm, resolvedLanguage } = useI18n();
  const gpuCapabilities = useMemo(probeGpuVisualCapabilities, []);
  const [vstNotice, setVstNotice] = useState("");
  const lightTheme = state.uiSettings.colorMode === "light" || (state.uiSettings.colorMode === "system" && systemLight);
  const lowPerformanceMode = state.uiSettings.lowPerformanceMode;
  const motionEnabled = state.uiSettings.animations && !lowPerformanceMode;
  // Visualizer hover and press effects follow their own setting, and stay off
  // in ECO, in OBS mode (a stray click must not show on stream) and with reduced motion.
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const change = () => setReducedMotion(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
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
  videoActiveRef.current = videoActive;
  const [backgroundMenu,setBackgroundMenu]=useState<{x:number;y:number}|null>(null);
  const nextBackground=useCallback(()=>{
    const s=usePlayerStore.getState(), images=s.uiSettings.backgroundImages;
    if(images.length<2) return;
    const index=images.findIndex(image=>image.url===s.uiSettings.customBackgroundUrl);
    const image=images[nextBackgroundIndex(images.length,index,s.uiSettings.backgroundOrder)];
    s.setUiSetting("customBackgroundPath",image.path);
    s.setUiSetting("customBackgroundUrl",image.url);
    setBackgroundMenu(null);
  },[]);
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
  // The accent source: the chosen colour, the cover's main colour or the Windows
  // accent. The chosen colour (state.accent) is never overwritten and is the
  // fallback without a readable cover. A dynamic accent moves in a few steps.
  const accentSource = state.uiSettings.accentSource;
  const systemAccent = useSystemAccent(accentSource === "system");
  const coverAccentColors = useCoverPalette(displayCover, accentSource === "cover");
  const dynamicAccent = accentSource === "system" ? systemAccent
    : accentSource === "cover" ? (coverAccentColors && coverAccent(coverAccentColors)) ?? undefined
    : undefined;
  const accentTarget = dynamicAccent ?? state.accent;
  // The first dynamic colour after launch is shown at once: easing from the
  // chosen colour to it on every start would only look like a change.
  const [dynamicAccentSettled, setDynamicAccentSettled] = useState(false);
  useEffect(() => { if (dynamicAccent) setDynamicAccentSettled(true); }, [dynamicAccent]);
  // The interface reads the accent as text and icons: a pale accent is darkened
  // on the light window and a deep one lifted on the dark window, just enough
  // to be legible (OKLCH lightness only). useSteppedAccent writes --accent,
  // --accent-raw and --meter-peak onto the shell in a few steps without
  // re-rendering it; everything else takes the final colour once.
  const accentSurface = lightTheme ? lightSurface : DARK_THEME_SURFACE;
  const shellRef = useRef<HTMLElement>(null);
  useSteppedAccent(shellRef, accentTarget, accentSurface,
    accentSource !== "manual" && dynamicAccentSettled && motionEnabled && !reducedMotion);
  const interfaceAccent = useMemo(() => readableAccent(accentTarget, accentSurface), [accentTarget, accentSurface]);
  // The ambient backing keeps the colour as chosen on the dark window (it is no
  // text) and is only deepened on the light one, as before.
  const ambientAccent = useMemo(() => lightTheme ? readableAccent(accentTarget, lightSurface) : accentTarget,
    [lightTheme, accentTarget, lightSurface]);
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
  const previousLocalPlaying = useRef(state.playing);
  const previousOnlinePlaying = useRef(Boolean(state.onlineMedia?.playing));
  const webDirectRouteGeneration = useRef(0);
  const webDirectRouteSession = useRef("");
  const localStopTransition = useRef<Promise<void>>(Promise.resolve());
  const onlineTransportPending = useRef(false);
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
  const previousVideoPlaying = useRef(state.playing);
  // The native output condition last shown, so a poll never repeats it.
  const [outputNotice, setOutputNotice] = useState<NativeOutputNotice | null>(null);
  const outputNoticeId = useRef("");
  const localTrackTransitionGeneration = useRef(0);
  const [queueOpen, setQueueOpen] = useState(false);
  const closeQueue = useCallback(() => setQueueOpen(false), []);
  const [videoVolumeOpen, setVideoVolumeOpen] = useState(false);
  const [devices, setDevices] = useState<OutputDevice[]>([]);
  const [deviceId, setDeviceId] = useState(localStorage.getItem("auralis.output") || "default");
  const [deviceError, setDeviceError] = useState("");
  const [directOutputLabel, setDirectOutputLabel] = useState("");
  const restoredOutput = useRef(false);
  const selectedOutputIdRef = useRef(deviceId);
  const selectedOutputLabelRef = useRef(localStorage.getItem("auralis.output.label") || "");
  const outputFallbackTimerRef = useRef<number | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const lastDragEvent = useRef(0);
  const [visualSettingsOpen, setVisualSettingsOpen] = useState(false);
  const {
    immersiveMode, setImmersiveMode, immersiveControlsVisible, setImmersiveControlsVisible,
    immersiveSensorHovered, exitImmersiveMode, cancelImmersiveHide, scheduleImmersiveHide,
    immersiveFullscreen, immersiveCursorHidden, toggleImmersiveFullscreen, consumeFullscreenEscape
  } = useImmersiveMode({ clickThrough, holdControls: visualSettingsOpen && !videoActive, onEnter: () => { dragDepth.current = 0; setDragging(false); } });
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
  const visualWheelDelta = useRef(0);
  const visualWheelResetTimer = useRef<number | undefined>(undefined);
  const visualWheelLockedUntil = useRef(0);
  const [renderedPage, setRenderedPage] = useState<PageId>(state.activePage);
  // One remembered choice for every page, window size and zoom (metersShown.ts).
  const [showMeters, setShowMeters] = useState(() => readMetersShown(window.localStorage));
  useEffect(() => { writeMetersShown(window.localStorage, showMeters); }, [showMeters]);
  const [pageSwitchPhase, setPageSwitchPhase] = useState<"idle" | "out" | "in">("idle");
  const renderedPageRef = useRef<PageId>(state.activePage);
  const pageSwitchPhaseRef = useRef<"idle" | "out" | "in">("idle");
  const pageSwitchTimer = useRef<number | undefined>(undefined);
  const pageSwitchGeneration = useRef(0);
  const [compactMode, setCompactMode] = useState(false);
  const skin = useSkin(s=>s.active);
  const artReady = useSkin(s=>s.artReady);
  // Immersive mode hides the chrome, but the scene keeps its theme.
  // Only OBS needs the shell out of the transparent capture.
  const shell = state.obsMode ? null : resolveSkin(skin);
  const shellLight = shell?.light ?? lightTheme;
  const chromeAccent = shell?.accent ?? interfaceAccent;
  const fixedShell = !!shell;
  // A fixed theme's own brightness: a black veil over the opaque shell (no filter, which
  // would move fixed menus under the raised paw band and re-render the window each frame).
  const shellDim = shell ? skinBrightness(skin) : 1;
  // A fixed theme hides the wallpaper (skins.css), so nothing may still show or sample it.
  const wallpaperShown = customBackgroundActive && !fixedShell;
  useEffect(()=>{
    if(!wallpaperShown || state.uiSettings.backgroundImages.length<2 || !state.uiSettings.backgroundInterval) return;
    const timer=window.setInterval(nextBackground,state.uiSettings.backgroundInterval*1000);
    return ()=>clearInterval(timer);
  },[wallpaperShown,state.uiSettings.backgroundImages,state.uiSettings.backgroundInterval,state.uiSettings.customBackgroundUrl,nextBackground]);
  useEffect(() => {
    if (!videoActive || renderedPage !== "nowPlaying" || compactMode) setVideoVolumeOpen(false);
  }, [videoActive, renderedPage, compactMode]);
  const atmosphereNeedsAudio = !compactMode && !immersiveMode && !state.obsMode && motionEnabled
    && atmosphere.intensity > 0 && atmosphere.glassEdges && atmosphere.response > 0;
  // An OBS page is connected to live output: it draws the visualizer, so the
  // player stops its own and keeps analysing, also minimized or in the tray.
  const liveOutput = useLiveOutputState();
  const liveOutputActive = liveVisualizerShown(liveOutput);
  const analysisNeeded = playbackActive && (liveVisualizerFed(liveOutput) || (visualsVisible && (
    (!compactMode && (renderedPage === "nowPlaying" || showMeters)) || channelStripOpen || atmosphereNeedsAudio
  )));
  const nativeVstEnabled = useVstRackStore(store => store.nativeEnabled);
  const videoRackItems = useVstRackStore(store => store.videoRack);
  const playbackBackend = useRef<{ trackId?: string; native: boolean; playbackToken?: string; format?: string; onlineSource?: Track["onlineSource"] }>({ native: false });
  const gpuEffectsRequested = state.uiSettings.gpuAccelerationEnabled
    && !lowPerformanceMode
    && !state.obsMode;
  const gpuEffectsActive = gpuEffectsRequested && gpuCapabilities.webgl2;
  // The WebGL2 modes (Particle Bloom) need GPU acceleration and are off in the global low-performance mode;
  // unlike the page effects they also run in OBS output. Unavailable, they show the bar spectrum.
  const glVisualsAvailable = state.uiSettings.gpuAccelerationEnabled && !lowPerformanceMode && gpuCapabilities.webgl2;
  const [visualSeek,setVisualSeek] = useState(0);
  const displayedVisualizer: VisualizerMode = GL_VISUALIZER_MODES.includes(state.visualizer) && !glVisualsAvailable ? "spectrum" : state.visualizer;
  const stars = useStarfieldBackend(displayedVisualizer === "particles", glVisualsAvailable, state.obsMode);
  const [mirrorFailed, setMirrorFailed] = useState(false);
  const workerGL = glVisualsAvailable && !state.obsMode && typeof Worker !== "undefined" &&
    typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function";
  const studio = useStudio(displayedVisualizer,workerGL);
  const visualTheme = shell?.visual ?? accentTarget;
  const aurora = useAurora(displayedVisualizer, visualTheme, displayCover, workerGL && !mirrorFailed);
  const visualizerAccent = aurora.accent;
  useEffect(() => {
    if (!aurora.prefs.liquid || displayedVisualizer !== "mirror") setMirrorFailed(false);
  }, [aurora.prefs.liquid, displayedVisualizer]);
  const [glFallbackNote, setGlFallbackNote] = useState<VisualizerMode>();
  const glFallbackTimer = useRef(0);
  const showGlFallbackNote = useCallback((mode: VisualizerMode) => {
    if (mode === "mirror") setMirrorFailed(true);
    setGlFallbackNote(mode);
    window.clearTimeout(glFallbackTimer.current);
    glFallbackTimer.current = window.setTimeout(() => setGlFallbackNote(undefined), 6000);
  }, []);
  useEffect(() => () => window.clearTimeout(glFallbackTimer.current), []);
  const gpuEffectsQuality: GpuVisualQuality = state.uiSettings.gpuQuality;
  const switchVisualizer = state.setVisualizer;
  const handleVisualizerWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || (event.target as Element).closest(".visual-settings-panel, .visualizer-menu")) return;
    const rawDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(rawDelta) < .5) return;
    event.preventDefault();

    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? Math.max(240, window.innerHeight * .7) : 1;
    const now = performance.now();
    if (now < visualWheelLockedUntil.current) {
      visualWheelDelta.current = 0;
      return;
    }
    visualWheelDelta.current += rawDelta * unit;
    window.clearTimeout(visualWheelResetTimer.current);
    visualWheelResetTimer.current = window.setTimeout(() => { visualWheelDelta.current = 0; }, 160);
    if (Math.abs(visualWheelDelta.current) < 60) return;

    // Modes that cannot draw here (GL without GPU acceleration) are skipped.
    const choices = modes.filter(mode => glVisualsAvailable || !GL_VISUALIZER_MODES.includes(mode.id));
    const currentIndex = Math.max(0, choices.findIndex(mode => mode.id === state.visualizer));
    const direction = visualWheelDelta.current > 0 ? 1 : -1;
    const nextIndex = (currentIndex + direction + choices.length) % choices.length;
    visualWheelDelta.current = 0;
    const timing = visualTransitionTimings[state.uiSettings.visualTransition];
    visualWheelLockedUntil.current = now + timing.out + timing.in + 180;
    switchVisualizer(choices[nextIndex].id);
  }, [state.uiSettings.visualTransition, state.visualizer, switchVisualizer, glVisualsAvailable]);
  useEffect(() => () => window.clearTimeout(visualWheelResetTimer.current), []);
  useEffect(() => {
    const target = state.activePage;
    const generation = ++pageSwitchGeneration.current;
    window.clearTimeout(pageSwitchTimer.current);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    // Native browser views cannot follow renderer CSS transforms or opacity.
    if (!motionEnabled || reducedMotion || target === "online" || renderedPageRef.current === "online") {
      renderedPageRef.current = target;
      setRenderedPage(target);
      pageSwitchPhaseRef.current = "idle";
      setPageSwitchPhase("idle");
      return;
    }

    const timing = visualTransitionTimings[state.uiSettings.visualTransition];
    if (target === renderedPageRef.current) {
      if (pageSwitchPhaseRef.current === "idle") return;
      pageSwitchPhaseRef.current = "in";
      setPageSwitchPhase("in");
      pageSwitchTimer.current = window.setTimeout(() => {
        if (pageSwitchGeneration.current !== generation) return;
        pageSwitchPhaseRef.current = "idle";
        setPageSwitchPhase("idle");
      }, timing.in);
      return;
    }

    pageSwitchPhaseRef.current = "out";
    setPageSwitchPhase("out");
    pageSwitchTimer.current = window.setTimeout(() => {
      if (pageSwitchGeneration.current !== generation) return;
      renderedPageRef.current = target;
      setRenderedPage(target);
      pageSwitchPhaseRef.current = "in";
      setPageSwitchPhase("in");
      pageSwitchTimer.current = window.setTimeout(() => {
        if (pageSwitchGeneration.current !== generation) return;
        pageSwitchPhaseRef.current = "idle";
        setPageSwitchPhase("idle");
      }, timing.in);
    }, timing.out);
  }, [state.activePage, motionEnabled, state.uiSettings.visualTransition]);
  useEffect(() => () => {
    pageSwitchGeneration.current++;
    window.clearTimeout(pageSwitchTimer.current);
  }, []);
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
  const previousHdmiDirect = useRef(false);
  useEffect(() => {
    if (previousHdmiDirect.current && !hdmiDirect) void window.desktop?.nativeAudio.command({ type: "direct-close" });
    previousHdmiDirect.current = hdmiDirect;
    setDirectOutputLabel("");
  }, [hdmiDirect, state.uiSettings.hdmiEndpointId]);
  const vstControlLocked = videoActive || lowPerformanceMode || onlineDirectSource || hdmiDirect;
  const vstControlPending = false;
  const vstControlRequested = onlineDirectSource ? false : nativeVstEnabled;
  const vstControlNativeRequired = Boolean(!onlineDirectSource && vstControlRequested && !state.uiSettings.nativeOutputEnabled);
  const vstControlActive = Boolean((videoActive && videoRackEnabled && !videoDirect) || (!videoActive && !hdmiDirect && !onlineDirectSource && vstControlRequested && state.uiSettings.nativeOutputEnabled));
  const vstControlLabel = videoActive ? (videoRackEnabled && !videoDirect ? "VIDEO · VST" : "VIDEO · VST BYPASS") : hdmiDirect ? "HDMI · DIRECT" : onlineDirectSource
    ? "ONLINE · WEB DIRECT"
    : vstControlLocked
      ? "VST · ECO LOCKED"
    : vstControlNativeRequired
      ? "VST · NATIVE OFF"
      : `VST · LOCAL ${vstControlActive ? "ON" : "OFF"}`;
  const vstControlDetail = videoActive && videoRackEnabled && !videoDirect ? t("video.rackHint") : hdmiDirect ? t("device.hdmiHint") : onlineDirectSource
    ? t("vst.onlineWebDirect")
    : vstControlLocked
      ? t("vst.lowPerformanceNotice")
    : vstControlNativeRequired
      ? t("vst.nativeOutputRequiredChannelHint")
      : `${t("vst.localPlayback")} · ${t(vstControlActive ? "vst.processingOn" : "vst.processingOff")}`;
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
  useEffect(() => { void usePlayerStore.getState().hydrateLibrary(); }, []);
  useEffect(() => {
    void useVstRackStore.getState().initialize();
    // A file opened from Explorer meanwhile may clear the library notice; the
    // kept queue file is worth telling about in any case.
    void usePlayerStore.getState().restoreQueues().then(restored => { if (!restored) setDeviceError(t("queue.restoreFailed")); });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount
  }, []);
  useEffect(() => {
    const dispose = window.desktop?.externalOpen.onFiles(paths => {
      void usePlayerStore.getState().openExternalFiles(paths).then(() => {
        const result = usePlayerStore.getState();
        window.desktop?.externalOpen.report(paths.length, result.playing);
      });
    });
    void window.desktop?.externalOpen.ready();
    return dispose;
  }, []);
  useEffect(() => {
    if ((state.activePage as string) === "均衡器") state.setActivePage("plugins");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a one-off redirect when the page changes
  }, [state.activePage]);
  const toggleMaximize = () => window.desktop?.maximize();
  const [titlebarGrace, setTitlebarGrace] = useState(false);
  const titlebarGraceTimer = useRef<number | undefined>(undefined);
  const releaseTitlebar = useCallback(() => { window.clearTimeout(titlebarGraceTimer.current); setTitlebarGrace(false); }, []);
  const holdTitlebarForDoubleClick = useCallback(() => {
    window.clearTimeout(titlebarGraceTimer.current);
    setTitlebarGrace(true);
    // Windows' default double-click time is 500 ms.
    titlebarGraceTimer.current = window.setTimeout(() => setTitlebarGrace(false), 550);
  }, []);
  useEffect(() => () => window.clearTimeout(titlebarGraceTimer.current), []);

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
  }, [t]);
  // play() was rejected. AbortError: a newer load or pause replaced the
  // request. NotSupportedError: the element reports it through "error".
  const handleWebPlayRejection = useCallback((error: unknown) => {
    const name = (error as { name?: unknown } | undefined)?.name;
    if (name === "AbortError" || name === "NotSupportedError") return;
    usePlayerStore.getState().setPlaying(false);
    setDeviceError(error instanceof Error && error.message ? error.message : t("playback.startFailed"));
  }, [t]);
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
  }, [t]);
  // A native play request failed: a lost host is reported as such, anything
  // else stops with its message.
  const handleNativePlayFailure = useCallback((token: string, error: unknown) => {
    if (isNativeEngineLost(error)) { reportNativeEngineLost(token, error); return; }
    const latest = usePlayerStore.getState();
    const track = latest.tracks[latest.currentIndex];
    if (!track || `${track.id}:${latest.localPlayRequest}` !== token) return;
    latest.setPlaying(false);
    setDeviceError(error instanceof Error && error.message ? error.message : t("playback.startFailed"));
  }, [reportNativeEngineLost, t]);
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
  // ONLINE-RACK-DEMO: the demo or native output was switched on (in settings, or from the VST
  // notice) while an online entry plays web direct: prepare it now, it moves into the rack
  // from where it is. Paused, Play prepares it.
  useEffect(() => {
    const live = usePlayerStore.getState();
    if (live.playing && onlineRackDemoNeedsPrepare(live.tracks[live.currentIndex], live.uiSettings)) void prepareCurrentEntry();
  }, [state.uiSettings.onlineRackDemo, state.uiSettings.nativeOutputEnabled, state.uiSettings.hdmiDirectEnabled, prepareCurrentEntry]);

  const rememberedOutputLabel = (id: string) => {
    if (id === "default") return "";
    return devices.find(device => device.id === id)?.label
      || (id === selectedOutputIdRef.current ? selectedOutputLabelRef.current : "");
  };
  const outputLabelKey = (label: string) => label
    .replace(/^(?:default|communications?|默认|通信|通讯)\s*[-–—:]\s*/i, "")
    .trim()
    .toLocaleLowerCase();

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
  useEffect(() => {
    const fadeMs = lowPerformanceMode || streamOnlineSource ? 0 : state.fadeMs;
    audioEngine.setFade(fadeMs);
    if (nativePlayback)
      void window.desktop?.nativeAudio.command({ type: "fade", durationMs: fadeMs });
  }, [lowPerformanceMode, state.fadeMs, streamOnlineSource, nativePlayback]);
  useEffect(() => {
    audioEngine.setAnalysisDemand(analysisNeeded);
    const fftSize = lowPerformanceMode ? LOW_PERFORMANCE_FFT_SIZE : ANALYSIS_FFT_SIZE;
    audioEngine.setAnalysisConfig(fftSize, lowPerformanceMode ? .58 : state.visualSettings.smoothing);
    window.desktop?.browser.setAnalysisConfig({
      enabled: analysisNeeded,
      fftSize,
      sampleRate: audioEngine.analysisSampleRate
    });
  }, [analysisNeeded, lowPerformanceMode, state.visualSettings.smoothing]);

  useEffect(() => {
    const removeFrame = window.desktop?.browser.onAnalysis(frame => audioEngine.setOnlineAnalysis(frame));
    const removeReset = window.desktop?.browser.onAnalysisReset(() => audioEngine.clearOnlineAnalysis());
    return () => { removeFrame?.(); removeReset?.(); };
  }, []);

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

  useEffect(() => {
    const handleWindowModeKeyDown = (event: KeyboardEvent) => {
      if (videoActiveRef.current && (event.key === "F11" || event.key === "Escape")) {
        event.preventDefault(); if (event.key === "F11") void detachVideo(); return;
      }
      if (event.key === "F11") {
        event.preventDefault();
        if (immersiveMode) {
          void exitImmersiveMode();
        } else {
          state.setActivePage("nowPlaying");
          setVisualSettingsOpen(false);
          setImmersiveMode(true);
        }
      } else if (event.key === "Escape" && immersiveMode) {
        // Escape in fullscreen only leaves fullscreen; the next one leaves immersive mode.
        if (!consumeFullscreenEscape()) void exitImmersiveMode();
      } else if (event.key === "Escape" && state.obsMode) {
        state.setObsMode(false);
      }
    };
    window.addEventListener("keydown", handleWindowModeKeyDown);
    return () => window.removeEventListener("keydown", handleWindowModeKeyDown);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [state.obsMode, immersiveMode, setImmersiveMode, exitImmersiveMode, consumeFullscreenEscape, detachVideo]);
  useEffect(() => {
    void useVstRackStore.getState().setPerformanceSuspended(lowPerformanceMode);
  }, [lowPerformanceMode]);
  useEffect(() => {
    // Wallpaper already has an opaque backing. A second DWM material is
    // invisible inside the page but can show through its transparent corners.
    window.desktop?.setWindowGlass(
      fixedShell || state.obsMode || lowPerformanceMode || customBackgroundActive ? "none" : state.uiSettings.glassMaterial
    );
  }, [fixedShell, state.obsMode, lowPerformanceMode, customBackgroundActive, state.uiSettings.glassMaterial]);
  useEffect(() => {
    // The native plugin windows draw their title bar in the player's theme (open ones repaint).
    window.desktop?.setPluginWindowAppearance?.(pluginWindowAppearanceOf(shellLight, shell?.accent ?? accentTarget, chromeAccent));
  }, [shellLight, shell?.accent, accentTarget, chromeAccent]);
  useEffect(() => {
    // Keep matchMedia on the original source, including system mode. The shell sets its own color-scheme.
    window.desktop?.setColorTheme(state.uiSettings.colorMode);
    document.documentElement.style.colorScheme = lightTheme ? "light" : "dark";
  }, [state.uiSettings.colorMode, lightTheme]);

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
  useEffect(() => {
    const clearDragState = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    const watchdog = window.setInterval(() => {
      if (dragDepth.current > 0 && performance.now() - lastDragEvent.current > 700) clearDragState();
    }, 250);
    window.addEventListener("blur", clearDragState);
    window.addEventListener("dragend", clearDragState);
    window.addEventListener("drop", clearDragState);
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener("blur", clearDragState);
      window.removeEventListener("dragend", clearDragState);
      window.removeEventListener("drop", clearDragState);
    };
  }, []);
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
  useEffect(() => {
    const onlinePlayingNow = Boolean(state.onlineMedia?.playing);
    if (onlinePlayingNow && !previousOnlinePlaying.current) {
      // YouTube owns playback as soon as it starts. Stop both possible local
      // backends; pausing only the HTMLAudioElement leaves the JUCE/VST path live.
      void stopLocalSourceForOnline().catch(error => {
        setDeviceError(error instanceof Error ? error.message : "本地声源停止失败");
      });
  
      audioEngine.useOnlineAnalysis();
    } else if (!onlinePlayingNow && previousOnlinePlaying.current && state.playing) {
      audioEngine.useLocalAnalysis();
    } else if (!onlinePlayingNow && previousOnlinePlaying.current) {
      audioEngine.clearOnlineAnalysis();
    }
    previousOnlinePlaying.current = onlinePlayingNow;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [state.onlineMedia?.playing, stopLocalSourceForOnline]);

  useEffect(() => {
    const shouldOwnDirectRoute = Boolean(state.onlineMedia?.playing);
    if (shouldOwnDirectRoute && !webDirectRouteSession.current) {
      const generation = ++webDirectRouteGeneration.current;
      const sessionId = `web-direct:${generation}`;
      void stopLocalSourceForOnline().then(() => {
        if (generation !== webDirectRouteGeneration.current
          || !usePlayerStore.getState().onlineMedia?.playing) return;
        webDirectRouteSession.current = sessionId;
        void window.desktop?.audioRoute.claim("web-direct", sessionId);
      }).catch(error => setDeviceError(error instanceof Error ? error.message : "Web Direct 路由切换失败"));
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a generation counter, not a DOM node: cleanup must bump its latest value
      return () => { webDirectRouteGeneration.current++; };
    }
    if (!shouldOwnDirectRoute && webDirectRouteSession.current) {
      const sessionId = webDirectRouteSession.current;
      webDirectRouteSession.current = "";
      void window.desktop?.audioRoute.release("web-direct", sessionId);
    }
  }, [state.onlineMedia?.playing, stopLocalSourceForOnline]);

  const selectDevice = async (id: string, options: { silent?: boolean } = {}) => {
    if (!options.silent) setDeviceError("");
    const label = rememberedOutputLabel(id);
    const [localResult, onlineResult] = await Promise.allSettled([
      audioEngine.setOutput(id),
      window.desktop?.browser.setOutput(id === "default" ? "default" : label, id === "default")
    ]);
    const localOk = localResult.status === "fulfilled";
    const onlineOk = onlineResult.status === "fulfilled" && (!onlineResult.value || onlineResult.value.ok);
    if (localOk && onlineOk) {
      selectedOutputIdRef.current = id;
      selectedOutputLabelRef.current = label;
      setDeviceId(id);
      localStorage.setItem("auralis.output", id);
      if (id === "default") localStorage.removeItem("auralis.output.label");
      else if (label) localStorage.setItem("auralis.output.label", label);
    } else if (!options.silent) {
      const localMessage = localResult.status === "rejected" ? localResult.reason?.message : "";
      const onlineMessage = onlineResult.status === "rejected" ? onlineResult.reason?.message : onlineResult.value?.error;
      setDeviceError(localMessage || onlineMessage || "输出设备切换失败");
    }
  };

  useEffect(() => {
    if (!devices.length) return;
    const available = deviceId === "default" || devices.some((device) => device.id === deviceId);
    const selected = devices.find(device => device.id === deviceId);
    if (selected?.label) {
      selectedOutputIdRef.current = deviceId;
      selectedOutputLabelRef.current = selected.label;
      localStorage.setItem("auralis.output.label", selected.label);
    }
    window.clearTimeout(outputFallbackTimerRef.current);
    if (!restoredOutput.current) {
      restoredOutput.current = true;
      if (available) void selectDevice(deviceId, { silent: true });
    }
    if (!available) {
      const expectedDeviceId = deviceId;
      // Device endpoints can disappear briefly while the native backend opens
      // the next track. Confirm against a fresh enumeration before changing
      // the user's persistent output selection.
      outputFallbackTimerRef.current = window.setTimeout(async () => {
        const refreshed = await audioEngine.listOutputs().catch(() => [] as OutputDevice[]);
        setDevices(refreshed);
        if (selectedOutputIdRef.current !== expectedDeviceId) return;
        const restored = refreshed.some(device => device.id === expectedDeviceId);
        if (restored) {
          await selectDevice(expectedDeviceId);
          return;
        }
        const rememberedLabel = selectedOutputLabelRef.current;
        const replacement = rememberedLabel
          ? refreshed.find(device => outputLabelKey(device.label) === outputLabelKey(rememberedLabel))
          : undefined;
        if (replacement) {
          await selectDevice(replacement.id);
          return;
        }
        await selectDevice("default");
        setDeviceError("原输出设备已断开，已自动回退到系统默认输出");
      }, 2500);
    }
    return () => window.clearTimeout(outputFallbackTimerRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed to the device list and selection; selectDevice is recreated every render
  }, [devices, deviceId]);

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

  const importFiles = (files: File[]) => state.addTracks(files);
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
    className={`app-shell ${videoSidebarMode ? `video-layout ${queueOpen ? "video-queue-open" : ""} ${videoVolumeOpen ? "video-volume-open" : ""}` : ""} ${visualsVisible ? "" : "visuals-suspended"} ${shellLight ? "theme-light" : "theme-dark"} ${shellLight ? "visual-light" : ""} ${maximized ? "maximized" : ""} ${titlebarHoldsForDoubleClick ? "popover-open" : ""} ${dragging ? "dragging" : ""} ${state.obsMode ? "obs-mode" : ""} ${!fixedShell && !state.obsMode && !lowPerformanceMode && state.uiSettings.glassMaterial !== "none" ? (!customBackgroundActive ? "native-glass" : "css-glass") : "glass-off"} ${immersiveMode ? "immersive-mode" : ""} ${immersiveMode && immersiveFullscreen ? "immersive-fullscreen" : ""} ${immersiveCursorHidden ? "immersive-cursor-hidden" : ""} ${compactMode ? "compact-mode" : ""} ${!fixedShell && customBackgroundActive ? "has-custom-background" : ""} ${motionEnabled ? "" : "animations-off"} ${lowPerformanceMode ? "low-performance-mode" : ""} ${gpuEffectsActive ? `gpu-effects-on gpu-effects-${gpuEffectsQuality}` : ""}`}
    style={{
      ...(shell && {
        "--ear-band":band * 100 + "vh", "--skin-base":shell.base, "--skin-panel":shell.panel, "--skin-text":shell.text, "--skin-muted":shell.muted,
        "--skin-accent":shell.accent, "--skin-button":shell.button, "--skin-wave":shell.wave
      }),
      "--window-opacity": fixedShell || lowPerformanceMode ? 1 : state.uiSettings.windowOpacity,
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
    onDragEnter={(event) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (immersiveMode) {
        dragDepth.current = 0;
        setDragging(false);
        return;
      }
      dragDepth.current += 1;
      lastDragEvent.current = performance.now();
      setDragging(true);
    }}
    onDragOver={(event) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (immersiveMode) return;
      lastDragEvent.current = performance.now();
      if (!dragging) setDragging(true);
    }}
    onDragLeave={(event) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      lastDragEvent.current = performance.now();
      if (dragDepth.current === 0) setDragging(false);
    }}
    onDrop={(event) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (immersiveMode) return;
      importFiles(Array.from(event.dataTransfer.files));
    }}
  >
    <AmbientBackground enabled={!state.obsMode && !lowPerformanceMode}
      accent={ambientAccent} light={lightTheme} lightSurface={lightSurface}
      opacity={state.uiSettings.windowOpacity} customBackground={customBackgroundActive}
      gpu={gpuEffectsActive} quality={gpuEffectsQuality} />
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
    <header className="titlebar"
      onDoubleClick={event => { if (titlebarGrace && !(event.target as Element).closest(TITLEBAR_CONTROLS)) { releaseTitlebar(); toggleMaximize(); } }}>
      <div className="brand">
        <div className="brand-lockup" role="img" aria-label="ASTRELIS" />
      </div>
      <div className="now-status"><i /><div className="now-status-copy"><span>{shell ? skinCaption(skin.themeFamily) : "NOW PLAYING"}</span>{compactMode ? <ScrollingTitle text={displayName || t("common.waitingAudio")} /> : <b>{displayName || t("common.waitingAudio")}</b>}</div>
        {ears && !band && !maximized && <div className="skin-ears" aria-hidden="true"><i/><i/></div>}
      </div>
      <div
        className={`titlebar-vst-mode ${vstControlActive ? "active" : ""} ${vstControlPending ? "pending" : ""} ${vstControlLocked ? "locked" : ""} ${vstControlNativeRequired ? "native-required" : ""}`}
        title={vstControlDetail}
        role="status"
        aria-live="polite"
        aria-label={vstControlDetail}
      ><Blocks /><span>{vstControlLabel}</span><i /></div>
      <div className="window-actions">
        <button className={`compact-toggle ${compactMode ? "active" : ""}`} title={t(compactMode ? "common.exitCompactMode" : "common.compactMode")} onDoubleClick={(e) => e.stopPropagation()} onClick={() => {
          const enabled = !compactMode;
          setCompactMode(enabled);
          window.desktop?.setCompact(enabled);
        }}><PictureInPicture2 /></button>
        <button className="window-minimize" title={t("common.minimize")} onDoubleClick={(e) => e.stopPropagation()} onClick={() => window.desktop?.minimize()}><Minus /></button>
        <button className="window-maximize" title={t(maximized ? "common.restore" : "common.maximize")} onDoubleClick={(e) => e.stopPropagation()} onClick={toggleMaximize}>{maximized ? <Copy /> : <Square />}</button>
        <button title={t("common.close")} className="close" onDoubleClick={(e) => e.stopPropagation()} onClick={() => window.desktop?.close()}><X /></button>
      </div>
    </header>
    {immersiveMode && !immersiveFullscreen && <div
      className="immersive-drag-zone"
      title={t("visual.dragMaxRestore")}
    />}
    {/* Keep the upper grips mounted if the ears fold during a drag. */}
    {!maximized && !immersiveFullscreen && (immersiveMode
      ? ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
      : ears && !compactMode ? ["n", "ne", "nw"] : []).map(edge => <div
      key={edge}
      className={`immersive-resize-handle resize-${edge}`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        window.desktop?.beginResize(edge);
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if ((event.buttons & 1) === 0) {
          event.currentTarget.releasePointerCapture(event.pointerId);
          window.desktop?.endResize();
        } else window.desktop?.resizeTo();
      }}
      onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); window.desktop?.endResize(); }}
      onPointerCancel={() => window.desktop?.endResize()}
      onLostPointerCapture={() => window.desktop?.endResize()}
    />)}

    <div className={`workspace ${showMeters ? "" : "workspace-focus"}`} onContextMenu={e=>{
      if(renderedPage!=="nowPlaying" || !wallpaperShown || state.uiSettings.backgroundImages.length<2) return;
      e.preventDefault();setBackgroundMenu({x:Math.max(0,Math.min(e.clientX,window.innerWidth-180)),y:Math.max(0,Math.min(e.clientY,window.innerHeight-50))});
    }}>
      <aside className="sidebar">
        <nav>{nav.map(([Icon, id, key]) => <button className={state.activePage === id ? "active" : ""} onClick={() => {
          if (id === "plugins" && !state.requestNativeOutputForVst()) return;
          state.setActivePage(id as PageId);
        }} key={id} title={t(key)} aria-current={state.activePage === id ? "page" : undefined}><Icon /><span>{t(key)}</span></button>)}</nav>
        {shell && artReady && <div aria-hidden="true" className="skin-figure">
          {skin.themeFamily === "pawCafe" ? <><span className="cafe-crate" /><CafeSilhouette /></>
            : skin.themeFamily === "lamb" ? <LambFigure /> : <i />}
        </div>}
        <div className="sidebar-bottom">
          <button className="import-button resume-video-button" title={t("video.title")} onClick={() => {
            state.switchQueue("video");
            const tracks = usePlayerStore.getState().tracks;
            const previous = tracks.findIndex(track => track.id === lastVideoId && isVideoTrack(track));
            const index = previous >= 0 ? previous : tracks.findIndex(isVideoTrack);
            closeQueue(); setChannelStripOpen(false); state.setActivePage("nowPlaying");
            if (index >= 0) { setVideoLanding(false); void state.playTrack(index); }
            else { state.setPlaying(false); state.setCurrentIndex(-1); state.setTiming(0, 0); setVideoLanding(true); }
          }}><Film /> {t("video.title")}</button>
          <button className="import-button file-import-button" onClick={() => fileRef.current?.click()}><Import /> {t("common.importFiles")}</button>
          <input ref={fileRef} type="file" multiple accept="audio/*,video/*,.mp4,.mkv,.mov,.m4v,.webm,.avi,.ts,.m2ts,.mpg,.mpeg,.wmv,.asf,.flv,.ogv,.3gp,.3g2,.f4v,.vob,.mxf,.rm,.rmvb,.mts,.m2t,.m1v,.m2v,.divx,.mpe,.m2p,.qt,.tp,.trp,.vro,.mpv,.flac,.m4a,.ape,.dsf,.aiff,.aif,.opus,.wma,.dts,.ac3,.eac3,.wv,.tta" hidden onChange={(event) => { void importFiles(Array.from(event.target.files || [])); event.target.value = ""; }} />
        </div>
      </aside>

      <div className={`workspace-page-transition ${state.activePage === "online" || renderedPage === "online" ? "native-browser-page" : ""} page-transition-${state.uiSettings.visualTransition} ${pageSwitchPhase === "idle" ? "" : `page-switch-${pageSwitchPhase}`}`}>
      {renderedPage === "nowPlaying" ? <section className={`center-stage `} onWheel={videoActive ? undefined : handleVisualizerWheel}>
        <div className="visual-head">
          <div><span className="eyebrow">{videoActive ? "VIDEO PLAYBACK" : "REALTIME ANALYSIS"}</span><b>{t(videoActive ? "video.title" : "visual.title")}</b></div>
          <div className="visual-head-actions" >
            {!videoActive && <VisualizerPicker mode={displayedVisualizer} glAvailable={glVisualsAvailable} onSelect={switchVisualizer} />}
            <LyricsToggle hidden={videoActive} />
            <button style={videoActive ? {display:"none"} : undefined} className={`visual-tune-toggle visual-settings-trigger ${visualSettingsOpen ? "active" : ""}`} title={t("visual.tune")} onClick={() => { if (!visualSettingsOpen) setQueueOpen(false); setVisualSettingsOpen(!visualSettingsOpen); }}><SlidersHorizontal /></button>
            <button className="visual-tune-toggle" title={`${t(videoActive ? "video.fullscreen" : "visual.immersive")}（F11）`} onClick={() => { setVisualSettingsOpen(false); if (videoActive) void detachVideo(); else setImmersiveMode(true); }}><Expand /></button>
          </div>
        </div>
        <div className={`visual-area visual-mode-${displayedVisualizer} visual-transition-${state.uiSettings.visualTransition} ${visualStopped && displayedVisualizer !== "studioVu" ? "visual-stopped" : ""} ${liveOutputActive ? "visual-live-output" : ""}`}>
          {videoLanding ? <div className="video-empty-mode"><Film /><h2>{t("video.title")}</h2><p>{t("video.empty")}</p><div><button className="import-button" onClick={() => fileRef.current?.click()}><Import />{t("common.importFiles")}</button><button onClick={() => { setVideoLanding(false); closeQueue(); setVideoVolumeOpen(false); state.switchQueue("music"); state.setActivePage("nowPlaying"); }}>{t("video.return")}</button></div></div> : videoActive ? <VideoView preparing={videoPreparing} onFullscreen={()=>void detachVideo()} windowBusy={videoWindowBusy} onBack={() => { if (current) setLastVideoId(current.id); state.setPlaying(false); closeQueue(); setVideoVolumeOpen(false); state.switchQueue("music"); state.setActivePage("library"); }} state={videoState} direct={videoDirect} setDirect={setVideoDirect} rackEnabled={videoRackEnabled} setRackEnabled={setVideoRack} visible={pageVisible && !windowBackgrounded && !channelStripOpen && !dragging && !compactMode} /> : <VisualizerTransition id={`${displayedVisualizer}-${immersiveMode}`} duration={motionEnabled && !reducedMotion ? visualTransitionTimings[state.uiSettings.visualTransition].in : 0}>
            <VisualizerCanvas mode={displayedVisualizer} onFallback={showGlFallbackNote} accent={visualizerAccent} audioSource={audioEngine} stopped={displayedVisualizer === "studioVu" && visualStopped} sourceKey={visualSourceKey} gpuStars={stars.enabled} starDepth={stars.enabled ? stars.depth : undefined} onStarsReady={stars.onReady} studio={studio.options} onBackendFailure={stars.enabled ? stars.fail : studio.fail} key={aurora.options?.liquid ? "liquid" : "standard"} aurora={aurora.options} settings={effectiveVisualSettings} glowStrength={effectiveGlowStrength} playbackActive={lowPerformanceMode ? false : playbackActive} visible={visualsVisible && !liveOutputActive} backgroundUrl={wallpaperShown && customBackground.url ? customBackground.url : undefined} backgroundFocusX={customBackground.position.x} backgroundFocusY={customBackground.position.y} backgroundBrightness={1} backgroundOpacity={state.uiSettings.backgroundOpacity} playing={playbackActive} calm={visualizerCalmed} budget={visualizerBudget} interactive={visualizerInteractive} ink={visualizerInk} />
          </VisualizerTransition>}
          {!videoActive && !videoLanding && liveOutputActive && <div className="visual-live-note" role="status">{t("liveOutput.drawingElsewhere")}</div>}
          {!videoActive && glFallbackNote === displayedVisualizer && (glFallbackNote !== "mirror" || mirrorFailed) && <div className="visual-gl-note" role="status">{mirrorFailed ? t("aurora.fallback") : t("visual.glFailed")}</div>}
          {!videoActive && visualSettingsOpen && <VisualTuningPanel studio={studio} stars={stars} aurora={aurora} key={displayedVisualizer} mode={displayedVisualizer} onClose={() => setVisualSettingsOpen(false)} />}
          {/* Synced lyrics of the current queue entry (not for videos, the YouTube web player or OBS output). */}
          {!videoActive && !videoLanding && !state.obsMode && <NowPlayingLyrics track={onlineSession ? undefined : current} />}
          {/* Immersive and fullscreen hide the player bar: a card names the track after each change. Not in OBS output. */}
          {immersiveMode && !state.obsMode && !videoActive && <NowPlayingCaption trackKey={onlineSession ? `online|${displayName}` : current?.id || ""}
            title={displayName} artist={displayArtist} cover={displayCover} wake={immersiveControlsVisible} />}
          {immersiveMode && <div
            className="immersive-actions-sensor"
            aria-label={t("visual.sensor")}
            onMouseEnter={() => {
              immersiveSensorHovered.current = true;
              // In fullscreen resting on the controls still hides them (useImmersiveMode), unless locked.
              if (immersiveFullscreen && !clickThrough) scheduleImmersiveHide(); else cancelImmersiveHide();
              setImmersiveControlsVisible(true);
              if (clickThrough) window.desktop?.setClickThroughBypass(true);
            }}
            onMouseLeave={() => {
              immersiveSensorHovered.current = false;
              if (clickThrough) window.desktop?.setClickThroughBypass(false);
              scheduleImmersiveHide();
            }}
          >
            {immersiveControlsVisible && <div className="immersive-actions">
              <button
                className={`visual-settings-trigger ${visualSettingsOpen ? "active" : ""}`}
                title={t("visual.tune")}
                onClick={() => {
                  const open = !visualSettingsOpen;
                  setVisualSettingsOpen(open);
                  if (open) setQueueOpen(false);
                  setImmersiveControlsVisible(true);
                  if (open && clickThrough) {
                    setClickThrough(false);
                    window.desktop?.setClickThrough(false);
                  }
                }}
              ><SlidersHorizontal /></button>
              <LyricsToggle hidden={videoActive || state.obsMode} className="" />
              <button className={state.obsMode ? "active" : ""} title={t("visual.obsTransparent")} onClick={() => state.setObsMode(!state.obsMode)}><Blend /></button>
              {/* Locks in fullscreen too: a transparent fullscreen window, locked, is a desktop background. */}
              <button
                className={clickThrough ? "active locked" : ""}
                title={`${t(clickThrough ? "visual.unlockClickThrough" : "visual.lockClickThrough")}（Ctrl+Shift+L）`}
                onClick={() => {
                  const enabled = !clickThrough;
                  setClickThrough(enabled);
                  setImmersiveControlsVisible(true);
                  window.desktop?.setClickThrough(enabled);
                }}
              ><Lock /></button>
              <button className={immersiveFullscreen ? "active" : ""} title={t(immersiveFullscreen ? "visual.exitFullscreen" : "visual.fullscreen")} aria-pressed={immersiveFullscreen} onDoubleClick={(event) => event.stopPropagation()} onClick={() => void toggleImmersiveFullscreen()}>{immersiveFullscreen ? <Minimize /> : <Maximize />}</button>
              {!immersiveFullscreen && <button title={t(maximized ? "visual.restore" : "visual.maximize")} onDoubleClick={(event) => event.stopPropagation()} onClick={toggleMaximize}>{maximized ? <Copy /> : <Square />}</button>}
              <button title={`${t("visual.exitImmersive")}（${immersiveFullscreen ? "F11" : "Esc / F11"}）`} onClick={() => void exitImmersiveMode()}><X /></button>
            </div>}
          </div>}
        </div>

      </section> : <WorkspacePage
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

    <footer className="transport">
      {compactMode && !shell && <CompactCoverTint cover={displayCover} accent={interfaceAccent} />}
      <div className="transport-track">
        <div className="transport-art">{displayCover ? <img src={displayCover} alt="" /> : <Disc3 />}</div>
        <div className="transport-track-copy"><span>{onlineSession ? "STREAM" : current?.format || "CURRENT TRACK"}</span><b title={displayName || ""}>{displayName || t("common.waitingAudio")}</b><small title={`${displayArtist || ""} · ${displayAlbum || ""}`}>{displayName ? `${displayArtist} · ${displayAlbum}` : t("common.dropOrLibrary")}</small></div>
      </div>
      <div className="transport-console">
        <div className="controls">
          {onlineSession ? <button style={{ width: "auto", padding: "0 16px", whiteSpace: "nowrap" }} onClick={openYouTubeWebPlayer}>{t("online.openYoutube")}</button> : <>
          <button className={!onlineSession && state.shuffle ? "active" : ""} title={t("common.shuffle")} onClick={toggleShuffle}><Shuffle /></button>
          <button title={t("common.previous")} onClick={previous}><SkipBack /></button>
          <button disabled={!current && !onlineSession} title={t(onlineSession ? "common.pause" : "common.stop")} onClick={stopPlayback}><CircleStop /></button>
          <button className="play" disabled={!current && !onlineSession} title={t(controlPlaying ? "common.pause" : "common.play")} onClick={togglePlayback}>{controlPlaying ? <Pause /> : <Play />}</button>
          <button title={t("common.next")} onClick={next}><SkipForward /></button>
          <button className={!onlineSession && state.repeat !== "off" ? "active" : ""} title={t("common.repeat")} onClick={toggleRepeat}>{!onlineSession && state.repeat === "one" ? <Repeat1 /> : <Repeat />}</button>
          </>}
        </div>
        <div className="transport-progress">
          <WithDisplayTime online={onlineSession}>{displayTime => <>
          <time>{formatTime(displayTime)}</time>
          <div className="timeline transport-timeline"><WaveformTimeline videoHandle={videoActive && !onlineSession} url={onlineSession || videoActive ? undefined : current?.url} sourcePath={onlineSession || videoActive ? undefined : current?.sourcePath || current?.nativePath} liveKey={onlineSession ? state.onlineMedia?.trackId || undefined : undefined} readOnly={onlineSession} livePlaying={onlinePlaying} currentTime={displayTime} duration={displayDuration} accent={shell?.wave ?? interfaceAccent} lowPerformance={lowPerformanceMode} onSeek={seek} /></div>
          </>}</WithDisplayTime>
          <time>{onlineSession && displayDuration <= 0 ? "--:--" : formatTime(displayDuration)}</time>
          {videoSidebarMode || videoActive ? null : (compactMode && !hdmiDirect) ? <WithStoreVolume>{(volume, muted) => <label className="compact-volume" title={`${t("channel.mainVolume")} ${muted ? 0 : Math.round(volume * 100)}%`}>
            <button type="button" disabled={videoActive && videoDirect} aria-label={t(muted ? "common.unmute" : "common.mute")} onClick={() => state.setMuted(!muted)}>
              <VolumeLevelIcon volume={volume} muted={muted} />
            </button>
            <input style={{ "--volume-fill": (muted ? 0 : volume * 100) + "%" } as React.CSSProperties} disabled={videoActive && videoDirect} aria-label={t("channel.mainVolume")} type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} onChange={event => {
              const nextVolume = Number(event.target.value);
              state.setVolume(nextVolume);
              state.setMuted(nextVolume <= .001);
            }} />
          </label>}</WithStoreVolume> : <WithStoreVolume>{(volume, muted) => <ChannelStripPopover
            onOpenChange={setChannelStripOpen}
            direct={videoActive ? videoDirect : hdmiDirect}
            directLabel={directOutputLabel}
            onOpenOutput={() => state.setActivePage("devices")}
            visible={pageVisible && !windowBackgrounded}
            volume={volume}
            muted={muted}
            restoreVolume={lastAudibleVolume.current}
            accent={chromeAccent}
            glowStrength={effectiveGlowStrength}
            windowOpacity={fixedShell || lowPerformanceMode ? 1 : state.uiSettings.windowOpacity}
            lightSurface={lightSurface}
            lowPerformance={lowPerformanceMode}
            light={shellLight}
            vstModeActive={vstControlActive}
            vstModePending={vstControlPending}
            vstModeLocked={vstControlLocked}
            vstModeLabel={vstControlLabel}
            vstModeDetail={vstControlDetail}
            vstAccessAvailable={!videoActive && !onlineDirectSource && state.uiSettings.nativeOutputEnabled}
            onVolume={state.setVolume}
            onMuted={state.setMuted}
            onToggleVstMode={toggleContextualVst}
            onOpenRack={() => {
              if (onlineDirectSource) {
                setVstNotice(t("vst.onlineWebDirect"));
                return;
              }
              if (!state.requestNativeOutputForVst()) return;
              state.setActivePage("plugins");
            }}
            onRequestVstAccess={() => {
              if (onlineDirectSource) {
                setVstNotice(t("vst.onlineWebDirect"));
                return;
              }
              state.requestNativeOutputForVst();
            }}
          />}</WithStoreVolume>}
        </div>
      </div>
      <div className="transport-actions">
        {videoSidebarMode ? <div className={`transport-status-card video-transport-status ${playbackActive ? "active" : "idle"}`}>
          <i aria-hidden="true" />
          <span className="playback-queue-status"><span>PLAYBACK</span><b>{state.playing ? "RUNNING" : "STANDBY"}</b></span>
          <div className="video-transport-buttons">
            <button type="button" className={`video-queue-trigger ${queueOpen ? "active" : ""}`} title={`${t("nav.playlist")} · ${state.tracks.length}`} aria-label={`${t("nav.playlist")} · ${state.tracks.length}`} aria-expanded={queueOpen} onClick={toggleVideoQueue}><ListMusic /><span>{t("video.sidebar.list")}</span></button>
            <WithStoreVolume>{(volume, muted) => <button type="button" className={`video-volume-trigger ${videoVolumeOpen ? "active" : ""}`} title={`${t("video.sidebar.volume")} · ${muted ? 0 : amplitudeToFaderPercent(volume)}%`} aria-label={t("video.sidebar.volume")} aria-expanded={videoVolumeOpen} onClick={toggleVideoVolume}><VolumeLevelIcon volume={volume} muted={muted} /><span>{t("video.sidebar.volume")}</span></button>}</WithStoreVolume>
          </div>
        </div> : <button className={`transport-status-card playback-queue-button ${playbackActive ? "active" : "idle"}`} title={t("queue.title")} aria-label={`${t("queue.title")} · ${state.tracks.length}`} aria-expanded={queueOpen} onClick={() => { if (!queueOpen) setVisualSettingsOpen(false); setQueueOpen(!queueOpen); }}>
          <i aria-hidden="true" />
          <span className="playback-queue-status"><span>PLAYBACK</span><b>{onlinePlaying ? "STREAMING" : state.playing ? "RUNNING" : "STANDBY"}</b></span>
          <span className="playback-queue-summary"><ListMusic aria-hidden="true" /><span className="playback-queue-count">{state.tracks.length}</span></span>
        </button>}
      </div>
    </footer>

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
