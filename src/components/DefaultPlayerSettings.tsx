import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, FileAudio, Link2Off } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { Hint } from "./Hint";
import { useI18n } from "../i18n";

const KINDS: FileAssociationKind[] = ["audio", "video"];

/** "all" / "partial" / "none" / "unregistered" for one kind's status line. */
export function associationLevel(state: FileAssociationKindState) {
  if (!state.registered) return "unregistered" as const;
  if (state.total > 0 && state.default >= state.total) return "all" as const;
  return state.default > 0 ? "partial" as const : "none" as const;
}

/**
 * Settings -> Default player. ASTRELIS registers itself for audio or video
 * files, then Windows' default-apps page opens at ASTRELIS so the user can
 * confirm (Windows does not let programs change the default themselves). The
 * status refreshes when the window gets focus back from Windows Settings.
 */
export function DefaultPlayerSettings() {
  const { t } = useI18n();
  const api = window.desktop?.fileAssociation;
  const [state, setState] = useState<FileAssociationState | null>(null);
  const [working, setWorking] = useState<FileAssociationKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const workingRef = useRef(false);
  // A focus that arrives mid-action (back from Windows Settings) refreshes once the action ends.
  const refreshPending = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (!api) return;
    if (workingRef.current) { refreshPending.current = true; return; }
    try {
      const result = await api.state();
      if (!mounted.current) return;
      if (workingRef.current) { refreshPending.current = true; return; }
      if (result.ok) { setState(result.state); setError(null); setStatusFailed(false); }
      else { setError(result.error); setStatusFailed(true); }
    } catch (reason) { if (mounted.current) { setError(String(reason)); setStatusFailed(true); } }
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { mounted.current = false; window.removeEventListener("focus", onFocus); };
  }, [refresh]);

  const act = async (kind: FileAssociationKind, action: "register" | "unregister") => {
    if (!api || workingRef.current) return;
    workingRef.current = true;
    setWorking(kind);
    setError(null);
    try {
      const result = await api[action](kind);
      if (!mounted.current) return;
      if (result.state) { setState(result.state); setStatusFailed(false); }
      if (!result.ok) {
        setError(result.error);
        // Without a fresh status the rows may be out of date: offer a recheck.
        if (!result.state) setStatusFailed(true);
      }
    } catch (reason) { if (mounted.current) setError(String(reason)); }
    finally {
      workingRef.current = false;
      if (mounted.current) setWorking(null);
      if (refreshPending.current && mounted.current) { refreshPending.current = false; void refresh(); }
    }
  };

  const available = state?.available === true;
  const unavailableText = !api || state?.available === false ? t("settings.association.installedOnly") : null;

  return <section className="settings-section panel default-player-settings" aria-busy={working !== null}>
    <SectionHeading icon={FileAudio}>{t("settings.group.defaultPlayer")}</SectionHeading>
    {KINDS.map(kind => {
      const current = available ? state[kind] : null;
      const level = current ? associationLevel(current) : null;
      const status = !api ? unavailableText
        : working === kind ? t("settings.association.working")
        : !state ? t(statusFailed ? "settings.association.unknown" : "settings.association.checking")
        : !current || !level ? unavailableText
        : level === "partial" ? t("settings.association.partial", { count: current.default, total: current.total })
        : t(`settings.association.${level}`);
      const busy = !available || working !== null;
      return <div className="system-setting-row" key={kind}>
        <div className="default-player-label">
          <span className="setting-title"><b>{t(`settings.association.${kind}`)}</b><Hint id={`default-player-${kind}-hint`}>{t(`settings.association.${kind}Hint`)}</Hint></span>
          <small className="default-player-status" data-level={level ?? undefined} aria-live="polite">{status}</small>
        </div>
        <div className="system-setting-control default-player-actions">
          {level !== "all" && <button type="button" disabled={busy} aria-describedby={`default-player-${kind}-hint`} onClick={() => void act(kind, "register")}>
            <ArrowUpRight size={14} />{t("settings.association.set")}
          </button>}
          {current?.registered && <button type="button" disabled={busy} onClick={() => void act(kind, "unregister")}>
            <Link2Off size={14} />{t("settings.association.remove")}
          </button>}
        </div>
      </div>;
    })}
    {error && <p className="default-player-error" role="alert">{t("settings.association.failed", { error })}
      {statusFailed && working === null && <button type="button" onClick={() => void refresh()}>{t("settings.association.recheck")}</button>}
    </p>}
    <p className="default-player-note">{t("settings.association.note")}</p>
  </section>;
}
