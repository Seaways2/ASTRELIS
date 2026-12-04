import { usePlayerStore } from "../stores/playerStore";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";
import { BACKGROUND_FRAMINGS, MAX_BACKGROUND_BLUR, type BackgroundFraming, type BackgroundOrder } from "../utils/backgroundDisplay";

/** The custom background's own rows on the appearance page: how much shows, blur, crop and rotation order. */
export function BackgroundSettingsRows() {
  const ui = usePlayerStore(state => state.uiSettings);
  const setUiSetting = usePlayerStore(state => state.setUiSetting);
  const { t } = useI18n();
  if (!ui.customBackgroundUrl) return null;
  return <>
    <label className="background-setting-row"><span><span className="setting-title"><b>{t("background.opacity")}</b><Hint>{t("background.opacityHint")}</Hint></span></span>
      <input type="range" min=".05" max="1" step=".01" aria-label={t("background.opacity")} value={ui.backgroundOpacity}
        onDoubleClick={() => setUiSetting("backgroundOpacity", .45)}
        onChange={event => setUiSetting("backgroundOpacity", Number(event.target.value))} />
      <em>{Math.round(ui.backgroundOpacity * 100)}%</em></label>
    <label className="background-setting-row"><span><span className="setting-title"><b>{t("background.blur")}</b><Hint>{t("background.blurHint")}</Hint></span></span>
      <input type="range" min="0" max={MAX_BACKGROUND_BLUR} step="1" aria-label={t("background.blur")} value={ui.blurStrength}
        onDoubleClick={() => setUiSetting("blurStrength", 0)}
        onChange={event => setUiSetting("blurStrength", Number(event.target.value))} />
      <em>{ui.blurStrength ? `${ui.blurStrength}px` : t("background.blurOff")}</em></label>
    <label className="background-setting-row"><span><span className="setting-title"><b>{t("background.framing")}</b><Hint>{t("background.framingHint")}</Hint></span></span>
      <select aria-label={t("background.framing")} value={ui.backgroundFraming} onChange={event => setUiSetting("backgroundFraming", event.target.value as BackgroundFraming)}>
        {BACKGROUND_FRAMINGS.map(framing => <option key={framing} value={framing}>{t(`background.framing.${framing}`)}</option>)}
      </select></label>
    <label className="background-setting-row"><span><span className="setting-title"><b>{t("background.order")}</b><Hint>{t("background.orderHint")}</Hint></span></span>
      <select aria-label={t("background.order")} disabled={ui.backgroundImages.length < 2} value={ui.backgroundOrder} onChange={event => setUiSetting("backgroundOrder", event.target.value as BackgroundOrder)}>
        <option value="sequential">{t("background.order.sequential")}</option>
        <option value="random">{t("background.order.random")}</option>
      </select></label>
  </>;
}
