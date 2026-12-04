import { create } from "zustand";

/** Now-playing page preferences (2.18.40), kept apart from playerStore's uiSettings. */
export interface NowPlayingSettings {
  /** Synced lyrics over the bottom of the visualizer. */
  showLyrics: boolean;
}

const key = "astrelis.appearance.nowplaying.v1";
export const DEFAULT_NOW_PLAYING_SETTINGS: NowPlayingSettings = { showLyrics: true };

export function normalizeNowPlayingSettings(value: unknown): NowPlayingSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    showLyrics: typeof input.showLyrics === "boolean" ? input.showLyrics : DEFAULT_NOW_PLAYING_SETTINGS.showLyrics
  };
}

const read = () => {
  try { return normalizeNowPlayingSettings(JSON.parse(localStorage.getItem(key) || "null")); }
  catch { return normalizeNowPlayingSettings(null); }
};

interface NowPlayingState {
  settings: NowPlayingSettings;
  update(patch: Partial<NowPlayingSettings>): void;
}

export const useNowPlayingStore = create<NowPlayingState>((set, get) => ({
  settings: read(),
  update: patch => {
    const settings = normalizeNowPlayingSettings({ ...get().settings, ...patch });
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep the choice for this run if storage is unavailable. */ }
    set({ settings });
  }
}));
