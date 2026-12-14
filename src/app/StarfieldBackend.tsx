import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

const key = "astrelis.experimental.webglStarfield";

export function useStarfieldBackend(active: boolean, available: boolean, obs: boolean) {
  const [requested, setRequested] = useState(() => localStorage.getItem(key) === "1");
  const [failure, setFailure] = useState("");
  const [ready, setReady] = useState(false);
  const supported = available && !obs && typeof Worker !== "undefined" &&
    typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function";
  const enabled = active && requested && supported && !failure;
  useEffect(() => { if (!enabled) setReady(false); }, [enabled]);
  function choose(value: boolean) {
    localStorage.setItem(key,value ? "1" : "0");
    setRequested(value);
    setFailure("");
    setReady(false);
  }
  return { requested, enabled, supported, failure, ready, choose,
    onReady: () => setReady(true), fail: (reason: string) => setFailure(reason || "WebGL2") };
}

export function StarfieldBackend({ backend }: { backend: ReturnType<typeof useStarfieldBackend> }) {
  const { t } = useI18n();
  const { requested, enabled, supported, failure, ready, choose } = backend;
  return <>
    <label className="visual-settings-toggle">
      <span>{t("stars.gpu")}</span>
      <input type="checkbox" checked={requested} onChange={e => choose(e.target.checked)} />
    </label>
    {requested && <p role="status" className="visual-calm-note" title={failure || undefined}>
      {enabled ? (ready ? "WebGL2" : t("stars.starting")) : failure ? t("stars.failed") : t("stars.off")}
    </p>}
    {requested && failure && supported && <button className="visual-reset" onClick={() => choose(true)}>{t("stars.retry")}</button>}
  </>;
}
