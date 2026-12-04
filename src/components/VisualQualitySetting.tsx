import { useState } from "react";
import { usePlayerStore } from "../stores/playerStore";
import { useAtmosphereStore } from "../stores/atmosphereStore";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";
import { VISUAL_QUALITY_LEVELS, VISUAL_QUALITY_PRESETS, visualQualityOf, type VisualQualityLevel } from "../utils/visualQuality";

/** One select for glow and particles; the single settings stay in their cards for "custom". */
export function VisualQualitySetting() {
  const ui = usePlayerStore(state => state.uiSettings);
  const setUiSetting = usePlayerStore(state => state.setUiSetting);
  const atmosphere = useAtmosphereStore(state => state.settings);
  const updateAtmosphere = useAtmosphereStore(state => state.update);
  const { t } = useI18n();
  // Picking "custom" while the values still match a level keeps "custom" shown until another pick.
  const [customPicked, setCustomPicked] = useState(false);
  const level = customPicked ? "custom" : visualQualityOf(ui, atmosphere);
  const choose = (next: VisualQualityLevel) => {
    setCustomPicked(next === "custom");
    if (next === "eco") { setUiSetting("lowPerformanceMode", true); return; }
    if (ui.lowPerformanceMode) setUiSetting("lowPerformanceMode", false);
    if (next === "custom") return;
    const preset = VISUAL_QUALITY_PRESETS[next];
    setUiSetting("gpuAccelerationEnabled", preset.gpuAccelerationEnabled);
    setUiSetting("gpuQuality", preset.gpuQuality);
    setUiSetting("glowStrength", preset.glowStrength);
    updateAtmosphere({ glassEdges: preset.glassEdges, orbitParticles: preset.orbitParticles, intensity: preset.intensity });
  };
  return <label className={`visual-quality-setting level-${level}`}>
    <span><span className="setting-title"><b>{t("appearance.visualQuality")}</b><Hint>{t("appearance.visualQualityHint")}</Hint></span></span>
    <select aria-label={t("appearance.visualQuality")} value={level} onChange={event => choose(event.target.value as VisualQualityLevel)}>
      {VISUAL_QUALITY_LEVELS.map(item => <option key={item} value={item}>{t(`appearance.visualQuality.${item}`)}</option>)}
    </select>
  </label>;
}
