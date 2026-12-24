import { useCallback, useEffect, useRef, useState } from "react";
import type { ShellState } from "../app/appShell";
import { useAurora } from "../app/AuroraControls";
import { useStarfieldBackend } from "../app/StarfieldBackend";
import { useStudio } from "../app/StudioControls";
import type { VisualizerMode } from "../types/audio";
import { GL_VISUALIZER_MODES } from "../visualizers/visualizerScene";

/** What draws the chosen visualizer here (GL, worker or 2D), and the note shown when a GL mode had to fall back. */
export function useVisualizerBackend({ state, glVisualsAvailable, visualTheme, displayCover }: {
  state: ShellState; glVisualsAvailable: boolean; visualTheme: string; displayCover?: string;
}) {
  const displayedVisualizer: VisualizerMode = GL_VISUALIZER_MODES.includes(state.visualizer) && !glVisualsAvailable ? "spectrum" : state.visualizer;
  const stars = useStarfieldBackend(displayedVisualizer === "particles", glVisualsAvailable, state.obsMode);
  const [mirrorFailed, setMirrorFailed] = useState(false);
  const workerGL = glVisualsAvailable && !state.obsMode && typeof Worker !== "undefined" &&
    typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function";
  const studio = useStudio(displayedVisualizer,workerGL);
  const aurora = useAurora(displayedVisualizer, visualTheme, displayCover, workerGL && !mirrorFailed);
  const visualizerAccent = aurora.accent;
  useEffect(() => {
    if (!aurora.prefs.liquid || displayedVisualizer !== "mirror") setMirrorFailed(false);
  }, [aurora.prefs.liquid, displayedVisualizer]);
  const [glFallbackNote, setGlFallbackNote] = useState<VisualizerMode>();
  const glFallbackTimer = useRef(0);
  const showGlFallbackNote = useCallback((mode: VisualizerMode) => {
    if (mode === "mirror") setMirrorFailed(true);
    setGlFallbackNote(mode);
    window.clearTimeout(glFallbackTimer.current);
    glFallbackTimer.current = window.setTimeout(() => setGlFallbackNote(undefined), 6000);
  }, []);
  useEffect(() => () => window.clearTimeout(glFallbackTimer.current), []);
  return { displayedVisualizer, stars, studio, aurora, visualizerAccent, mirrorFailed, glFallbackNote, showGlFallbackNote };
}
export type VisualizerBackend = ReturnType<typeof useVisualizerBackend>;
