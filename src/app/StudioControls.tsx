import { useState } from "react";
import { useI18n } from "../i18n";
import type { VisualizerMode } from "../types/audio";
import type { StudioLook } from "../visualizers/scenes/studioGL";

const controls = {
  waveform: ["galaxy","disk","knots"],
  pulse: ["horizon","shadow","streams"],
  spectrum: ["columns","height","contour"],
  radial: ["orbit","radius","contour"]
} as const;
type Mode = keyof typeof controls;
const modes = Object.keys(controls) as Mode[];
const defaults: StudioLook = { intensity:1,extent:1,detail:1 };
const storageKey = (mode: Mode) => "astrelis.studio." + mode;
type Style = { enabled:boolean; values:StudioLook };
function load(mode: Mode): Style {
  const values = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(mode)) || "{}");
    for (const key of Object.keys(values) as (keyof StudioLook)[]) {
      const value = saved.values?.[key];
      const [min,max] = range(mode,key);
      if (Number.isFinite(value)) values[key] = Math.max(min,Math.min(max,value));
    }
    return { enabled:saved.enabled === true,values };
  } catch { return { enabled:false,values }; }
}
function range(mode: Mode,key: keyof StudioLook) {
  if (key === "extent") return [.65,mode === "spectrum" ? 1.1 : 1.3];
  return [key === "intensity" || mode === "pulse" ? .25 : 0,2];
}
export function useStudio(mode: VisualizerMode, supported: boolean) {
  const [styles,setStyles] = useState(() => Object.fromEntries(modes.map(m=>[m,load(m)])) as Record<Mode,Style>);
  const [failures,setFailures] = useState<Partial<Record<Mode,string>>>({});
  const id = modes.find(m=>m===mode);
  const style = id && styles[id];
  const failure = id && failures[id];
  function change(next:Style) {
    if (!id) return;
    localStorage.setItem(storageKey(id),JSON.stringify(next));
    setStyles(old=>({ ...old,[id]:next }));
  }
  function fail(reason:string) {
    if (id) setFailures(old=>({ ...old,[id]:reason }));
  }
  function choose(enabled:boolean) {
    if (!style) return;
    fail("");
    change({ ...style,enabled });
  }
  function set(values:StudioLook) {
    if (style) change({ ...style,values });
  }
  const options = supported && !failure && style?.enabled ? style.values : undefined;
  return { id, style, failure, supported, options, choose, fail, set, reset:()=>set(defaults) };
}

export function StudioControls({ state }: { state: ReturnType<typeof useStudio> }) {
  const { t } = useI18n();
  const { id, style, options, supported, failure } = state;
  if (!id || !style) return null;
  const [title, extent, detail] = controls[id];
  return <>
    <label className="visual-settings-toggle">
      <span>{t("studio."+title)} · WebGL2</span>
      <input type="checkbox" checked={style.enabled} onChange={event=>state.choose(event.target.checked)} />
    </label>
    {style.enabled && !options && <p role="status" className="visual-calm-note" title={failure || undefined}>
      {t(failure ? "stars.failed" : "stars.off")}
    </p>}
    {style.enabled && supported && failure && <button className="visual-reset" onClick={()=>state.choose(true)}>{t("stars.retry")}</button>}
    {options && (["intensity","extent","detail"] as const).map(key=>{
      const label = key === "intensity" ? "light" : key === "extent" ? extent : detail;
      const [min,max] = range(id,key);
      return <label key={key}><span>{t("studio."+label)} <b>{Math.round(options[key]*100)}%</b></span>
        <input type="range" min={min} max={max} step=".05" value={options[key]}
          onDoubleClick={()=>state.set({ ...options,[key]:1 })}
          onChange={event=>state.set({ ...options,[key]:Number(event.target.value) })} />
      </label>;
    })}
  </>;
}
