import { create } from "zustand";
import artwork from "../assets/skin-ornaments.webp";
import { readSkin, type Skin } from "../utils/skin";

// A separate versioned preference keeps preview and rollback out of the
// player's device, wallpaper, colour source and visualization settings.
const key = "astrelis.skin.v1";
function loadSkin() {
  try { return readSkin(localStorage.getItem(key)); }
  catch { return readSkin(null); }
}
const saved = loadSkin();
let decoded = false;
const needsArt = (s: Skin) => s.themeFamily !== "classic" && s.themeFamily !== "reference";
interface SkinState {
  active: Skin;
  saved: Skin;
  pending?: Skin;
  failed?: Skin;
  artReady: boolean;
  preview(s: Skin): Promise<void>;
  cancel(): void;
  apply(): void;
  reset(): void;
}
let request = 0;
export const useSkin = create<SkinState>((set,get) => ({
  saved, active:saved, artReady:false,
  async preview(next) {
    const id = ++request;
    if (needsArt(next) && !decoded) {
      set({pending:next,failed:undefined});
      const img = new Image();
      img.src = artwork;
      try { await img.decode(); decoded = true; }
      catch {
        if (id === request) set({pending:undefined, failed:next, active:get().saved, artReady:false});
        return;
      }
    }
    if (id === request) set({active:next,artReady:needsArt(next),pending:undefined,failed:undefined});
  },
  cancel() {
    request++;
    set({active:get().saved,pending:undefined,failed:undefined,artReady:decoded && needsArt(get().saved)});
  },
  apply() {
    const {active,pending,failed}=get();
    if (pending || failed) return;
    // Storage may be full or blocked: the theme still applies for this run.
    try { localStorage.setItem(key,JSON.stringify(active)); } catch { /* not persisted */ }
    set({saved:active});
  },
  reset() {
    request++;
    try { localStorage.removeItem(key); } catch { /* not persisted */ }
    const original=readSkin(null);
    set({active:original,saved:original,pending:undefined,failed:undefined,artReady:false});
  }
}));
if (needsArt(saved)) void useSkin.getState().preview(saved);
