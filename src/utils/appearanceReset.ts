import type { UiSettings } from "../stores/playerStore";

/** The shipped accent (stores/player/settingsSlice.ts: `localStorage.getItem("auralis.accent") || "#d7dde2"`). */
export const DEFAULT_ACCENT = "#d7dde2";

/**
 * The interface settings "恢复外观默认" puts back. A whitelist on purpose: the
 * same object holds the audio route (nativeOutputEnabled, hdmi*), the online
 * rack demo, the startup page and the background images, which a reset of the
 * look must never touch. lowPerformanceMode stays out too: it is the System
 * page's performance mode and also suspends the VST rack and crossfades.
 */
export const APPEARANCE_UI_KEYS = [
  "colorMode", "windowOpacity", "blurStrength", "glassMaterial", "glowStrength",
  "animations", "visualTransition",
  "gpuAccelerationEnabled", "gpuQuality", "gpuAutoQuality"
] as const satisfies ReadonlyArray<keyof UiSettings>;

export type AppearanceUiKey = typeof APPEARANCE_UI_KEYS[number];

/** The keys of `current` that differ from `defaults`, with their default values. */
export function appearanceUiPatch(current: UiSettings, defaults: UiSettings): Partial<Pick<UiSettings, AppearanceUiKey>> {
  const patch: Partial<Record<AppearanceUiKey, unknown>> = {};
  for (const key of APPEARANCE_UI_KEYS) if (current[key] !== defaults[key]) patch[key] = defaults[key];
  return patch as Partial<Pick<UiSettings, AppearanceUiKey>>;
}
