import type { BrowserWindow } from "electron";

// Only the two ear silhouettes and the solid player can receive input.
// Heights are fractions of the client area so UI zoom does not move the mask.
export function pawRegion(width: number, height: number, fraction: number) {
  const band=Math.round(fraction*height);
  if (band<1 || band>=height || !Number.isFinite(band)) return [];
  const rects=[{x:0,y:band,width,height:height-band}];
  for (const side of [.15,.85]) {
    const half=Math.min(width*.096,band*1.28);
    for(let y=0;y<band;y+=2) {
      const r=Math.ceil(half*Math.min(1,.19+.97*(y+2)/band));
      // Match the outward lean of the two mirrored tips.
      const offset=(side < .5 ? -1 : 1)*(band-y)*.17;
      rects.push({x:Math.round(width*side+offset)-r,y,width:r*2,height:Math.min(2,band-y)});
    }
  }
  return rects;
}

export function attachPawOutline(win: BrowserWindow, refreshOutline: ()=>void) {
  let band=0;
  function paint() {
    if (!band || win.isDestroyed()) return;
    const [width,height]=win.getContentSize();
    if (win.isFullScreen() || win.isMaximized()) win.setShape([]);
    else win.setShape(pawRegion(width,height,band));
  }
  function clear() {
    if (!band || win.isDestroyed()) return;
    band=0;
    try { win.setShape([]); } catch { /* restore native clipping below */ }
    try { refreshOutline(); } catch { /* The rectangular input region is already restored. */ }
  }
  function sync() {
    try { paint(); } catch { clear(); }
  }
  win.on("resize",sync);
  win.on("restore",sync);
  win.on("unmaximize",sync);
  win.webContents.on("did-start-navigation",(_,__,inPlace,main)=>{ if (main && !inPlace) clear(); });
  win.webContents.on("render-process-gone",clear);
  const update = (value: number) => {
    if (process.platform!=="win32" || win.isDestroyed()) return false;
    if (!Number.isFinite(value) || value<=0 || value>.2) { clear(); return false; }
    const entering = !band;
    band = value;
    try {
      // Refreshing the native frame also reapplies the current ear region.
      if (entering) refreshOutline();
      else paint();
      return band > 0;
    }
    catch { clear(); return false; }
  };
  return Object.assign(update, { sync, raised: () => band > 0 });
}
