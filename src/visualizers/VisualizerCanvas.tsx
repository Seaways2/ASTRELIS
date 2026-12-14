import type { AuroraOptions } from "./auroraPalette";
import { useEffect, useRef, useState } from "react";
import type { VisualizerMode, VisualizerRenderSettings } from "../types/audio";
import { acquireVisualizerHost, releaseVisualizerHost, type VisualizerHost } from "./visualizerHost";
import { DEFAULT_VISUALIZER_BUDGET, type VisualizerBudget, type VisualizerPointer } from "./visualizerScene";

export { PARTICLE_EFFECT_UNIT_CAP } from "./visualizerScene";

interface VisualizerCanvasProps {
  aurora?: AuroraOptions;
  mode: VisualizerMode;
  accent: string;
  settings: VisualizerRenderSettings;
  glowStrength?: number;
  onFps?: (fps: number) => void;
  playbackActive?: boolean;
  /** The music is playing (defaults to playbackActive, which ECO keeps false); paused, the scene eases to a stop and rests. */
  playing?: boolean;
  visible?: boolean;
  backgroundUrl?: string;
  backgroundBrightness?: number;
  backgroundOpacity?: number;
  /** Calm visuals (see visualizerCalm): softer flashes, no shockwaves or density waves, slower motion. */
  calm?: boolean;
  /** The visual quality level's resolution and particle budget (see visualizerBudgetOf). */
  budget?: VisualizerBudget;
  /** The wallpaper's crop (background-position, percentages), so the lens re-samples the same spot. */
  backgroundFocusX?: number;
  backgroundFocusY?: number;
  /** Hover and press effects (see VisualizerPointer); the page turns them off for ECO, OBS and reduced motion. */
  interactive?: boolean;
  /** The page shows this canvas inverted, as ink (the light theme); see VisualizerSceneOptions.ink. */
  ink?: boolean;
  /** The chosen mode could not draw here (a GL mode without WebGL2); the bar spectrum is shown instead. */
  onFallback?: (mode: VisualizerMode, reason: string) => void;
}

/** What a GL mode that cannot draw shows instead. */
const FALLBACK_MODE: VisualizerMode = "spectrum";

/** The scene itself lives in visualizerScene.ts and normally draws in a worker (see VisualizerHost). */
export function VisualizerCanvas({
  aurora,
  mode,
  accent,
  settings,
  glowStrength = 1,
  onFps,
  playbackActive = true,
  playing = playbackActive,
  visible = true,
  backgroundUrl,
  backgroundBrightness = 1,
  backgroundOpacity = 1,
  calm = false,
  budget = DEFAULT_VISUALIZER_BUDGET,
  backgroundFocusX = 50,
  backgroundFocusY = 50,
  interactive = false,
  ink = false,
  onFallback
}: VisualizerCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const host = useRef<VisualizerHost>();
  const fpsListener = useRef(onFps);
  fpsListener.current = onFps;
  /** The latest pointer state, handed to every new scene so it starts where the pointer is. */
  const pointerState = useRef<VisualizerPointer>({ x: .5, y: .5, inside: false, pressed: false });
  // Bumped when a canvas element cannot be used, so React mounts a new one.
  const [canvasGeneration, setCanvasGeneration] = useState(0);
  // The mode whose scene failed on this canvas: it shows the spectrum on a new canvas instead.
  // The user's choice is kept; picking the mode again (a new component) tries once more.
  const [failedMode, setFailedMode] = useState<VisualizerMode>();
  const shownMode = failedMode === mode ? FALLBACK_MODE : mode;
  const liquid = Boolean(aurora?.liquid);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const fallbackListener = useRef(onFallback);
  fallbackListener.current = onFallback;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const current = acquireVisualizerHost(canvas);
    if (!current) {
      if (liquid) { fallbackListener.current?.("mirror", "Canvas transfer failed"); return; }
      if (canvasGeneration < 3) setCanvasGeneration(canvasGeneration + 1);
      return;
    }
    current.onFps = fps => fpsListener.current?.(fps);
    current.onFailed = reason => {
      const failed = modeRef.current;
      if (canvasGeneration >= 2) return;
      if (failed === "mirror" && liquid) { fallbackListener.current?.(failed, reason); return; }
      if (failed === "particleBloom" || failed === "liquidAurora") {
        setFailedMode(failed);
        fallbackListener.current?.(failed, reason);
      }
      // The failed canvas may hold a webgl2 context: the spectrum needs a fresh element.
      setCanvasGeneration(generation => generation + 1);
    };
    host.current = current;
    return () => {
      current.onFailed = undefined;
      host.current = undefined;
      releaseVisualizerHost(canvas);
    };
  }, [canvasGeneration, liquid]);

  // Only the fields the scene reads are sent. A change reaches the running
  // scene in place (VisualizerScene.update); only a new particle population
  // builds a new one, so pausing, sliders and colour changes never restart it.
  const { smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
    auroraCurl, auroraSpeed, auroraSpan, flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference } = settings;
  const { maxBackingRatio, maxBackingPixels, particleScale, glintScale } = budget;
  useEffect(() => {
    const current = host.current;
    if (!current || !visible) return;
    current.configure({
      aurora: shownMode === mode ? aurora : undefined, mode: shownMode, accent, glowStrength, playbackActive, backgroundBrightness, backgroundOpacity, interactive, ink,
      settings: { smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
        auroraCurl, auroraSpeed, auroraSpan, flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference },
      calm, playing,
      budget: { maxBackingRatio, maxBackingPixels, particleScale, glintScale }
    });
    if (interactive) current.pointer({ ...pointerState.current, pressed: false });
    return () => current.stop();
  }, [
    mode, aurora, shownMode, accent, glowStrength, backgroundBrightness, backgroundOpacity, playbackActive, visible, interactive, ink,
    smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
    auroraCurl, auroraSpeed, auroraSpan, flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference, calm, playing,
    maxBackingRatio, maxBackingPixels, particleScale, glintScale, canvasGeneration
  ]);

  useEffect(() => {
    host.current?.setBackground(backgroundUrl);
  }, [backgroundUrl, canvasGeneration]);

  // The crop moves with face framing and window resizes: it only updates the
  // lens, so the stars and smoothing are not reset.
  useEffect(() => {
    host.current?.setBackgroundFocus(backgroundFocusX, backgroundFocusY);
  }, [backgroundFocusX, backgroundFocusY, canvasGeneration]);

  // The scene gets the pointer as fractions of the canvas box: moves at most
  // once a frame, every press at once. Only the primary button presses;
  // the wheel (mode switch) and right-click (background menu) are untouched.
  useEffect(() => {
    const canvas = ref.current;
    const current = host.current;
    if (!canvas || !current || !interactive || !visible) return;
    const state = pointerState.current;
    let frame = 0;
    const send = (press = false) => current.pointer({ ...state, press });
    const locate = (event: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect();
      state.x = (event.clientX - bounds.left) / Math.max(1, bounds.width);
      state.y = (event.clientY - bounds.top) / Math.max(1, bounds.height);
      state.inside = true;
    };
    const move = (event: PointerEvent) => {
      locate(event);
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; send(); });
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      locate(event);
      state.pressed = true;
      cancelAnimationFrame(frame);
      frame = 0;
      send(true);
    };
    const up = () => {
      if (!state.pressed) return;
      state.pressed = false;
      send();
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      state.inside = false;
      state.pressed = false;
      send();
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("pointercancel", leave);
    window.addEventListener("pointerup", up);
    window.addEventListener("blur", leave);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("pointercancel", leave);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("blur", leave);
      leave();
    };
  }, [interactive, visible, canvasGeneration]);

  return <canvas ref={ref} key={canvasGeneration} className="visualizer-canvas" data-aurora={shownMode === mode && aurora && (aurora.liquid || aurora.preset !== "theme") ? "true" : undefined} />;
}
