import { create } from "zustand";
import { normalizeAtmosphere, type AtmosphereSettings } from "../utils/atmosphere";
const key = "astrelis.appearance.atmosphere.v1";
/**
 * 2.18.57: the medium quality preset (the default) turns the deck star river on
 * (user). A profile saved before that with the old medium look (glass edges on,
 * decoration .3, river off) moves along once; any other choice is kept, and the
 * river can be switched off again afterwards.
 */
const deckFlowMediumKey = "astrelis.appearance.deckFlowMedium";
export function withDeckFlowMedium(settings: AtmosphereSettings, saved: boolean, migrated: boolean): AtmosphereSettings {
  if (!saved || migrated || settings.orbitParticles || !settings.glassEdges || Math.abs(settings.intensity - .3) >= .001) return settings;
  return { ...settings, orbitParticles: true };
}
const read = () => {
  try {
    const raw = localStorage.getItem(key);
    let migrated = true;
    try { migrated = localStorage.getItem(deckFlowMediumKey) === "1"; localStorage.setItem(deckFlowMediumKey, "1"); } catch { /* Without storage there is nothing saved to move along. */ }
    const settings = withDeckFlowMedium(normalizeAtmosphere(JSON.parse(raw || "null")), Boolean(raw), migrated);
    if (raw && raw !== JSON.stringify(settings)) {
      try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep migrated values in memory. */ }
    }
    return settings;
  }
  catch { return normalizeAtmosphere(null); }
};
interface AtmosphereState {
  settings: AtmosphereSettings;
  update(patch: Partial<AtmosphereSettings>): void;
}
export const useAtmosphereStore = create<AtmosphereState>((set, get) => {
  const save = (settings: AtmosphereSettings) => {
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep controls usable if storage is unavailable. */ }
    set({ settings });
  };
  return {
    settings: read(),
    update: patch => save(normalizeAtmosphere({ ...get().settings, ...patch }))
  };
});
