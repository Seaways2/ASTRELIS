import { useLayoutEffect, useRef, type RefObject } from "react";
import { colorStepFrames, contrastPeakColor, readableAccent } from "../utils/color";
import { COLOR_STEPS, COLOR_STEP_MS } from "./useSteppedColors";

/**
 * Writes the shell's accent variables (--accent, made readable on `surface`;
 * --accent-raw; --meter-peak) straight onto `element`. With `animate` a new
 * target is reached in COLOR_STEPS steps from the colour shown now, so a
 * change mid-way carries on without a jump. The steps are written from a
 * timer, not through React state: a step must not re-render the whole shell
 * just to change three variables. Layout effect, so the first colour is in
 * place before the first paint.
 */
export function useSteppedAccent(element: RefObject<HTMLElement | null>, target: string, surface: string, animate: boolean): void {
  const shown = useRef(target);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const paint = (raw: string) => {
      shown.current = raw;
      node.style.setProperty("--accent", readableAccent(raw, surface));
      node.style.setProperty("--accent-raw", raw);
      node.style.setProperty("--meter-peak", contrastPeakColor(raw));
    };
    const from = shown.current;
    if (!animate || from === target) { paint(target); return; }
    const frames = colorStepFrames([from], [target], COLOR_STEPS);
    let index = 0, timer = 0;
    const tick = () => {
      paint(frames[index++][0]);
      if (index < frames.length) timer = window.setTimeout(tick, COLOR_STEP_MS);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [element, target, surface, animate]);
}
