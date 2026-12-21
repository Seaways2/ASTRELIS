import { useEffect, useRef, useState } from "react";
import { Copy, Radio } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { Hint } from "./Hint";
import { useI18n } from "../i18n";
import { liveVisualizerUrl } from "../live/liveConstants";
import { useLiveOutputState } from "../app/useLiveOutput";

/**
 * Settings -> Live output (LIVE-OUTPUT-PLAN.md, LO-1): the switch for the
 * 127.0.0.1 page server, the visualizer link for an OBS browser source, and
 * how many pages are connected. Off by default; main keeps the choice.
 */
export function LiveOutputSettings() {
  const { t } = useI18n();
  const api = window.desktop?.liveOutput;
  const state = useLiveOutputState();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<LiveOutputError | null>(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const toggle = async (enabled: boolean) => {
    if (!api || busy) return;
    setBusy(true);
    setSaveError(null);
    try {
      const result = await api.configure({ enabled });
      // A port problem is part of the state (shown as the status); a save failure is not.
      if (mounted.current && !result.ok && result.error !== result.state?.error) setSaveError(result.error ?? "SAVE_FAILED");
    } catch { if (mounted.current) setSaveError("SAVE_FAILED"); }
    finally { if (mounted.current) setBusy(false); }
  };

  const link = liveVisualizerUrl(state.port);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // No clipboard access: leave the link selected for Ctrl+C.
      linkRef.current?.select();
    }
  };

  const portError = state.error === "PORT_IN_USE" || state.error === "LISTEN_FAILED" ? state.error : undefined;
  // Not saved, or the saved file was unreadable (defaults in use).
  const notice = saveError ?? (state.error === "READ_FAILED" ? state.error : undefined);
  const status = !api ? t("liveOutput.unavailable")
    : !state.enabled ? t("liveOutput.statusOff")
    : state.listening ? t("liveOutput.statusListening", { count: state.clients })
    : portError ? t(`liveOutput.error.${portError}`, { port: state.port })
    : t("liveOutput.statusStarting");

  return <section className="settings-section panel live-output-settings" aria-busy={busy}>
    <SectionHeading icon={Radio}>{t("settings.group.liveOutput")}</SectionHeading>
    <div className="system-setting-row">
      <label htmlFor="system-live-output"><span className="setting-title"><b>{t("liveOutput.enable")}</b><Hint id="system-live-output-hint">{t("liveOutput.enableHint")}</Hint></span></label>
      <div className="system-setting-control">
        <input id="system-live-output" aria-describedby="system-live-output-hint" type="checkbox" disabled={!api || busy}
          checked={state.enabled} onChange={event => void toggle(event.target.checked)} />
      </div>
    </div>
    <div className="system-setting-row">
      <span className="setting-title"><b>{t("liveOutput.status")}</b></span>
      <small className="live-output-status" data-state={state.listening ? (state.clients > 0 ? "connected" : "ready") : portError && state.enabled ? "error" : undefined} aria-live="polite">{status}</small>
    </div>
    <div className="system-setting-row live-output-link-row">
      <label htmlFor="system-live-output-link"><span className="setting-title"><b>{t("liveOutput.link")}</b><Hint id="system-live-output-link-hint">{t("liveOutput.linkHint")}</Hint></span></label>
      <div className="system-setting-control live-output-link">
        <input ref={linkRef} id="system-live-output-link" aria-describedby="system-live-output-link-hint" type="text" readOnly value={link}
          onFocus={event => event.target.select()} />
        <button type="button" onClick={() => void copy()}><Copy size={15} />{t(copied ? "liveOutput.copied" : "liveOutput.copy")}</button>
      </div>
    </div>
    {notice && <p className="live-output-error" role="alert">{t(`liveOutput.error.${notice}`, { port: state.port })}</p>}
  </section>;
}
