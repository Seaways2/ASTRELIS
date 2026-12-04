import { useEffect, useState } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Calm visuals (VisualizerSceneOptions.calm): softer beat flashes, no black-hole
 * shockwaves or galaxy density waves, half the motion speed. They follow the
 * app's animations switch and the system's "reduce motion" setting; in OBS
 * mode only the app's own switch counts, so the stream does not change with
 * the streaming machine's accessibility settings.
 */
export function visualizerCalm(animations: boolean, reducedMotion: boolean, obsMode: boolean) {
  return !animations || (!obsMode && reducedMotion);
}

/** The system's "reduce motion" setting, kept current. */
export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    if (!media) return;
    const change = () => setReduced(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return reduced;
}
