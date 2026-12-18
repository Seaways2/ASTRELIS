import { create } from "zustand";
import artwork from "../assets/skin-ornaments.webp";
import { readSkin, type Skin } from "../utils/skin";

// A separate versioned preference keeps the theme out of the player's device,
// wallpaper, colour source and visualization settings, so returning to the
// original theme restores them untouched.
const key = "astrelis.skin.v1";
function loadSkin() {
  try { return readSkin(localStorage.getItem(key)); }
  catch { return readSkin(null); }
}
// Storage may be full or blocked: the theme still applies for this run.
function remember(s: Skin) {
  try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* not persisted */ }
}
const saved = loadSkin();
let decoded = false;
const needsArt = (s: Skin) => s.themeFamily !== "classic" && s.themeFamily !== "reference";
interface SkinState {
  active: Skin;
  pending?: Skin;
  failed?: Skin;
  artReady: boolean;
  /** Shows a theme and remembers it, once its artwork has decoded. */
  choose(s: Skin): Promise<void>;
  reset(): void;
}
let request = 0;
export const useSkin = create<SkinState>((set,get) => ({
  active:saved, artReady:false,
  async choose(next) {
    const id = ++request;
    if (needsArt(next) && !decoded) {
      set({pending:next,failed:undefined});
      const img = new Image();
      img.src = artwork;
      try { await img.decode(); decoded = true; }
      catch {
        // Keep the theme that is showing; the chooser offers a retry.
        if (id === request) set({pending:undefined, failed:next, artReady:false});
        return;
      }
    }
    if (id !== request) return;
    if (next !== get().active) remember(next);
    set({active:next,artReady:needsArt(next),pending:undefined,failed:undefined});
  },
  reset() {
    request++;
    try { localStorage.removeItem(key); } catch { /* not persisted */ }
    set({active:readSkin(null),pending:undefined,failed:undefined,artReady:false});
  }
}));
// A remembered theme shows at once; its artwork follows when decoded.
if (needsArt(saved)) void useSkin.getState().choose(saved);
