import { useEffect, useState } from "react";
import { starDefaults, type StarDepth } from "../visualizers/scenes/starfieldGL";
import { useI18n } from "../i18n";

const key = "astrelis.experimental.webglStarfield";

const depthKey = "astrelis.starDepth.v1";
function loadDepth(): StarDepth {
  const values = { ...starDefaults };
  try {
    const stored = JSON.parse(localStorage.getItem(depthKey) || "{}");
    for (const key of Object.keys(values) as (keyof StarDepth)[]) {
      if (Number.isFinite(stored[key])) values[key] = Math.min(2, Math.max(0, stored[key]));
    }
  } catch { return values; }
  return values;
}

export function useStarfieldBackend(active: boolean, available: boolean, obs: boolean) {
  const [depth, setDepth] = useState(loadDepth);
  function saveDepth(next: StarDepth) {
    localStorage.setItem(depthKey,JSON.stringify(next));
    setDepth(next);
  }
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
  return { depth, saveDepth, resetDepth: () => saveDepth(starDefaults), requested, enabled, supported, failure, ready, choose,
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
    {enabled && (["clouds","dust","trails"] as const).map(name =>
      <label key={name}><span>{t("stars."+name)} <b>{Math.round(backend.depth[name]*100)}%</b></span>
        <input type="range" min="0" max="2" step=".05" value={backend.depth[name]}
          onChange={e => backend.saveDepth({ ...backend.depth, [name]: Number(e.target.value) })}
          onDoubleClick={() => backend.saveDepth({ ...backend.depth, [name]: starDefaults[name] })} />
      </label>)}
    {requested && failure && supported && <button className="visual-reset" onClick={() => choose(true)}>{t("stars.retry")}</button>}
  </>;
}
