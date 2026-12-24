import { useEffect } from "react";
import type { ShellState } from "../app/appShell";
import { colorModeOf } from "../utils/aeroGlass";
import { pluginWindowAppearanceOf } from "../utils/pluginWindowAppearance";
import type { resolveSkin } from "../utils/skin";

/** Hands the theme to the native windows: the backdrop material, the plugin windows and the colour theme. */
export function useWindowAppearance({ state, shell, fixedShell, shellLight, lightTheme, accentTarget, chromeAccent, lowPerformanceMode, customBackgroundActive }: {
  state: ShellState; shell: ReturnType<typeof resolveSkin>; fixedShell: boolean; shellLight: boolean; lightTheme: boolean;
  accentTarget: string; chromeAccent: string; lowPerformanceMode: boolean; customBackgroundActive: boolean;
}) {
  const colorMode = colorModeOf(state.uiSettings);
  useEffect(() => {
    // Wallpaper already has an opaque backing. A second DWM material is
    // invisible inside the page but can show through its transparent corners.
    window.desktop?.setWindowGlass(
      fixedShell || state.obsMode || lowPerformanceMode || customBackgroundActive ? "none" : state.uiSettings.glassMaterial
    );
  }, [fixedShell, state.obsMode, lowPerformanceMode, customBackgroundActive, state.uiSettings.glassMaterial]);
  useEffect(() => {
    // The native plugin windows draw their title bar in the player's theme (open ones repaint).
    window.desktop?.setPluginWindowAppearance?.(pluginWindowAppearanceOf(shellLight, shell?.accent ?? accentTarget, chromeAccent));
  }, [shellLight, shell?.accent, accentTarget, chromeAccent]);
  useEffect(() => {
    // Keep matchMedia on the original source, including system mode. The shell sets its own color-scheme.
    window.desktop?.setColorTheme(colorMode);
    document.documentElement.style.colorScheme = lightTheme ? "light" : "dark";
  }, [colorMode, lightTheme]);
}
