import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayerStore } from "../stores/playerStore";

/** Pointer idle time after which fullscreen hides the cursor and the overlay controls. */
export const IMMERSIVE_IDLE_MS = 2500;
/** An Escape that arrives this soon after leaving fullscreen was the one that left it. */
const FULLSCREEN_ESCAPE_GRACE_MS = 400;

const documentFullscreen = () => document.fullscreenElement === document.documentElement;

/**
 * Immersive (full-window visualizer) mode. With click-through enabled the
 * overlay controls hide after 3 s unless the pointer is over their sensor.
 * Fullscreen inside it works like a film: after IMMERSIVE_IDLE_MS without
 * pointer movement the cursor and the controls hide, and any movement brings
 * them back; locked, fullscreen behaves as a locked window. `holdControls`
 * (the tuning panel is open) keeps everything shown.
 */
export function useImmersiveMode({ clickThrough, holdControls = false, onEnter }: { clickThrough: boolean; holdControls?: boolean; onEnter(): void }) {
  const [immersiveMode, setImmersiveMode] = useState(false);
  const [immersiveControlsVisible, setImmersiveControlsVisible] = useState(true);
  const [immersiveFullscreen, setImmersiveFullscreen] = useState(documentFullscreen);
  const [immersiveCursorHidden, setImmersiveCursorHidden] = useState(false);
  const immersiveHideTimer = useRef(0);
  const immersiveSensorHovered = useRef(false);
  const fullscreenExitedAt = useRef(0);
  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  useEffect(() => {
    // The sensor unmounts with the mode, often under the pointer (its ✕ closes
    // it), so its mouseleave never comes: a stale "hovered" kept the next
    // session's controls from ever hiding.
    immersiveSensorHovered.current = false;
    // For the same reason a lock's bypass (taken on the sensor) is never given back: give it back here.
    window.desktop?.setClickThroughBypass(false);
    window.desktop?.setImmersive(immersiveMode);
    if (immersiveMode) onEnterRef.current();
    return () => window.desktop?.setImmersive(false);
  }, [immersiveMode]);
  useEffect(() => {
    const sync = () => {
      const active = documentFullscreen();
      if (!active) fullscreenExitedAt.current = performance.now();
      setImmersiveFullscreen(active);
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  // Leaving immersive mode by any path never leaves the window fullscreen.
  useEffect(() => {
    if (!immersiveMode && documentFullscreen()) void document.exitFullscreen().catch(() => undefined);
  }, [immersiveMode]);

  const exitImmersiveMode = useCallback(async () => {
    const current = usePlayerStore.getState();
    if (current.obsMode) current.setObsMode(false);
    // Fullscreen ends first, so the window is back to its own size before
    // immersive mode returns it to the bounds it started from.
    if (documentFullscreen()) await document.exitFullscreen().catch(() => undefined);
    setImmersiveMode(false);
  }, []);
  const toggleImmersiveFullscreen = useCallback(async () => {
    if (documentFullscreen()) await document.exitFullscreen().catch(() => undefined);
    else await document.documentElement.requestFullscreen().catch(() => undefined);
  }, []);
  /**
   * Escape in fullscreen leaves fullscreen, not immersive mode. Electron may
   * exit fullscreen itself before the key reaches the page, so an Escape just
   * after the exit counts as that one too. True when the key was used up.
   */
  const consumeFullscreenEscape = useCallback(() => {
    if (documentFullscreen()) { void document.exitFullscreen().catch(() => undefined); return true; }
    return performance.now() - fullscreenExitedAt.current < FULLSCREEN_ESCAPE_GRACE_MS;
  }, []);

  // Locked (click-through), fullscreen is a desktop background: the pointer
  // belongs to the desktop, so it neither hides the cursor nor wakes the
  // controls; only the sensor brings them back, as in a locked window (2.18.43).
  const fullscreenIdle = immersiveMode && immersiveFullscreen && !clickThrough;
  const hidesWhenIdle = immersiveMode && (clickThrough || immersiveFullscreen) && !holdControls;
  const cancelImmersiveHide = useCallback(() => {
    window.clearTimeout(immersiveHideTimer.current);
    immersiveHideTimer.current = 0;
  }, []);
  // In fullscreen only rest counts: a pointer resting on the controls (it is
  // there right after clicking the fullscreen button) hides them too, and any
  // movement brings them back. Keyboard focus inside them keeps them shown.
  const scheduleImmersiveHide = useCallback(() => {
    cancelImmersiveHide();
    if (!hidesWhenIdle || (immersiveSensorHovered.current && !fullscreenIdle)) return;
    immersiveHideTimer.current = window.setTimeout(() => {
      if (immersiveSensorHovered.current && !fullscreenIdle) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.closest(".immersive-actions")) {
        // Only keyboard focus keeps them. A clicked button keeps focus too (the
        // fullscreen button, just clicked), which kept them, and the cursor,
        // from ever hiding; it lets go, so a key cannot press a hidden button.
        if (focused.matches(":focus-visible")) return;
        focused.blur();
      }
      setImmersiveControlsVisible(false);
      if (fullscreenIdle) setImmersiveCursorHidden(true);
    }, fullscreenIdle ? IMMERSIVE_IDLE_MS : 3000);
  }, [cancelImmersiveHide, hidesWhenIdle, fullscreenIdle]);
  useEffect(() => {
    cancelImmersiveHide();
    setImmersiveControlsVisible(true);
    setImmersiveCursorHidden(false);
    if (hidesWhenIdle) scheduleImmersiveHide();
    return cancelImmersiveHide;
  }, [hidesWhenIdle, cancelImmersiveHide, scheduleImmersiveHide]);
  // Fullscreen: any pointer or key activity shows the cursor and the controls again.
  useEffect(() => {
    if (!fullscreenIdle) return;
    let lastX = Number.NaN, lastY = Number.NaN;
    const wake = (event: Event) => {
      // Only real movement: Chromium can repeat a move at the same spot when
      // what is under the cursor changes (the controls fading, the cursor style).
      if (event instanceof PointerEvent && event.type === "pointermove") {
        const still = Math.abs(event.screenX - lastX) + Math.abs(event.screenY - lastY) < 2;
        lastX = event.screenX; lastY = event.screenY;
        if (still) return;
      }
      setImmersiveCursorHidden(false);
      setImmersiveControlsVisible(true);
      scheduleImmersiveHide();
    };
    const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    events.forEach(name => window.addEventListener(name, wake, { passive: true }));
    return () => events.forEach(name => window.removeEventListener(name, wake));
  }, [fullscreenIdle, scheduleImmersiveHide]);

  return {
    immersiveMode, setImmersiveMode, immersiveControlsVisible, setImmersiveControlsVisible,
    immersiveSensorHovered, exitImmersiveMode, cancelImmersiveHide, scheduleImmersiveHide,
    immersiveFullscreen, immersiveCursorHidden: fullscreenIdle && immersiveCursorHidden,
    toggleImmersiveFullscreen, consumeFullscreenEscape
  };
}
export type ImmersiveMode = ReturnType<typeof useImmersiveMode>;
