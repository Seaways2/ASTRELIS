import { defaultVisualizerSettings, usePlayerStore } from "../stores/playerStore";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";

type ReactionKey = "flashStrength" | "glintAmount" | "accentShare";
interface Reaction { key: ReactionKey; label: string; hint: string; min: number; max: number; step: number; format(value: number): string }

/** How strongly the galaxy, starfield and black hole react (VISUAL_TUNING_RANGES in stores/player/visualSettings.ts). */
export const VISUAL_REACTIONS: Reaction[] = [
  { key: "flashStrength", label: "visual.flash", hint: "fx.flashHint", min: 0, max: 2, step: .05, format: value => `${value.toFixed(2)}×` },
  { key: "glintAmount", label: "visual.glints", hint: "fx.glintsHint", min: 0, max: 2, step: .05, format: value => `${value.toFixed(2)}×` },
  { key: "accentShare", label: "visual.accentShare", hint: "fx.accentShareHint", min: .3, max: .95, step: .05, format: value => `${Math.round(value * 100)}%` }
];

/**
 * The beat flash, star glints and accent share sliders, shared by the 可视化调校
 * popover ("panel") and the appearance page's music response card ("appearance").
 * Both read and write the same visual settings; double-click resets a slider.
 */
export function VisualReactionSliders({ variant, only }: { variant: "panel" | "appearance"; only?: ReactionKey }) {
  const { t } = useI18n();
  const visualSettings = usePlayerStore(store => store.visualSettings);
  const setVisualSetting = usePlayerStore(store => store.setVisualSetting);
  return <>{VISUAL_REACTIONS.map(({ key, label, hint, min, max, step, format }) => {
    if (only && only !== key) return null;
    const value = visualSettings[key];
    const input = <input type="range" aria-label={t(label)} min={min} max={max} step={step} value={value}
      onDoubleClick={() => setVisualSetting(key, defaultVisualizerSettings[key])}
      onChange={event => setVisualSetting(key, Number(event.target.value))} />;
    return variant === "panel"
      ? <label key={key}><span>{t(label)} <b>{format(value)}</b></span>{input}</label>
      : <label key={key} className="atmosphere-strength visual-reaction"><span className="setting-title"><b>{t(label)}</b><Hint>{t(hint)}</Hint></span>{input}<output>{format(value)}</output></label>;
  })}</>;
}
