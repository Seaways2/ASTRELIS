import { Blend, Copy, Lock, Maximize, Minimize, SlidersHorizontal, Square, X } from "lucide-react";
import type { ShellState } from "../app/appShell";
import type { ImmersiveMode } from "../app/useImmersiveMode";
import { useI18n } from "../i18n";
import { LyricsToggle } from "./NowPlayingLyrics";

/** The buttons over the immersive visualizer, and the sensor that shows them. */
export function ImmersiveActions({
  state, immersive, videoActive, clickThrough, setClickThrough, visualSettingsOpen, setVisualSettingsOpen, setQueueOpen, maximized, toggleMaximize
}: {
  state: ShellState; immersive: ImmersiveMode; videoActive: boolean; clickThrough: boolean; setClickThrough(enabled: boolean): void;
  visualSettingsOpen: boolean; setVisualSettingsOpen(open: boolean): void; setQueueOpen(open: boolean): void;
  maximized: boolean; toggleMaximize(): void;
}) {
  const { t } = useI18n();
  const {
    immersiveControlsVisible, setImmersiveControlsVisible, immersiveSensorHovered, exitImmersiveMode, cancelImmersiveHide,
    scheduleImmersiveHide, immersiveFullscreen, toggleImmersiveFullscreen
  } = immersive;
  return <div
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
  </div>;
}
