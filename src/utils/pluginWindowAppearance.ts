import { parseColor } from "./color";

/** The theme the native plugin windows draw their title bar in (2.18.41). */
export interface PluginWindowAppearance {
  theme: "dark" | "light";
  /** The theme accent: the title bar's wash and the pinned button. */
  accent: string;
  /** The accent already made readable on the player's surface: the title marker and the pin icon. */
  accentText: string;
}

const toHex = (color: string, fallback: string) => {
  const rgb = parseColor(color);
  if (!rgb) return fallback;
  return `#${rgb.map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0")).join("")}`;
};

/** Hex colours only cross to the host; anything unreadable falls back to the classic cyan. */
export function pluginWindowAppearanceOf(light: boolean, accent: string, accentText: string): PluginWindowAppearance {
  return { theme: light ? "light" : "dark", accent: toHex(accent, "#39d9e9"), accentText: toHex(accentText, "#72dce7") };
}
