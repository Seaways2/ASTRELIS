import type { MutableRefObject } from "react";
import { CircleStop, Disc3, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";
import { formatTime, type ShellState } from "../app/appShell";
import { WithDisplayTime } from "../app/WithDisplayTime";
import type { TransportControls } from "../hooks/useTransportControls";
import { useI18n } from "../i18n";
import type { Track } from "../types/audio";
import type { resolveSkin } from "../utils/skin";
import { amplitudeToFaderPercent } from "../utils/volumeFaderScale";
import type { VstControlState } from "../utils/vstControl";
import { ChannelStripPopover } from "./ChannelStripPopover";
import { CompactCoverTint } from "./CompactCoverTint";
import { VolumeLevelIcon } from "./VolumeLevelIcon";
import { WaveformTimeline } from "./WaveformTimeline";
import { WithStoreVolume } from "./WithStoreVolume";

interface TransportBarProps {
  state: ShellState; current: Track | undefined; displayName?: string; displayArtist?: string; displayAlbum?: string; displayCover?: string; displayDuration: number;
  onlineSession: boolean; onlinePlaying: boolean; onlineDirectSource: boolean; controlPlaying: boolean; playbackActive: boolean;
  controls: TransportControls; openYouTubeWebPlayer(): void;
  videoActive: boolean; videoDirect: boolean; videoSidebarMode: boolean; hdmiDirect: boolean; directOutputLabel: string;
  shell: ReturnType<typeof resolveSkin>; fixedShell: boolean; shellLight: boolean; lightSurface: string; interfaceAccent: string; chromeAccent: string;
  effectiveGlowStrength: number; compactMode: boolean; lowPerformanceMode: boolean; pageVisible: boolean; windowBackgrounded: boolean;
  lastAudibleVolume: MutableRefObject<number>; setChannelStripOpen(open: boolean): void;
  vstControl: VstControlState; toggleContextualVst(): void; setVstNotice(notice: string): void;
  queueOpen: boolean; setQueueOpen(open: boolean): void; setVisualSettingsOpen(open: boolean): void;
  videoVolumeOpen: boolean; toggleVideoQueue(): void; toggleVideoVolume(): void;
}

/** The player bar: the track, the transport buttons and timeline, the volume and the queue button. */
export function TransportBar({
  state, current, displayName, displayArtist, displayAlbum, displayCover, displayDuration,
  onlineSession, onlinePlaying, onlineDirectSource, controlPlaying, playbackActive, controls, openYouTubeWebPlayer,
  videoActive, videoDirect, videoSidebarMode, hdmiDirect, directOutputLabel,
  shell, fixedShell, shellLight, lightSurface, interfaceAccent, chromeAccent, effectiveGlowStrength, compactMode, lowPerformanceMode,
  pageVisible, windowBackgrounded, lastAudibleVolume, setChannelStripOpen, vstControl, toggleContextualVst, setVstNotice,
  queueOpen, setQueueOpen, setVisualSettingsOpen, videoVolumeOpen, toggleVideoQueue, toggleVideoVolume
}: TransportBarProps) {
  const { t } = useI18n();
  const { next, previous, togglePlayback, stopPlayback, seek, toggleShuffle, toggleRepeat } = controls;
  const { vstControlLocked, vstControlPending, vstControlActive, vstControlLabel, vstControlDetail } = vstControl;
  return <footer className="transport">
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
  </footer>;
}
