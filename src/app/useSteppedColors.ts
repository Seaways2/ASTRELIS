import { useEffect, useRef, useState } from "react";
import { colorStepFrames } from "../utils/color";

/** Colour transitions: 7 writes, the first at once, then one every 210 ms (about 1.3 s in all). */
export const COLOR_STEPS = 7;
export const COLOR_STEP_MS = 210;

/**
 * Follows `target` (a list of CSS colours). With `animate` it moves there in
 * COLOR_STEPS eased steps from whatever is shown now, so a change in the
 * middle of a transition carries on from the current colour without a jump;
 * without it the target is shown at once. Never per frame: every change
 * repaints the surfaces that use the colours.
 */
export function useSteppedColors(target: readonly string[], animate: boolean): string[] {
  const key = target.join("|");
  const [shown, setShown] = useState<string[]>(() => [...target]);
  const shownRef = useRef<string[]>(shown);
  useEffect(() => {
    const next = key.split("|");
    const show = (colors: string[]) => { shownRef.current = colors; setShown(colors); };
    const from = shownRef.current;
    if (from.join("|") === key) return;
    if (!animate || from.length !== next.length) { show(next); return; }
    const frames = colorStepFrames(from, next, COLOR_STEPS);
    let index = 0, timer = 0;
    const tick = () => {
      show(frames[index++]);
      if (index < frames.length) timer = window.setTimeout(tick, COLOR_STEP_MS);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [key, animate]);
  return shown;
}
