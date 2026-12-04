import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { Hint } from "./Hint";

/** Same choices as electron/windowFit.ts UI_SCALES. */
export const UI_SCALE_CHOICES = [.9, 1, 1.1, 1.25, 1.5] as const;

/**
 * "界面大小": a factor on the window's zoom, for TVs and viewing from a
 * distance. Main stores it with the desktop preferences and applies it before
 * the first paint; a larger size makes the CSS viewport smaller, so the compact
 * layout and the folded meters start earlier (expected). The compact window
 * keeps its fixed layout.
 */
export function UiScaleSetting() {
  const { t } = useI18n();
  const api = window.desktop?.preferences;
  const [scale, setScale] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    const unsubscribe = api.onChanged(value => { if (!cancelled) setScale(value.uiScale ?? 1); });
    void api.get().then(result => { if (!cancelled) setScale(current => current ?? result.preferences.uiScale ?? 1); }).catch(() => undefined);
    return () => { cancelled = true; unsubscribe(); };
  }, [api]);
  const choose = async (next: number) => {
    if (!api || busy) return;
    setBusy(true);
    try {
      const result = await api.update({ uiScale: next });
      setScale(result.preferences.uiScale ?? 1);
    } catch { /* The select keeps showing the stored size. */ }
    finally { setBusy(false); }
  };
  return <label className="ui-scale-setting">
    <span><span className="setting-title"><b>{t("appearance.uiScale")}</b><Hint>{t("appearance.uiScaleHint")}</Hint></span></span>
    <select aria-label={t("appearance.uiScale")} disabled={!api || scale === null || busy} value={String(scale ?? 1)} onChange={event => void choose(Number(event.target.value))}>
      {UI_SCALE_CHOICES.map(choice => <option key={choice} value={String(choice)}>{`${Math.round(choice * 100)}%`}{choice === 1 ? ` · ${t("appearance.uiScaleDefault")}` : ""}</option>)}
    </select>
  </label>;
}

/** Puts the interface size back to 100% (appearance reset). */
export async function resetUiScale() {
  try { await window.desktop?.preferences.update({ uiScale: 1 }); } catch { /* Nothing to undo. */ }
}
