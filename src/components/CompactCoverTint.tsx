import { useEffect, useState, type CSSProperties } from "react";
import { useAtmosphereStore } from "../stores/atmosphereStore";
import { coverPalette } from "../utils/atmosphere";

/**
 * A faint wash of the cover's colours behind the compact window's controls.
 * The colours are read once per cover (a 32x32 sample, as AtmosphereLayer does)
 * and written as two CSS variables; nothing runs per frame. Covers whose host
 * does not allow reading the pixels fall back to the accent. Like AtmosphereLayer,
 * it follows the 封面氛围色 setting: when that is off the wash uses the accent
 * and the cover is not loaded at all.
 */
export function CompactCoverTint({ cover, accent }: { cover?: string; accent: string }) {
  const coverColors = useAtmosphereStore(state => state.settings.coverColors);
  const [palette, setPalette] = useState<[string, string]>([accent, accent]);
  useEffect(() => {
    let cancelled = false;
    const commit = (colors: [string, string]) => { if (!cancelled) setPalette(old => old.join() === colors.join() ? old : colors); };
    commit([accent, accent]);
    if (!coverColors || !cover) return () => { cancelled = true; };
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 32;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, 32, 32);
        commit(coverPalette(context.getImageData(0, 0, 32, 32).data, accent));
      } catch { commit([accent, accent]); }
    };
    image.onerror = () => commit([accent, accent]);
    image.src = cover;
    return () => { cancelled = true; image.onload = image.onerror = null; image.removeAttribute("src"); };
  }, [accent, cover, coverColors]);
  return <i className="compact-cover-tint" aria-hidden="true"
    style={{ "--compact-tint-a": palette[0], "--compact-tint-b": palette[1] } as CSSProperties} />;
}
