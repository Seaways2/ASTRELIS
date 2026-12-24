import type { VisualizerMode, VisualizerRenderSettings } from "../types/audio";
import type { AuroraOptions } from "../visualizers/auroraPalette";
import type { StarDepth } from "../visualizers/scenes/starfieldGL";
import type { StudioLook } from "../visualizers/scenes/studioGL";
import type { VisualizerBudget } from "../visualizers/visualizerScene";
import { VISUALIZER_MODES } from "../utils/visualizerMode";

// The OBS output page (docs/notes/LIVE-OUTPUT-PLAN.md) draws what the player shows: the
// player sends the props of its own VisualizerCanvas as this scene, through
// main, and the page renders the same component with them. Settings live in
// the player's storage, which the page (another origin) cannot read.

export interface LiveScene {
  mode: VisualizerMode;
  accent: string;
  /** Track, backend and seek: a change resets the scene's history like in the player. */
  sourceKey: string;
  stopped: boolean;
  studio?: StudioLook;
  gpuStars: boolean;
  starDepth?: StarDepth;
  aurora?: AuroraOptions;
  settings: VisualizerRenderSettings;
  glowStrength: number;
  playbackActive: boolean;
  playing: boolean;
  calm: boolean;
  budget: VisualizerBudget;
}

/** JSON has no Infinity: the medium budget's unlimited pixel count travels as null. */
export function encodeLiveScene(scene: LiveScene): string {
  const { maxBackingPixels } = scene.budget;
  return JSON.stringify({ ...scene, budget: { ...scene.budget, maxBackingPixels: Number.isFinite(maxBackingPixels) ? maxBackingPixels : null } });
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The scene in a stream event, or undefined for anything that is not one. */
export function decodeLiveScene(text: string): LiveScene | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!record(value) || !record(value.settings) || !record(value.budget)) return undefined;
  const mode = value.mode as VisualizerMode;
  if (!VISUALIZER_MODES.includes(mode) && mode !== "ferrofluid") return undefined;
  if (typeof value.accent !== "string" || typeof value.sourceKey !== "string") return undefined;
  const pixels = value.budget.maxBackingPixels;
  return {
    ...(value as unknown as LiveScene),
    budget: { ...(value.budget as unknown as VisualizerBudget), maxBackingPixels: typeof pixels === "number" ? pixels : Number.POSITIVE_INFINITY }
  };
}
