import { useSkin } from "../stores/skinStore";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { defaultUiSettings, usePlayerStore } from "../stores/playerStore";
import { useAtmosphereStore } from "../stores/atmosphereStore";
import { useVisualTuningRequest } from "../stores/visualTuningRequestStore";
import { normalizeAtmosphere } from "../utils/atmosphere";
import { appearanceUiPatch, DEFAULT_ACCENT } from "../utils/appearanceReset";
import { resetUiScale } from "./UiScaleSetting";
import { useI18n } from "../i18n";

/** Puts the look back to the shipped defaults; never the audio route, the startup page or the background images. */
export function resetAppearanceDefaults() {
  useSkin.getState().reset();
  const store = usePlayerStore.getState();
  const patch = appearanceUiPatch(store.uiSettings, defaultUiSettings);
  for (const key of Object.keys(patch) as Array<keyof typeof patch>) store.setUiSetting(key, defaultUiSettings[key]);
  if (store.accent !== DEFAULT_ACCENT) store.setAccent(DEFAULT_ACCENT);
  store.resetVisualSettings();
  useAtmosphereStore.getState().update(normalizeAtmosphere(null));
  void resetUiScale();
}

/** The footer of the appearance page: the reset, with a confirmation. */
export function AppearanceReset() {
  const { t } = useI18n();
  return <div className="appearance-reset-row">
    <button type="button" className="appearance-reset" onClick={() => { if (window.confirm(t("appearance.resetConfirm"))) resetAppearanceDefaults(); }}>
      <RotateCcw aria-hidden="true" />{t("appearance.reset")}
    </button>
    <small>{t("appearance.resetNote")}</small>
  </div>;
}

/** Opens the full 可视化调校 popover on the Now Playing page. */
export function FullVisualTuningButton() {
  const { t } = useI18n();
  const open = useVisualTuningRequest(state => state.open);
  return <button type="button" className="appearance-full-tuning" onClick={open}><SlidersHorizontal aria-hidden="true" />{t("appearance.fullTuning")}</button>;
}
