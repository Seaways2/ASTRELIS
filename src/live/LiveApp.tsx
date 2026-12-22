import { lazy, Suspense } from "react";
import { livePageOf } from "./liveStream";

// The OBS output pages, one live.html for all: /live/visualizer, /live/lyrics
// and /live/nowplaying (?page= in the source build). Each page loads only its
// own code: the lyrics and song card pages never load the visualizers.

const pages = {
  visualizer: lazy(() => import("./LiveVisualizer")),
  lyrics: lazy(() => import("./LiveLyrics")),
  nowplaying: lazy(() => import("./LiveNowPlaying"))
};

export function LiveApp() {
  const Page = pages[livePageOf(window.location)];
  return <Suspense fallback={null}><Page /></Suspense>;
}
