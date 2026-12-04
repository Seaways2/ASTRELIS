import { useState } from "react";
import { usePlayerStore } from "../stores/playerStore";
import { useAtmosphereStore } from "../stores/atmosphereStore";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";
import { nearestVisualQualityPreset, VISUAL_QUALITY_LEVELS, VISUAL_QUALITY_PRESETS, visualQualityDifferences, visualQualityFields, visualQualityOf, type VisualQualityLevel, type VisualQualityPreset } from "../utils/visualQuality";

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
  return <>
    <label className={`visual-quality-setting level-${level}`}>
      <span><span className="setting-title"><b>{t("appearance.visualQuality")}</b><Hint>{t("appearance.visualQualityHint")}</Hint></span></span>
      <select aria-label={t("appearance.visualQuality")} value={level} onChange={event => choose(event.target.value as VisualQualityLevel)}>
        {VISUAL_QUALITY_LEVELS.map(item => <option key={item} value={item}>{t(`appearance.visualQuality.${item}`)}</option>)}
      </select>
    </label>
    <VisualQualitySummary level={level} values={{ ...atmosphere, ...ui }} />
  </>;
}

/** Labels of the preset fields; a field added later falls back to appearance.qualityField.<key>, then its name. */
const FIELD_LABELS: Record<string, string> = {
  gpuAccelerationEnabled: "appearance.qualityField.gpu", gpuQuality: "appearance.qualityField.gpuQuality",
  glowStrength: "appearance.qualityField.glow", glassEdges: "appearance.qualityField.reflection",
  orbitParticles: "appearance.qualityField.particles", intensity: "appearance.qualityField.decoration"
};

/**
 * One line under the select: what the level turns on, read from the settings
 * it writes. For "custom", the fields that differ from the nearest level are
 * marked, with that level's value as the tooltip.
 */
function VisualQualitySummary({ level, values }: { level: VisualQualityLevel; values: Record<string, unknown> }) {
  const { t } = useI18n();
  if (level === "eco") return <p className="visual-quality-summary" role="note">{t("appearance.qualitySummary.eco")}</p>;
  const nearest: VisualQualityPreset = level === "custom" ? nearestVisualQualityPreset(values) : level;
  const differing = new Set(level === "custom" ? visualQualityDifferences(values, nearest) : []);
  const label = (key: string) => {
    const known = FIELD_LABELS[key] || `appearance.qualityField.${key}`;
    const text = t(known);
    return text === known ? key : text;
  };
  const format = (key: string, value: unknown) => {
    if (typeof value === "boolean") return t(value ? "appearance.qualityValue.on" : "appearance.qualityValue.off");
    if (typeof value === "number") return key === "intensity" || (value <= 1 && !/strength|scale/i.test(key)) ? `${Math.round(value * 100)}%` : `${value.toFixed(1)}×`;
    const text = t(`appearance.qualityValue.${key}.${String(value)}`);
    return text.startsWith("appearance.qualityValue.") ? String(value) : text;
  };
  const preset = VISUAL_QUALITY_PRESETS[nearest] as unknown as Record<string, unknown>;
  return <p className={`visual-quality-summary ${level === "custom" ? "custom" : ""}`} role="note">
    {level === "custom" && <span className="visual-quality-nearest">{t("appearance.qualitySummary.nearest", { level: t(`appearance.visualQuality.${nearest}`) })}</span>}
    {visualQualityFields(nearest).filter(key => values[key] !== undefined).map(key => {
      const changed = differing.has(key);
      return <span key={key} className={changed ? "differs" : undefined}
        title={changed ? t("appearance.qualitySummary.presetValue", { value: format(key, preset[key]) }) : undefined}>
        {label(key)} {format(key, values[key])}
      </span>;
    })}
  </p>;
}
