import { useEffect, useState } from "react";

/** How long the colours cross-fade when the colour mode changes (color.css uses the same length). */
export const THEME_FADE_MS = 320;

/**
 * True for a moment after the window switches between dark and light, while
 * color.css lets the main surfaces' colours ease over instead of cutting. It
 * is derived during render, so the fade attribute reaches the DOM in the same
 * commit as the new theme class and the browser starts the transitions; set
 * from an effect, the new colours could already be applied without them.
 * Off when `enabled` is false (animations off, ECO, reduced motion).
 */
export function useThemeFade(light: boolean, enabled: boolean): boolean {
  const [fade, setFade] = useState({ light, active: false });
  if (fade.light !== light) setFade({ light, active: enabled });
  useEffect(() => {
    if (!fade.active) return;
    const timer = window.setTimeout(() => setFade(current => current === fade ? { ...current, active: false } : current), THEME_FADE_MS + 80);
    return () => window.clearTimeout(timer);
  }, [fade]);
  return fade.active && enabled;
}
