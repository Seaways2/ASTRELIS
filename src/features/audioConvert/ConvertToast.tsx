/**
 * Conversion progress in the toast column: the file being converted, how far
 * it is (when ffmpeg can tell) and "n/total"; then a summary that stays until
 * it is closed, with "Open folder" for the last file written.
 */
import { useEffect } from "react";
import { CheckCircle2, FolderOpen, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { ToastText } from "../../components/ToastStack";
import { followConvertState, useConvertStore } from "./audioConvert";
import "./AudioConvert.css";

export function ConvertToast() {
  const { t } = useI18n();
  const { state, startError, dismissed, starting } = useConvertStore();
  useEffect(() => { followConvertState(); }, []);
  if (startError) return <div className="error-toast" role="status" aria-live="polite">
    <div><b>{t("convert.startFailed")}</b><ToastText text={startError} /></div>
    <button title={t("common.close")} onClick={() => useConvertStore.setState({ startError: undefined })}><X /></button>
  </div>;
  // Main is checking the files or waiting for the folder; nothing is queued yet.
  if (starting && !state?.running) return <div className="convert-toast" role="status" aria-live="polite">
    <LoaderCircle className="spinning" />
    <div><b>{t("convert.preparing", { count: starting })}</b></div>
  </div>;
  if (!state || state.total === 0 && !state.cancelled || (!state.running && dismissed)) return null;
  const close = () => useConvertStore.setState({ dismissed: true });
  if (state.running) {
    const progress = state.active?.progress;
    return <div className="convert-toast" role="status" aria-live="polite">
      <LoaderCircle className="spinning" />
      <div>
        <b>{t("convert.running", { format: (state.active?.format || "").toUpperCase(), index: Math.min(state.total, state.done + state.failed + 1), total: state.total })}</b>
        <span title={state.active?.name}>{state.active?.name}</span>
        <i className={`convert-progress ${progress === undefined ? "indeterminate" : ""}`} aria-hidden="true">
          <em style={progress === undefined ? undefined : { width: `${Math.round(progress * 100)}%` }} />
        </i>
      </div>
      <button title={t("convert.cancel")} aria-label={t("convert.cancel")} onClick={() => void window.desktop?.convert?.cancel()}><X /></button>
    </div>;
  }
  const failed = state.failed > 0;
  const title = state.cancelled ? t("convert.cancelled", { done: state.done })
    : failed ? t("convert.finishedWithFailures", { done: state.done, failed: state.failed })
    : t("convert.finished", { done: state.done });
  return <div className={`convert-toast finished ${failed ? "failed" : ""}`} role="status" aria-live="polite">
    {failed ? <TriangleAlert /> : <CheckCircle2 />}
    <div>
      <b>{title}</b>
      {failed && state.error ? <ToastText text={state.error} />
        : state.lastOutput ? <span title={state.lastOutput}>{t("convert.lastOutput", { name: state.lastOutput })}</span> : null}
      {state.done > 0 && <button className="convert-reveal" onClick={() => void window.desktop?.convert?.reveal()}><FolderOpen />{t("convert.reveal")}</button>}
    </div>
    <button title={t("common.close")} aria-label={t("common.close")} onClick={close}><X /></button>
  </div>;
}
