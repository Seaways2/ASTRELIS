import { useEffect, useState } from "react";

// Use the same fraction for the native input region and the two CSS layers.
// A zoom change must not switch between inline and raised ears.
export function pawBandFraction(width: number, height: number, compact: boolean) {
  if (!(width > 0 && height > 0)) return 0;
  const limit = compact
    ? Math.min(40, height * .19, Math.max(height * .08, height - 114))
    : Math.min(98, height * .098, Math.max(height * .05, height - 380));
  return Math.min(width * .071, limit) / height;
}

export function usePawBand(enabled: boolean, compact: boolean) {
  const [fraction, setFraction] = useState(0);
  // App sends window:glass first. Keep this after its passive effect so
  // Windows accepts the band when switching from acrylic to a cafe skin.
  useEffect(() => {
    const shape = window.desktop?.setPawBand;
    if (!enabled || !shape) return;
    let version = 0;
    let previous = -1;
    const resize = async () => {
      const next = pawBandFraction(window.innerWidth, window.innerHeight, compact);
      // The native resize listener already resizes an unchanged region.
      if (next === previous) return;
      previous = next;
      const ticket = ++version;
      const ok = await shape(next).catch(() => false);
      if (ticket !== version) return;
      if (!ok) previous = -1;
      setFraction(ok ? next : 0);
    };
    void resize();
    window.addEventListener("resize", resize);
    return () => {
      version++;
      window.removeEventListener("resize", resize);
    };
  }, [enabled, compact]);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      setFraction(0);
      void window.desktop?.setPawBand?.(0).catch(() => {});
    };
  }, [enabled]);
  return enabled ? fraction : 0;
}
