import { useCallback, useEffect, useRef, type WheelEvent as ReactWheelEvent } from "react";
import { modes, visualTransitionTimings, type ShellState } from "../app/appShell";
import { GL_VISUALIZER_MODES } from "../visualizers/visualizerScene";

/** The wheel over the visualizer switches to the next or previous mode, one per gesture. */
export function useVisualizerWheel(state: ShellState, glVisualsAvailable: boolean) {
  const visualWheelDelta = useRef(0);
  const visualWheelResetTimer = useRef<number | undefined>(undefined);
  const visualWheelLockedUntil = useRef(0);
  const switchVisualizer = state.setVisualizer;
  const handleVisualizerWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || (event.target as Element).closest(".visual-settings-panel, .visualizer-menu")) return;
    const rawDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(rawDelta) < .5) return;
    event.preventDefault();

    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? Math.max(240, window.innerHeight * .7) : 1;
    const now = performance.now();
    if (now < visualWheelLockedUntil.current) {
      visualWheelDelta.current = 0;
      return;
    }
    visualWheelDelta.current += rawDelta * unit;
    window.clearTimeout(visualWheelResetTimer.current);
    visualWheelResetTimer.current = window.setTimeout(() => { visualWheelDelta.current = 0; }, 160);
    if (Math.abs(visualWheelDelta.current) < 60) return;

    // Modes that cannot draw here (GL without GPU acceleration) are skipped.
    const choices = modes.filter(mode => glVisualsAvailable || !GL_VISUALIZER_MODES.includes(mode.id));
    const currentIndex = Math.max(0, choices.findIndex(mode => mode.id === state.visualizer));
    const direction = visualWheelDelta.current > 0 ? 1 : -1;
    const nextIndex = (currentIndex + direction + choices.length) % choices.length;
    visualWheelDelta.current = 0;
    const timing = visualTransitionTimings[state.uiSettings.visualTransition];
    visualWheelLockedUntil.current = now + timing.out + timing.in + 180;
    switchVisualizer(choices[nextIndex].id);
  }, [state.uiSettings.visualTransition, state.visualizer, switchVisualizer, glVisualsAvailable]);
  useEffect(() => () => window.clearTimeout(visualWheelResetTimer.current), []);
  return { switchVisualizer, handleVisualizerWheel };
}
