import { youtubeWebModeFrom } from "../../utils/onlineTabs";
import { DEFAULT_VISUALIZER_MODE, normalizeVisualizerMode } from "../../utils/visualizerMode";
import type { GetPlayerState, PlayerState, SetPlayerState } from "./playerState";
import { normalizeStartupPage, storedUiSettings } from "./uiSettings";
import { defaultVisualizerSettings, storedVisualizerSettings } from "./visualSettings";

const YOUTUBE_MODE_STORAGE_KEY = "auralis.online.youtubeMode";
function storedYoutubeWebMode() {
  try {
    const stored = localStorage.getItem(YOUTUBE_MODE_STORAGE_KEY);
    const web = youtubeWebModeFrom(stored, localStorage.getItem("auralis.online.provider"));
    // Migrated once: the merged tab writes "youtube" to the old key whenever it is opened.
    if (stored !== "web" && stored !== "stream") localStorage.setItem(YOUTUBE_MODE_STORAGE_KEY, web ? "web" : "stream");
    return web;
  } catch { return false; }
}

/** Appearance, visualizer and page settings, remembered in localStorage. */
export const createSettingsSlice = (set: SetPlayerState, get: GetPlayerState) => ({
  // A saved retired mode (the removed overview, waterfall, levels) opens the galaxy.
  visualizer: localStorage.getItem("auralis.visualizer.layout-v2")
    ? normalizeVisualizerMode(localStorage.getItem("auralis.visualizer"))
    : DEFAULT_VISUALIZER_MODE,
  visualSettings: storedVisualizerSettings,
  activePage: storedUiSettings.startupPage,
  nativeOutputGuideRequest: 0,
  accent: localStorage.getItem("auralis.accent") || "#d7dde2",
  uiSettings: storedUiSettings,
  obsMode: false,
  youtubeWebMode: storedYoutubeWebMode(),
  setVisualizer: (mode) => {
    const visualizer = normalizeVisualizerMode(mode);
    localStorage.setItem("auralis.visualizer", visualizer);
    localStorage.setItem("auralis.visualizer.layout-v2", "1");
    set({ visualizer });
  },
  setVisualSetting: (key, value) => set((state) => {
    if (!Object.prototype.hasOwnProperty.call(defaultVisualizerSettings, key)) return state;
    const nextValue = key === "decaySpeed" && typeof value === "number"
      ? Math.min(1, Math.max(.05, value))
      : value;
    const visualSettings = { ...state.visualSettings, [key]: nextValue };
    localStorage.setItem("auralis.visual.settings", JSON.stringify(visualSettings));
    return { visualSettings };
  }),
  resetVisualSettings: keys => set(state => {
    const visualSettings = keys
      ? { ...state.visualSettings, ...Object.fromEntries(keys.map(key => [key, defaultVisualizerSettings[key]])) }
      : { ...defaultVisualizerSettings };
    localStorage.setItem("auralis.visual.settings", JSON.stringify(visualSettings));
    return { visualSettings };
  }),
  setActivePage: (activePage) => set({ activePage }),
  requestNativeOutputForVst: () => {
    if (get().uiSettings.nativeOutputEnabled) return true;
    set(state => ({
      activePage: "devices",
      nativeOutputGuideRequest: state.nativeOutputGuideRequest + 1
    }));
    return false;
  },
  setAccent: (accent) => {
    localStorage.setItem("auralis.accent", accent);
    set({ accent });
  },
  setUiSetting: (key, value) => set((state) => {
    const stableValue = key === "startupPage" ? normalizeStartupPage(value) : value;
    const uiSettings = { ...state.uiSettings, [key]: stableValue };
    localStorage.setItem("auralis.ui.settings", JSON.stringify(uiSettings));
    return { uiSettings };
  }),
  setObsMode: (obsMode) => set((state) => ({
    obsMode,
    activePage: obsMode ? "nowPlaying" : state.activePage
  })),
  setYoutubeWebMode: (youtubeWebMode) => {
    try { localStorage.setItem(YOUTUBE_MODE_STORAGE_KEY, youtubeWebMode ? "web" : "stream"); } catch { /* Not remembered. */ }
    set({ youtubeWebMode });
  }
}) satisfies Partial<PlayerState>;
