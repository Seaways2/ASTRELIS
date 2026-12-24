import { useEffect, type MutableRefObject } from "react";
import type { ShellState } from "../app/appShell";
import type { ImmersiveMode } from "../app/useImmersiveMode";

/** F11 and Escape: video fullscreen, immersive mode and OBS mode. */
export function useWindowModeKeys({ state, immersive, videoActiveRef, detachVideo, setVisualSettingsOpen }: {
  state: ShellState; immersive: ImmersiveMode; videoActiveRef: MutableRefObject<boolean>;
  detachVideo(): Promise<void>; setVisualSettingsOpen(open: boolean): void;
}) {
  const { immersiveMode, setImmersiveMode, exitImmersiveMode, consumeFullscreenEscape } = immersive;
  useEffect(() => {
    const handleWindowModeKeyDown = (event: KeyboardEvent) => {
      if (videoActiveRef.current && (event.key === "F11" || event.key === "Escape")) {
        event.preventDefault(); if (event.key === "F11") void detachVideo(); return;
      }
      if (event.key === "F11") {
        event.preventDefault();
        if (immersiveMode) {
          void exitImmersiveMode();
        } else {
          state.setActivePage("nowPlaying");
          setVisualSettingsOpen(false);
          setImmersiveMode(true);
        }
      } else if (event.key === "Escape" && immersiveMode) {
        // Escape in fullscreen only leaves fullscreen; the next one leaves immersive mode.
        if (!consumeFullscreenEscape()) void exitImmersiveMode();
      } else if (event.key === "Escape" && state.obsMode) {
        state.setObsMode(false);
      }
    };
    window.addEventListener("keydown", handleWindowModeKeyDown);
    return () => window.removeEventListener("keydown", handleWindowModeKeyDown);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [state.obsMode, immersiveMode, setImmersiveMode, exitImmersiveMode, consumeFullscreenEscape, detachVideo]);
}
