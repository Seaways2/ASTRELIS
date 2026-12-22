import { useEffect, useRef, useState } from "react";
import { Copy, Radio } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { Hint } from "./Hint";
import { useI18n } from "../i18n";
import { LIVE_PAGES, livePageUrl, type LivePage } from "../live/liveConstants";
import { useLiveOutputState } from "../app/useLiveOutput";

/**
 * Settings -> Live output (LIVE-OUTPUT-PLAN.md, LO-1 and LO-2): the switch for
 * the 127.0.0.1 page server, a link per OBS page (visualizer, lyrics, song
 * card) and how many of each are connected. Off by default; main keeps the choice.
 */
export function LiveOutputSettings() {
  const { t } = useI18n();
  const api = window.desktop?.liveOutput;
  const state = useLiveOutputState();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<LiveOutputError | null>(null);
  const mounted = useRef(true);
  // Set on every mount: in the source build StrictMode mounts, unmounts and mounts again.
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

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
    {LIVE_PAGES.map(page => <LiveLink key={page} page={page} port={state.port} connected={state.listening ? state.pages[page] : 0} />)}
    {notice && <p className="live-output-error" role="alert">{t(`liveOutput.error.${notice}`, { port: state.port })}</p>}
  </section>;
}

/** One OBS page: its link with a copy button, and how many of it are connected. */
function LiveLink({ page, port, connected }: { page: LivePage; port: number; connected: number }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const link = livePageUrl(port, page);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // No clipboard access: leave the link selected for Ctrl+C.
      linkRef.current?.select();
    }
  };
  const id = `system-live-output-${page}`;
  return <div className="system-setting-row live-output-link-row">
    <label htmlFor={id}><span className="setting-title">
      <b>{t(`liveOutput.link.${page}`)}</b>
      <Hint id={`${id}-hint`}>{t(`liveOutput.linkHint.${page}`)}</Hint>
      {connected > 0 && <small className="live-output-count">{t("liveOutput.pageConnected", { count: connected })}</small>}
    </span></label>
    <div className="system-setting-control live-output-link">
      <input ref={linkRef} id={id} aria-describedby={`${id}-hint`} type="text" readOnly value={link}
        onFocus={event => event.target.select()} />
      <button type="button" onClick={() => void copy()}><Copy size={15} />{t(copied ? "liveOutput.copied" : "liveOutput.copy")}</button>
    </div>
  </div>;
}
