import type { RefObject, WheelEventHandler } from "react";
import { Expand, Film, Import, SlidersHorizontal } from "lucide-react";
import type { VideoState } from "../../electron/videoPlayer";
import { visualTransitionTimings, type ShellState } from "../app/appShell";
import type { useCustomBackground } from "../app/useCustomBackground";
import type { ImmersiveMode } from "../app/useImmersiveMode";
// Before VisualizerPicker: their style sheets keep this order in the bundle.
import { VideoView } from "./VideoView";
import { VisualizerPicker } from "../app/VisualizerPicker";
import { VisualTuningPanel } from "../app/VisualTuningPanel";
import { audioEngine } from "../audio/AudioEngine";
import type { VisualizerBackend } from "../hooks/useVisualizerBackend";
import { useI18n } from "../i18n";
import type { Track, VisualizerMode } from "../types/audio";
import type { resolveVisualizerSettings } from "../utils/visualizerSettings";
import type { visualizerBudgetOf } from "../utils/visualQuality";
import { VisualizerCanvas } from "../visualizers/VisualizerCanvas";
import { VisualizerTransition } from "../visualizers/VisualizerTransition";
import { ImmersiveActions } from "./ImmersiveActions";
import { NowPlayingCaption } from "./NowPlayingCaption";
import { LyricsToggle, NowPlayingLyrics } from "./NowPlayingLyrics";

interface NowPlayingStageProps {
  state: ShellState; current: Track | undefined; onlineSession: boolean; displayName?: string; displayArtist?: string; displayCover?: string;
  /** Video: the player, its empty page and the way back to music. */
  videoActive: boolean; videoLanding: boolean; setVideoLanding(shown: boolean): void; videoState?: VideoState; videoPreparing: string;
  videoDirect: boolean; setVideoDirect(direct: boolean): void; videoRackEnabled: boolean; setVideoRack(enabled: boolean): void;
  videoWindowBusy: boolean; detachVideo(): Promise<void>; setLastVideoId(id: string): void; setVideoVolumeOpen(open: boolean): void;
  /** The visualizer and what it draws from. */
  backend: VisualizerBackend; glVisualsAvailable: boolean; switchVisualizer(mode: VisualizerMode): void; handleVisualizerWheel: WheelEventHandler<HTMLElement>;
  visualStopped: boolean; liveOutputActive: boolean; visualSourceKey: string; effectiveVisualSettings: ReturnType<typeof resolveVisualizerSettings>;
  effectiveGlowStrength: number; visualizerBudget: ReturnType<typeof visualizerBudgetOf>; visualizerCalmed: boolean; visualizerInteractive: boolean; visualizerInk: boolean;
  playbackActive: boolean; visualsVisible: boolean; wallpaperShown: boolean; customBackground: ReturnType<typeof useCustomBackground>;
  lowPerformanceMode: boolean; motionEnabled: boolean; reducedMotion: boolean;
  /** The window around it. */
  immersive: ImmersiveMode; clickThrough: boolean; setClickThrough(enabled: boolean): void; maximized: boolean; toggleMaximize(): void;
  pageVisible: boolean; windowBackgrounded: boolean; compactMode: boolean; dragging: boolean; channelStripOpen: boolean;
  visualSettingsOpen: boolean; setVisualSettingsOpen(open: boolean): void; setQueueOpen(open: boolean): void; closeQueue(): void;
  fileRef: RefObject<HTMLInputElement>;
}

/** The Now Playing page: the visualizer or the video, with its head bar, overlays and immersive controls. */
export function NowPlayingStage({
  state, current, onlineSession, displayName, displayArtist, displayCover,
  videoActive, videoLanding, setVideoLanding, videoState, videoPreparing, videoDirect, setVideoDirect, videoRackEnabled, setVideoRack,
  videoWindowBusy, detachVideo, setLastVideoId, setVideoVolumeOpen,
  backend, glVisualsAvailable, switchVisualizer, handleVisualizerWheel, visualStopped, liveOutputActive, visualSourceKey, effectiveVisualSettings,
  effectiveGlowStrength, visualizerBudget, visualizerCalmed, visualizerInteractive, visualizerInk, playbackActive, visualsVisible,
  wallpaperShown, customBackground, lowPerformanceMode, motionEnabled, reducedMotion,
  immersive, clickThrough, setClickThrough, maximized, toggleMaximize, pageVisible, windowBackgrounded, compactMode, dragging, channelStripOpen,
  visualSettingsOpen, setVisualSettingsOpen, setQueueOpen, closeQueue, fileRef
}: NowPlayingStageProps) {
  const { t } = useI18n();
  const { displayedVisualizer, stars, studio, aurora, visualizerAccent, mirrorFailed, glFallbackNote, showGlFallbackNote } = backend;
  const { immersiveMode, setImmersiveMode, immersiveControlsVisible } = immersive;
  return <section className={`center-stage `} onWheel={videoActive ? undefined : handleVisualizerWheel}>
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
      {immersiveMode && <ImmersiveActions state={state} immersive={immersive} videoActive={videoActive}
        clickThrough={clickThrough} setClickThrough={setClickThrough} visualSettingsOpen={visualSettingsOpen}
        setVisualSettingsOpen={setVisualSettingsOpen} setQueueOpen={setQueueOpen} maximized={maximized} toggleMaximize={toggleMaximize} />}
    </div>

  </section>;
}
