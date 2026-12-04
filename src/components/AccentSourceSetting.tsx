import { usePlayerStore, type AccentSource } from "../stores/playerStore";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";

const SOURCES: AccentSource[] = ["manual", "cover", "system"];

/** Where the accent comes from: the swatches below (default), the cover art, or the Windows accent colour. */
export function AccentSourceSetting() {
  const source = usePlayerStore(state => state.uiSettings.accentSource);
  const setUiSetting = usePlayerStore(state => state.setUiSetting);
  const { t } = useI18n();
  const systemAvailable = Boolean(window.desktop?.systemAccent);
  return <label className="accent-source-setting">
    <span><span className="setting-title"><b>{t("appearance.accentSource")}</b><Hint>{t("appearance.accentSourceHint")}</Hint></span></span>
    <select aria-label={t("appearance.accentSource")} value={source} onChange={event => setUiSetting("accentSource", event.target.value as AccentSource)}>
      {SOURCES.map(item => <option key={item} value={item} disabled={item === "system" && !systemAvailable && source !== "system"}>{t(`appearance.accentSource.${item}`)}</option>)}
    </select>
  </label>;
}
