import { useEffect, useMemo, useRef, useState } from "react";
import type { ShellState } from "../app/appShell";
import { useCoverPalette } from "../app/useCoverPalette";
import { useSteppedAccent } from "../app/useSteppedAccent";
import { useSystemAccent } from "../app/useSystemAccent";
import { DARK_THEME_SURFACE, coverAccent, readableAccent } from "../utils/color";

/** The accent the window is drawn with, and the shell element it is written onto. */
export function useShellAccent({ state, displayCover, lightTheme, lightSurface, motionEnabled, reducedMotion }: {
  state: ShellState; displayCover?: string; lightTheme: boolean; lightSurface: string; motionEnabled: boolean; reducedMotion: boolean;
}) {
  // The accent source: the chosen colour, the cover's main colour or the Windows
  // accent. The chosen colour (state.accent) is never overwritten and is the
  // fallback without a readable cover. A dynamic accent moves in a few steps.
  const accentSource = state.uiSettings.accentSource;
  const systemAccent = useSystemAccent(accentSource === "system");
  const coverAccentColors = useCoverPalette(displayCover, accentSource === "cover");
  const dynamicAccent = accentSource === "system" ? systemAccent
    : accentSource === "cover" ? (coverAccentColors && coverAccent(coverAccentColors)) ?? undefined
    : undefined;
  const accentTarget = dynamicAccent ?? state.accent;
  // The first dynamic colour after launch is shown at once: easing from the
  // chosen colour to it on every start would only look like a change.
  const [dynamicAccentSettled, setDynamicAccentSettled] = useState(false);
  useEffect(() => { if (dynamicAccent) setDynamicAccentSettled(true); }, [dynamicAccent]);
  // The interface reads the accent as text and icons: a pale accent is darkened
  // on the light window and a deep one lifted on the dark window, just enough
  // to be legible (OKLCH lightness only). useSteppedAccent writes --accent,
  // --accent-raw and --meter-peak onto the shell in a few steps without
  // re-rendering it; everything else takes the final colour once.
  const accentSurface = lightTheme ? lightSurface : DARK_THEME_SURFACE;
  const shellRef = useRef<HTMLElement>(null);
  useSteppedAccent(shellRef, accentTarget, accentSurface,
    accentSource !== "manual" && dynamicAccentSettled && motionEnabled && !reducedMotion);
  const interfaceAccent = useMemo(() => readableAccent(accentTarget, accentSurface), [accentTarget, accentSurface]);
  // The ambient backing keeps the colour as chosen on the dark window (it is no
  // text) and is only deepened on the light one, as before.
  const ambientAccent = useMemo(() => lightTheme ? readableAccent(accentTarget, lightSurface) : accentTarget,
    [lightTheme, accentTarget, lightSurface]);
  return { shellRef, accentTarget, interfaceAccent, ambientAccent };
}
