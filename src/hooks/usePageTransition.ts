import { useEffect, useRef, useState } from "react";
import { visualTransitionTimings, type ShellState } from "../app/appShell";
import type { PageId } from "../types/audio";

/** The page on screen follows the chosen one through the configured out/in transition. */
export function usePageTransition(state: ShellState, motionEnabled: boolean) {
  const [renderedPage, setRenderedPage] = useState<PageId>(state.activePage);
  const [pageSwitchPhase, setPageSwitchPhase] = useState<"idle" | "out" | "in">("idle");
  const renderedPageRef = useRef<PageId>(state.activePage);
  const pageSwitchPhaseRef = useRef<"idle" | "out" | "in">("idle");
  const pageSwitchTimer = useRef<number | undefined>(undefined);
  const pageSwitchGeneration = useRef(0);
  useEffect(() => {
    const target = state.activePage;
    const generation = ++pageSwitchGeneration.current;
    window.clearTimeout(pageSwitchTimer.current);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    // Native browser views cannot follow renderer CSS transforms or opacity.
    if (!motionEnabled || reducedMotion || target === "online" || renderedPageRef.current === "online") {
      renderedPageRef.current = target;
      setRenderedPage(target);
      pageSwitchPhaseRef.current = "idle";
      setPageSwitchPhase("idle");
      return;
    }

    const timing = visualTransitionTimings[state.uiSettings.visualTransition];
    if (target === renderedPageRef.current) {
      if (pageSwitchPhaseRef.current === "idle") return;
      pageSwitchPhaseRef.current = "in";
      setPageSwitchPhase("in");
      pageSwitchTimer.current = window.setTimeout(() => {
        if (pageSwitchGeneration.current !== generation) return;
        pageSwitchPhaseRef.current = "idle";
        setPageSwitchPhase("idle");
      }, timing.in);
      return;
    }

    pageSwitchPhaseRef.current = "out";
    setPageSwitchPhase("out");
    pageSwitchTimer.current = window.setTimeout(() => {
      if (pageSwitchGeneration.current !== generation) return;
      renderedPageRef.current = target;
      setRenderedPage(target);
      pageSwitchPhaseRef.current = "in";
      setPageSwitchPhase("in");
      pageSwitchTimer.current = window.setTimeout(() => {
        if (pageSwitchGeneration.current !== generation) return;
        pageSwitchPhaseRef.current = "idle";
        setPageSwitchPhase("idle");
      }, timing.in);
    }, timing.out);
  }, [state.activePage, motionEnabled, state.uiSettings.visualTransition]);
  useEffect(() => () => {
    pageSwitchGeneration.current++;
    window.clearTimeout(pageSwitchTimer.current);
  }, []);
  return { renderedPage, pageSwitchPhase };
}
