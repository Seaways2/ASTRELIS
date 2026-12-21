import { physicalModes } from "../utils/visualizerMode";
import type { StudioLook } from "./scenes/studioGL";
import type { StarDepth } from "./scenes/starfieldGL";
import type { AuroraOptions } from "./auroraPalette";
import { useEffect, useRef, useState } from "react";
import type { VisualizerMode, VisualizerRenderSettings } from "../types/audio";
import { bindGalaxyClick } from "./galaxyClick";
import { acquireVisualizerHost, releaseVisualizerHost, type VisualizerHost } from "./visualizerHost";
import { FIELD_MODES, GL_VISUALIZER_MODES, DEFAULT_VISUALIZER_BUDGET, type VisualizerAudioSource, type VisualizerBudget, type VisualizerPointer } from "./visualizerScene";

// Light theme: like the field scenes, these keep their light on the dark stage.
// Inverted into ink, the particle ring's overlapping glow turned to grey smudges.
const LIT_GL_MODES: readonly string[] = ["particleBloom", "liquidAurora"];

export { PARTICLE_EFFECT_UNIT_CAP } from "./visualizerScene";

export interface VisualizerCanvasProps {
  onFirstFrame?: () => void;
  sourceKey?: string;
  stopped?: boolean;
  studio?: StudioLook;
  gpuStars?: boolean;
  starDepth?: StarDepth;
  onStarsReady?: () => void;
  onBackendFailure?: (reason: string) => void;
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
  /** The analysis frames: audioEngine in the player, the received stream on the OBS output page. */
  audioSource: Required<VisualizerAudioSource>;
}

/** What a GL mode that cannot draw shows instead. */
const FALLBACK_MODE: VisualizerMode = "spectrum";

/** The scene itself lives in visualizerScene.ts and normally draws in a worker (see VisualizerHost). */
export function VisualizerCanvas({
  sourceKey, stopped, studio,
  gpuStars = false,
  starDepth,
  onStarsReady, onFirstFrame,
  onBackendFailure,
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
  onFallback,
  audioSource
}: VisualizerCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const host = useRef<VisualizerHost>();
  const fpsListener = useRef(onFps);
  fpsListener.current = onFps;
  /** The latest pointer state, handed to every new scene so it starts where the pointer is. */
  const pointerState = useRef<VisualizerPointer>({ x: .5, y: .5, inside: false, pressed: false });
  // Bumped when a canvas element cannot be used, so React mounts a new one.
  const [attempt, setAttempt] = useState(0);
  const enhanced = Boolean(studio || gpuStars);
  const canvasGeneration = `${enhanced ? "enhanced" : "default"}-${attempt}`;
  const previousStars = useRef<number>();
  const readyListener = useRef(onStarsReady);
  readyListener.current = onStarsReady;
  const backendFailure = useRef(onBackendFailure);
  backendFailure.current = onBackendFailure;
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
    const current = acquireVisualizerHost(canvas, audioSource);
    if (!current) {
      if (enhanced) { backendFailure.current?.("Canvas transfer failed"); return; }
      if (liquid) { fallbackListener.current?.("mirror", "Canvas transfer failed"); return; }
      if (attempt < 3) setAttempt(attempt + 1);
      return;
    }
    current.onReady = () => { if (gpuStars) readyListener.current?.(); };
    current.onFps = fps => fpsListener.current?.(fps);
    current.onFailed = reason => {
      const failed = modeRef.current;
      if (enhanced) { backendFailure.current?.(reason); return; }
      if (attempt >= 2) return;
      if (failed === "mirror" && liquid) { fallbackListener.current?.(failed, reason); return; }
      if (GL_VISUALIZER_MODES.includes(failed) || physicalModes.includes(failed)) {
        setFailedMode(failed);
        fallbackListener.current?.(failed, reason);
      }
      // The failed canvas may hold a webgl2 context: the spectrum needs a fresh element.
      setAttempt(generation => generation + 1);
    };
    host.current = current;
    return () => {
      previousStars.current = current.surfaceId;
      current.onReady = undefined;
      current.onFailed = undefined;
      host.current = undefined;
      releaseVisualizerHost(canvas);
    };
  }, [canvasGeneration, enhanced, liquid, gpuStars, attempt, audioSource]);

  // Let the compositor receive the worker bitmap before starting the fade.
  useEffect(() => {
    const current = host.current;
    if (!current || !onFirstFrame || !visible) return;
    let frame = 0;
    const show = () => { frame = requestAnimationFrame(() => { frame = requestAnimationFrame(onFirstFrame); }); };
    current.onFirstFrame = show;
    if (current.hasFrame) show();
    return () => {
      current.onFirstFrame = undefined;
      cancelAnimationFrame(frame);
    };
  }, [canvasGeneration, onFirstFrame, visible]);

  // Only the fields the scene reads are sent. A change reaches the running
  // scene in place (VisualizerScene.update); only a new particle population
  // builds a new one, so pausing, sliders and colour changes never restart it.
  const { smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
    historySeconds, ridgeHeight, petalOpening, pollenGain, tunnelSpeed, tunnelTwist,
    cloudMotion, cloudDust, spinRate, beamGain, reedSeconds, reedGain,
    mechanicalDecaySpeed, mechanicalDamping, mechanicalStroke, sandGather, sandScatter, fluidViscosity, fluidSharpness, floatViscosity, floatStretch,
    auroraCurl, auroraSpeed, auroraSpan, flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference } = settings;
  const { maxBackingRatio, maxBackingPixels, particleScale, glintScale } = budget;
  useEffect(() => {
    const current = host.current;
    if (!current || !visible) return;
    current.configure({
      sourceKey, stopped, studio, gpuStars, starDepth, aurora: shownMode === mode ? aurora : undefined, mode: shownMode, accent, glowStrength, playbackActive, backgroundBrightness, backgroundOpacity, interactive, ink,
      settings: { smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
        historySeconds, ridgeHeight, petalOpening, pollenGain, tunnelSpeed, tunnelTwist,
        cloudMotion, cloudDust, spinRate, beamGain, reedSeconds, reedGain,
        mechanicalDecaySpeed, mechanicalDamping, mechanicalStroke, sandGather, sandScatter, fluidViscosity, fluidSharpness, floatViscosity, floatStretch,
        auroraCurl, auroraSpeed, auroraSpan, flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference },
      calm, playing,
      budget: { maxBackingRatio, maxBackingPixels, particleScale, glintScale }
    }, mode === "particles" ? previousStars.current : undefined);
    previousStars.current = undefined;
    if (interactive && shownMode !== "waveform") current.pointer({ ...pointerState.current, pressed: false });
    return () => current.stop();
  }, [
    sourceKey, stopped, mode, studio, gpuStars, starDepth, aurora, shownMode, accent, glowStrength, backgroundBrightness, backgroundOpacity, playbackActive, visible, interactive, ink,
    smoothing, sensitivity, barCount, barOpacity, lineWidth, animationSpeed, decaySpeed, peakHoldMs, lowPerformance,
    historySeconds, ridgeHeight, petalOpening, pollenGain, tunnelSpeed, tunnelTwist,
    cloudMotion, cloudDust, spinRate, beamGain, reedSeconds, reedGain,
    mechanicalDecaySpeed, mechanicalDamping, mechanicalStroke, sandGather, sandScatter, fluidViscosity, fluidSharpness, floatViscosity, floatStretch,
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
    if (shownMode === "waveform") return bindGalaxyClick(canvas, click => current.pointer(click));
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
  }, [shownMode, interactive, visible, canvasGeneration]);

  return <canvas ref={ref} key={canvasGeneration} className="visualizer-canvas"
    style={{ "--visual-accent": accent } as React.CSSProperties}
    data-aurora={physicalModes.includes(shownMode) || FIELD_MODES.includes(shownMode) || LIT_GL_MODES.includes(shownMode) || studio || (shownMode === mode && aurora && (aurora.liquid || aurora.preset !== "theme")) ? "true" : undefined} />;
}
