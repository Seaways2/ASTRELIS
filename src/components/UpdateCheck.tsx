import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { useI18n } from "../i18n";

const DISMISSED_KEY = "astrelis-update-dismissed";
const dismissedVersion = () => { try { return localStorage.getItem(DISMISSED_KEY); } catch { return null; } };

/** Main's answer to "is there a newer version", kept current while mounted. */
export function useUpdateState() {
  const api = window.desktop?.updates;
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!api) return;
    let live = true, changed = false;
    const unsubscribe = api.onChanged(next => { changed = true; if (live) setState(next); });
    void api.state().then(next => { if (live && !changed) setState(next); }).catch(() => undefined);
    return () => { live = false; unsubscribe(); };
  }, [api]);
  return state;
}

/** The button of the settings row; its label is the result of the last check. */
export function UpdateCheckButton({ state }: { state: UpdateState | null }) {
  const { t } = useI18n();
  const api = window.desktop?.updates;
  const available = state?.status === "available";
  const label = available ? t("update.download", { version: state.version ?? "" })
    : t(`update.${!state || state.status === "idle" ? "check" : state.status}`);
  return <button type="button" className="update-check-button" aria-live="polite" disabled={!api || state?.status === "checking"}
    onClick={() => void (available ? api?.open() : api?.check())?.catch(() => undefined)}>{label}</button>;
}

/** The notice for a new version. Closing it keeps it away until the next version. */
export function UpdateNotice() {
  const { t } = useI18n();
  const state = useUpdateState();
  const [dismissed, setDismissed] = useState(dismissedVersion);
  const version = state?.status === "available" ? state.version : undefined;
  if (!version || version === dismissed) return null;
  const dismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, version); } catch { /* It comes back at the next start. */ }
    setDismissed(version);
  };
  return <div className="vst-notice-toast update-notice" role="status" aria-live="polite"><Download />
    <div><b>{t("update.noticeTitle", { version })}</b><span>{t("update.noticeText", { current: state?.current ?? "" })}</span>
      <button type="button" className="update-notice-open" onClick={() => void window.desktop?.updates?.open().catch(() => undefined)}>{t("update.open")}</button></div>
    <button type="button" title={t("common.close")} onClick={dismiss}><X /></button>
  </div>;
}
