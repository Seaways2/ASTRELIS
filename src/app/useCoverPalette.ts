import { useEffect, useState } from "react";
import { coverPalette } from "../utils/atmosphere";

/** Artwork colours, most important first; the second may be "" when the cover has one colour. */
export type CoverColors = [string, string];

const SAMPLE_SIZE = 32;
const CACHE_LIMIT = 32;
const cache = new Map<string, Promise<CoverColors | null>>();

/**
 * Samples a cover once per URL (a 32x32 thumbnail) and remembers the result,
 * so the atmosphere layer and the follow-cover accent share one decode. A
 * cover that cannot be read (no CORS, broken image) or has no colour in it
 * (black and white) gives null; only the colourless result is remembered,
 * a failed load is tried again the next time the cover is asked for.
 */
export function loadCoverPalette(url: string): Promise<CoverColors | null> {
  const cached = cache.get(url);
  if (cached) {
    // Most recently used last.
    cache.delete(url);
    cache.set(url, cached);
    return cached;
  }
  const loading = new Promise<CoverColors | null>(resolve => {
    // A load that failed (network, decode, tainted canvas) may work next time,
    // so it is forgotten; a cover that was read and has no colour stays cached.
    const fail = () => {
      if (cache.get(url) === loading) cache.delete(url);
      resolve(null);
    };
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) { fail(); return; }
        context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const [first, second] = coverPalette(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data, "");
        resolve(first ? [first, second] : null);
      } catch { fail(); }
    };
    image.onerror = fail;
    image.src = url;
  });
  cache.set(url, loading);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return loading;
}

/**
 * The current cover's colours while `active`. While a new cover loads, the
 * previous cover's colours stay, so a track change moves straight from the
 * old colour to the new one instead of dropping back to the theme colour in
 * between. Without a cover (or inactive) it is null.
 */
export function useCoverPalette(cover: string | undefined, active: boolean): CoverColors | null {
  const [result, setResult] = useState<CoverColors | null>(null);
  useEffect(() => {
    if (!active || !cover) { setResult(null); return; }
    let cancelled = false;
    void loadCoverPalette(cover).then(colors => {
      if (!cancelled) setResult(old => old && colors && old.join() === colors.join() ? old : colors);
    });
    return () => { cancelled = true; };
  }, [cover, active]);
  return active && cover ? result : null;
}
