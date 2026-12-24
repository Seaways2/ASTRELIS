import { useEffect, useRef, useState } from "react";
import { Copy, Radio } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { Hint } from "./Hint";
import { useI18n } from "../i18n";
import { LIVE_PAGES, livePageUrl, type LivePage } from "../live/liveConstants";
import { useLiveOutputState } from "../app/useLiveOutput";

type LiveOutputPatch = Parameters<NonNullable<NonNullable<Window["desktop"]>["liveOutput"]>["configure"]>[0];

/**
 * Settings -> Live output (docs/notes/LIVE-OUTPUT-PLAN.md): the switch for the OBS pages
 * on 127.0.0.1, and a column per output (visualizer, lyrics, song card) with
 * its OBS link and its Spout2 switch. All off by default; main keeps the choices.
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

  const configure = async (patch: LiveOutputPatch) => {
    if (!api || busy) return;
    setBusy(true);
    setSaveError(null);
    try {
      const result = await api.configure(patch);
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
    <div className="live-output-obs">
      <label htmlFor="system-live-output"><span className="setting-title"><b>{t("liveOutput.enable")}</b><Hint id="system-live-output-hint">{t("liveOutput.enableHint")}</Hint></span></label>
      <div className="system-setting-control">
        <input id="system-live-output" aria-describedby="system-live-output-hint" type="checkbox" disabled={!api || busy}
          checked={state.enabled} onChange={event => void configure({ enabled: event.target.checked })} />
      </div>
      <small className="live-output-status" data-state={state.listening ? (state.clients > 0 ? "connected" : "ready") : portError && state.enabled ? "error" : undefined} aria-live="polite">{status}</small>
    </div>
    <div className="live-output-pages">
      {LIVE_PAGES.map(page => <LiveOutputPage key={page} page={page} port={state.port} connected={state.listening ? state.pages[page] : 0}
        spout={state.spout[page]} sender={state.senders[page]} disabled={!api || busy} onSpout={on => void configure({ spout: { [page]: on } })} />)}
    </div>
    {notice && <p className="live-output-error" role="alert">{t(`liveOutput.error.${notice}`, { port: state.port })}</p>}
  </section>;
}

/** One output: its OBS link with a copy button and how many are connected, and its Spout2 sender. */
function LiveOutputPage({ page, port, connected, spout, sender, disabled, onSpout }: {
  page: LivePage; port: number; connected: number;
  spout: boolean; sender: SpoutSenderState; disabled: boolean; onSpout(on: boolean): void;
}) {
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
  const name = t(`liveOutput.link.${page}`);
  const spoutStatus = !spout ? t("liveOutput.spoutOff")
    : sender.status === "sending" ? t("liveOutput.spoutSending", { name: sender.name ?? "" })
    : sender.status === "failed" ? t(`liveOutput.spoutError.${sender.error ?? "FAILED"}`)
    : t("liveOutput.spoutStarting");
  return <div className="live-output-page" role="group" aria-label={name}>
    <h4>{name}</h4>
    <label className="live-output-link-label" htmlFor={id}><span className="setting-title">
      <b>{t("liveOutput.browserLink")}</b>
      <Hint id={`${id}-hint`}>{t(`liveOutput.linkHint.${page}`)}</Hint>
      {connected > 0 && <small className="live-output-count">{t("liveOutput.pageConnected", { count: connected })}</small>}
    </span></label>
    <div className="live-output-link">
      <input ref={linkRef} id={id} aria-describedby={`${id}-hint`} type="text" readOnly value={link}
        onFocus={event => event.target.select()} />
      <button type="button" onClick={() => void copy()}><Copy size={15} />{t(copied ? "liveOutput.copied" : "liveOutput.copy")}</button>
    </div>
    <div className="live-output-spout">
      <label htmlFor={`${id}-spout`}><span className="setting-title">
        <b>{t("liveOutput.spout")}</b>
        <Hint id={`${id}-spout-hint`}>{t(`liveOutput.spoutHint.${page}`)}</Hint>
      </span></label>
      <small className="live-output-status" data-state={!spout ? undefined : sender.status === "sending" ? "connected" : sender.status === "failed" ? "error" : undefined} aria-live="polite">{spoutStatus}</small>
      <div className="system-setting-control">
        <input id={`${id}-spout`} aria-describedby={`${id}-spout-hint`} type="checkbox" disabled={disabled}
          checked={spout} onChange={event => onSpout(event.target.checked)} />
      </div>
    </div>
  </div>;
}
