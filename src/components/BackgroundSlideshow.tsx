import { useEffect, useRef, useState } from "react";

// The crossfade (background-crossfade) lasts 1.2 s; the older layer goes after it.
const CROSSFADE_MS = 1300;

type Layer = { source: string; position: string };

/**
 * The custom background. A new picture fades in over the old one once it has
 * loaded; then the old layer is dropped so only one full-window picture stays
 * decoded. `position` is the crop (background-position, in percentages) of the
 * current picture: a later framing (faces found) moves it without a new fade,
 * and the picture fading out keeps its own.
 */
export function BackgroundSlideshow({ url, position = { x: 50, y: 50 } }: { url: string; position?: { x: number; y: number } }) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const current = `${position.x}% ${position.y}%`;
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled) setLayers(previous => previous.at(-1)?.source === url ? previous
        : [...previous.slice(-1), { source: url, position: currentRef.current }]);
    };
    image.src = url;
    return () => { cancelled = true; image.onload = null; };
  }, [url]);
  useEffect(() => {
    setLayers(previous => {
      const last = previous.at(-1);
      return last && last.source === url && last.position !== current ? [...previous.slice(0, -1), { source: url, position: current }] : previous;
    });
  }, [url, current]);
  const newest = layers.at(-1)?.source;
  useEffect(() => {
    if (layers.length < 2) return;
    const timer = window.setTimeout(() => setLayers(previous => previous.slice(-1)), CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [layers.length, newest]);
  return <div className="custom-background-layer" aria-hidden="true">
    {layers.map((layer, index) => <div key={layer.source} style={{
      position: "absolute", inset: 0, backgroundPosition: layer.position, backgroundSize: "cover",
      backgroundImage: `url("${layer.source.replace(/"/g, "%22")}")`,
      animation: index === layers.length - 1 ? "background-crossfade 1.2s ease both" : undefined
    }} />)}
  </div>;
}
