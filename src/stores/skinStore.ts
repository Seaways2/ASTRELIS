import { create } from "zustand";
import artwork from "../assets/skin-ornaments.webp";
import lambAsleep from "../assets/lamb-asleep.webp";
import lambAwake from "../assets/lamb-awake.webp";
import lambEar from "../assets/lamb-ear.webp";
import lambMeadowLeft from "../assets/lamb-meadow-left.webp";
import lambMeadowRight from "../assets/lamb-meadow-right.webp";
import lambOrnaments from "../assets/lamb-ornaments.webp";
import lambTurntable from "../assets/lamb-turntable.webp";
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
// Both faces of the lamb are decoded up front, so the first pause does not flash.
const lambArt = [lambOrnaments, lambAwake, lambAsleep, lambMeadowLeft, lambMeadowRight, lambTurntable, lambEar];
const decoded = new Set<string>();
function artOf(s: Skin): readonly string[] {
  if (s.themeFamily === "classic" || s.themeFamily === "reference") return [];
  return s.themeFamily === "lamb" ? lambArt : [artwork];
}
function artShown(s: Skin) {
  const art = artOf(s);
  return art.length > 0 && art.every(src => decoded.has(src));
}
async function decodeArt(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  decoded.add(src);
}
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
    const missing = artOf(next).filter(src => !decoded.has(src));
    if (missing.length) {
      set({pending:next,failed:undefined});
      try { await Promise.all(missing.map(decodeArt)); }
      catch {
        // Keep the theme that is showing, with its own artwork; the chooser offers a retry.
        if (id === request) set({pending:undefined, failed:next, artReady:artShown(get().active)});
        return;
      }
    }
    if (id !== request) return;
    if (next !== get().active) remember(next);
    set({active:next,artReady:artOf(next).length > 0,pending:undefined,failed:undefined});
  },
  reset() {
    request++;
    try { localStorage.removeItem(key); } catch { /* not persisted */ }
    set({active:readSkin(null),pending:undefined,failed:undefined,artReady:false});
  }
}));
// A remembered theme shows at once; its artwork follows when decoded.
if (artOf(saved).length) void useSkin.getState().choose(saved);
