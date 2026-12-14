import { useMemo, useState } from "react";
import type { VisualizerMode } from "../types/audio";
import { useI18n } from "../i18n";
import { useCoverPalette } from "./useCoverPalette";
import { family, groupMember, paletteFor, patchPalette, toggleRecommendation, paletteAccent, parsePreferences, presets, syncPalette, type Member, type Palette, type Preferences } from "../visualizers/auroraPalette";

const storageKey = "astrelis.aurora.v1";
export function useAurora(mode: VisualizerMode, theme: string, artwork: string | undefined, enabled: boolean) {
  const [prefs, setPrefs] = useState(() => parsePreferences(localStorage.getItem(storageKey)));
  const member = family.find(id => id === mode);
  const palette = useMemo(() => member ? paletteFor(prefs, member) : prefs.shared, [member, prefs]);
  const refined = Boolean(prefs.trial);
  const liquid = member === "mirror" && prefs.liquid && enabled;
  const cover = useCoverPalette(artwork, Boolean(member && palette.preset === "cover"));
  const options = useMemo(() => member ? {
    ...palette, refined, theme, cover: cover ?? undefined, liquid,
    bands: prefs.bands, ripple: prefs.ripple, reflection: prefs.reflection
  } : undefined, [member, palette, refined, theme, cover, liquid, prefs.bands, prefs.ripple, prefs.reflection]);
  function save(next: Preferences) {
    localStorage.setItem(storageKey, JSON.stringify(next));
    setPrefs(next);
  }
  const accent = useMemo(() => options ? paletteAccent(options) : theme, [options, theme]);
  return { member, prefs, palette, options, accent, enabled, save };
}
export type AuroraState = ReturnType<typeof useAurora>;

export function AuroraControls({ state, id }: { state: AuroraState; id: Member }) {
  const { t } = useI18n();
  const { prefs, palette, save, enabled } = state;
  const trial = prefs.trial;
  const linked = !(trial ?? prefs).local[id];
  function patch(values: Partial<Palette>) {
    save(patchPalette(prefs,id,values));
  }
  return <>
    <button type="button" className="visual-recommend" aria-pressed={Boolean(trial)}
      onClick={() => save(toggleRecommendation(prefs))}>
      {t(trial ? "aurora.restore" : "aurora.recommend")}
    </button>
    {trial && <p className="visual-calm-note">{t("aurora.trial")}</p>}
    {id === "mirror" && <label><span>{t("aurora.style")}</span>
      <select value={prefs.liquid ? "liquid" : "classic"} onChange={e => save({ ...prefs, liquid: e.target.value === "liquid" })}>
        <option value="classic">{t("aurora.classic")}</option><option value="liquid">{t("aurora.liquid")}</option>
      </select></label>}
    {id === "mirror" && prefs.liquid && !enabled && <p className="visual-calm-note">{t("aurora.fallback")}</p>}
    {state.options && <details>
      <summary>{t("aurora.palette")} · {t("aurora."+palette.preset)}</summary>
      <label className="visual-settings-toggle"><span>{t(trial ? "aurora.follow" : "aurora.sync")}</span>
        <input type="checkbox" checked={linked} onChange={e => save(syncPalette(prefs,id,e.target.checked))} />
      </label>
      {trial && groupMember(prefs,id) && <label className="visual-settings-toggle">
        <span>{t("aurora.group")}</span>
        <input type="checkbox" checked={trial.linked} onChange={e => save({ ...prefs, trial: { ...trial, linked: e.target.checked } })} />
      </label>}
      {!trial && linked && <p className="visual-calm-note">{t("aurora.shared")}</p>}
      <label><span>{t("aurora.palette")}</span><select value={palette.preset} onChange={e => {
        const preset = e.target.value as Palette["preset"];
        patch({ preset, manual: preset === "theme" || preset === "cover" ? palette.manual : preset });
      }}>
        {["theme",...Object.keys(presets),"cover"].map(key => <option key={key} value={key}>{t("aurora."+key)}</option>)}
      </select></label>
      {palette.preset !== "theme" && (["saturation","exposure"] as const).map(key =>
        <label key={key}><span>{t("aurora."+key)} <b>{palette[key].toFixed(2)}×</b></span>
          <input type="range" min={key === "saturation" ? 0 : .5} max="1.5" step=".05" value={palette[key]}
            onDoubleClick={() => patch({ [key]: 1 })} onChange={e => patch({ [key]: Number(e.target.value) })} />
        </label>)}
    </details>}
  </>;
}
