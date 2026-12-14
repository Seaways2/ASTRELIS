import { X } from "lucide-react";
import { useI18n } from "../i18n";
import { defaultVisualizerSettings, usePlayerStore } from "../stores/playerStore";
import { Hint } from "../components/Hint";
import { usePrefersReducedMotion, visualizerCalm } from "../visualizers/visualizerCalm";
import { VisualReactionSliders } from "../components/VisualReactionSliders";
import { VU_REFERENCE_OPTIONS } from "../visualizers/vuBallistics";

import type { VisualizerMode } from "../types/audio";
import { visualControlsFor } from "../utils/visualizerSettings";

const ranges = {
  smoothing: ["visual.smoothing", 0, .98, .01],
  sensitivity: ["visual.sensitivity", .5, 2, .05],
  barCount: ["visual.bars", 24, 160, 2],
  barOpacity: ["visual.barOpacity", 0, 1, .05],
  lineWidth: ["visual.lineWidth", .5, 4, .1],
  animationSpeed: ["visual.speed", .25, 2, .05],
  decaySpeed: ["visual.decay", .05, 1, .05],
  peakHoldMs: ["visual.peakHold", 0, 2000, 50],
  auroraSpeed: ["visual.speed", .25, 3, .05],
  auroraCurl: ["visual.auroraCurl", 0, 1.6, .05],
  auroraSpan: ["visual.auroraSpan", 0, 1.4, .05]
} as const;

function format(key: keyof typeof ranges, value: number) {
  switch (key) {
    case "barCount": return value;
    case "barOpacity": return Math.round(value * 100) + "%";
    case "smoothing": return value.toFixed(2);
    case "lineWidth": return value.toFixed(1);
    case "decaySpeed": return value.toFixed(2) + "/s";
    case "peakHoldMs": return value + " ms";
    default: return value.toFixed(2) + "×";
  }
}

export function VisualTuningPanel({ mode, onClose }: { mode: VisualizerMode; onClose: () => void }) {
  const { t } = useI18n();
  const keys = visualControlsFor(mode);
  const visualSettings = usePlayerStore(store => store.visualSettings);
  const setVisualSetting = usePlayerStore(store => store.setVisualSetting);
  const resetVisualSettings = usePlayerStore(store => store.resetVisualSettings);
  const state = { visualSettings, setVisualSetting };
  // Calm visuals are on: say why the flashes and waves are softer than the sliders suggest.
  const animations = usePlayerStore(store => store.uiSettings.animations);
  const obsMode = usePlayerStore(store => store.obsMode);
  const calm = visualizerCalm(animations, usePrefersReducedMotion(), obsMode);
  function control(key: typeof keys[number]) {
    switch (key) {
      case "linearSpectrum":
        return <label key={key} className="visual-settings-toggle"><span>{t("visual.linearSpectrum")}<Hint>{t("visual.linearSpectrumHint")}</Hint></span><input type="checkbox" checked={state.visualSettings.linearSpectrum} onChange={(e) => state.setVisualSetting("linearSpectrum", e.target.checked)} /></label>;
      case "vuReference":
        return <label key={key} className="visual-settings-select"><span>{t("visual.vuReference")}<Hint>{t("visual.vuReferenceHint")}</Hint></span>
            <select value={state.visualSettings.vuReference} onChange={(e) => state.setVisualSetting("vuReference", Number(e.target.value))}>
              {VU_REFERENCE_OPTIONS.map(level => <option key={level} value={level}>{`${level} dBFS = 0 VU`}</option>)}
            </select>
          </label>;
      case "flashStrength":
      case "glintAmount":
      case "accentShare":
        return <VisualReactionSliders key={key} variant="panel" only={key} />;
      case "pointerInteraction":
        return <label key={key} className="visual-settings-toggle"><span>{t("visual.pointer")}<Hint>{t("visual.pointerHint")}</Hint></span><input type="checkbox" checked={state.visualSettings.pointerInteraction} onChange={(e) => state.setVisualSetting("pointerInteraction", e.target.checked)} /></label>;
      case "pointerStrength":
        return <label key={key}><span>{t("visual.pointerStrength")} <b>{state.visualSettings.pointerStrength.toFixed(2)}×</b></span><input type="range" min=".25" max="2" step=".05" disabled={!state.visualSettings.pointerInteraction} value={state.visualSettings.pointerStrength} onDoubleClick={() => state.setVisualSetting("pointerStrength", 1)} onChange={(e) => state.setVisualSetting("pointerStrength", Number(e.target.value))} /></label>;
      default: {
        const [label, min, max, step] = ranges[key];
        const value = visualSettings[key];
        return <label key={key}><span>{t(label)} <b>{format(key, value)}</b></span>
          <input type="range" aria-label={t(label)} min={min} max={max} step={step} value={value}
            onDoubleClick={() => setVisualSetting(key, defaultVisualizerSettings[key])}
            onChange={e => setVisualSetting(key, Number(e.target.value))} />
        </label>;
      }
    }
  }

  return <div className="visual-settings-panel panel">
    <div className="visual-settings-title">
      <div><span className="eyebrow">{t("visual.tune")}</span><b>{t(`mode.${mode}`)}</b></div>
      <button aria-label={t("common.close")} onClick={onClose}><X /></button>
    </div>
    {calm && <p className="visual-calm-note">{t("visual.calmNote")}</p>}
    {keys.slice(0, 5).map(control)}
    {keys.length > 5 && <details>
      <summary>{t("visual.more")}</summary>
      {keys.slice(5).map(control)}
    </details>}
    <button className="visual-reset" onClick={() => resetVisualSettings(keys)}>{t("visual.resetPanel")}</button>
  </div>;
}
