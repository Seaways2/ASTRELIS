import { StudioControls, type useStudio } from "./StudioControls";
import { StarfieldBackend, type useStarfieldBackend } from "./StarfieldBackend";
import { AuroraControls, type AuroraState } from "./AuroraControls";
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
  mechanicalDecaySpeed: ["visual.decay", .05, 5, .05],
  mechanicalDamping: ["visual.mechanicalDamping", 0.55, 1.2, 0.01],
  mechanicalStroke: ["visual.mechanicalStroke", 0.4, 1.6, 0.05],
  sandGather: ["visual.sandGather", 0.5, 2, 0.05],
  sandScatter: ["visual.sandScatter", 0, 1.5, 0.05],
  fluidViscosity: ["visual.fluidViscosity", 0.5, 1.8, 0.05],
  fluidSharpness: ["visual.fluidSharpness", 0.8, 2.5, 0.05],
  floatViscosity: ["visual.floatViscosity", .55, 1.8, .05],
  historySeconds: ["visual.historySeconds", 3, 10, 1],
  ridgeHeight: ["visual.ridgeHeight", 0.4, 1.6, 0.05],
  petalOpening: ["visual.petalOpening", 0.25, 1.6, 0.05],
  pollenGain: ["visual.pollenGain", 0, 2, 0.05],
  tunnelSpeed: ["visual.tunnelSpeed", 0.25, 2, 0.05],
  tunnelTwist: ["visual.tunnelTwist", 0, 2, 0.05],
  cloudMotion: ["visual.cloudMotion", 0.25, 2, 0.05],
  cloudDust: ["visual.cloudDust", 0, 2, 0.05],
  spinRate: ["visual.spinRate", 0.4, 2, 0.05],
  beamGain: ["visual.beamGain", 0.2, 1.6, 0.05],
  reedSeconds: ["visual.reedSeconds", 0.15, 1.5, 0.05],
  reedGain: ["visual.reedGain", 0.4, 2, 0.05],
  floatStretch: ["visual.floatStretch", .35, 1.6, .05],
  auroraCurl: ["visual.auroraCurl", 0, 1.6, .05],
  auroraSpan: ["visual.auroraSpan", 0, 1.4, .05]
} as const;

function format(key: keyof typeof ranges, value: number) {
  switch (key) {
    case "historySeconds":
    case "reedSeconds": return value + " s";
    case "barCount": return value;
    case "barOpacity": return Math.round(value * 100) + "%";
    case "smoothing": return value.toFixed(2);
    case "lineWidth": return value.toFixed(1);
    case "mechanicalDecaySpeed":
    case "decaySpeed": return value.toFixed(2) + "/s";
    case "peakHoldMs": return value + " ms";
    default: return value.toFixed(2) + "×";
  }
}

export function VisualTuningPanel({ mode, aurora, stars, studio, onClose }: { mode: VisualizerMode; studio: ReturnType<typeof useStudio>; stars: ReturnType<typeof useStarfieldBackend>; aurora: AuroraState; onClose: () => void }) {
  const { t } = useI18n();
  const liquid = aurora.options?.liquid;
  const primaryCount = liquid ? 1 : stars.enabled || studio.options ? 2 : mode === "mechanicalSpectrum" ? 6 : 5;
  const keys = liquid ? (["sensitivity","smoothing","barOpacity","decaySpeed"] as const) : visualControlsFor(mode);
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
    <StudioControls state={studio} />
    {mode === "particles" && <StarfieldBackend backend={stars} />}
    {aurora.member && <AuroraControls state={aurora} id={aurora.member} />}
    {liquid && <>
      <label><span>{t("aurora.bands")}</span>
        <select value={aurora.prefs.bands} onChange={e => aurora.save({ ...aurora.prefs, bands: Number(e.target.value) })}>
          {[64,128,256].map(n => <option key={n}>{n}</option>)}
        </select>
      </label>
      <label><span>{t("studio.contour")} <b>{Math.round(aurora.prefs.contour * 100)}%</b></span>
        <input type="range" aria-label={t("studio.contour")} min="0" max="2" step=".05" value={aurora.prefs.contour}
          onDoubleClick={() => aurora.save({ ...aurora.prefs, contour: 1 })}
          onChange={e => aurora.save({ ...aurora.prefs, contour: Number(e.target.value) })} />
      </label>
      {(["reflection","ripple"] as const).map(key => <label key={key}>
        <span>{t("aurora."+key)} <b>{aurora.prefs[key].toFixed(2)}×</b></span>
        <input type="range" min="0" max={key === "ripple" ? 2 : 1} step=".05" value={aurora.prefs[key]}
          onDoubleClick={() => aurora.save({ ...aurora.prefs, [key]: key === "ripple" ? 1 : .8 })}
          onChange={e => aurora.save({ ...aurora.prefs, [key]: Number(e.target.value) })} />
      </label>)}
    </>}
    {keys.slice(0, primaryCount).map(control)}
    {keys.length > primaryCount && <details>
      <summary>{t("visual.more")}</summary>
      {keys.slice(primaryCount).map(control)}
    </details>}
    <button className="visual-reset" onClick={() => {
      resetVisualSettings(keys);
      if (stars.enabled) stars.resetDepth();
      if (studio.options) studio.reset();
      if (liquid) aurora.save({ ...aurora.prefs, bands:128, contour:1, ripple:1, reflection:.8 });
    }}>{t("visual.resetPanel")}</button>
  </div>;
}
