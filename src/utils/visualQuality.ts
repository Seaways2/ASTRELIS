import type { AtmosphereSettings } from "./atmosphere";
import type { GpuVisualQuality } from "../visualizers/gpuVisualRuntime";

/**
 * One choice for the glow and particle settings ("画面质量"). A level is not
 * stored: it is read back from the settings it writes, so changing any of them
 * by hand shows "custom", and the global low-performance mode shows "eco".
 */
export type VisualQualityLevel = "high" | "medium" | "low" | "eco" | "custom";
export type VisualQualityPreset = Exclude<VisualQualityLevel, "eco" | "custom">;

export interface VisualQualityValues {
  gpuAccelerationEnabled: boolean;
  gpuQuality: GpuVisualQuality;
  glowStrength: number;
  glassEdges: boolean;
  orbitParticles: boolean;
  intensity: number;
}

export const VISUAL_QUALITY_LEVELS: VisualQualityLevel[] = ["high", "medium", "low", "eco", "custom"];

/** Medium is the shipped default, so an untouched profile reads as medium. */
export const VISUAL_QUALITY_PRESETS: Record<VisualQualityPreset, VisualQualityValues> = {
  // Dedicated GPU: cosmic bloom, stronger glow and decoration, orbit particles.
  high: { gpuAccelerationEnabled: true, gpuQuality: "cosmic", glowStrength: 1.4, glassEdges: true, orbitParticles: true, intensity: .5 },
  medium: { gpuAccelerationEnabled: true, gpuQuality: "standard", glowStrength: 1, glassEdges: true, orbitParticles: false, intensity: .3 },
  // Integrated GPU or battery: ECO bloom, half glow, no pointer reflection or particles.
  low: { gpuAccelerationEnabled: true, gpuQuality: "eco", glowStrength: .5, glassEdges: false, orbitParticles: false, intensity: .15 }
};

interface QualityInput {
  lowPerformanceMode: boolean;
  gpuAccelerationEnabled: boolean;
  gpuQuality: GpuVisualQuality;
  glowStrength: number;
}

const near = (a: number, b: number) => Math.abs(a - b) < .001;

export function visualQualityOf(ui: QualityInput, atmosphere: Pick<AtmosphereSettings, "glassEdges" | "orbitParticles" | "intensity">): VisualQualityLevel {
  if (ui.lowPerformanceMode) return "eco";
  for (const level of ["high", "medium", "low"] as const) {
    const preset = VISUAL_QUALITY_PRESETS[level];
    if (ui.gpuAccelerationEnabled === preset.gpuAccelerationEnabled
      && ui.gpuQuality === preset.gpuQuality
      && near(ui.glowStrength, preset.glowStrength)
      && atmosphere.glassEdges === preset.glassEdges
      && atmosphere.orbitParticles === preset.orbitParticles
      && near(atmosphere.intensity, preset.intensity)) return level;
  }
  return "custom";
}

/** A preset's fields, read generically so fields added to the presets show up in the summary. */
export const visualQualityFields = (preset: VisualQualityPreset = "medium") =>
  Object.keys(VISUAL_QUALITY_PRESETS[preset]) as Array<keyof VisualQualityValues>;

const sameValue = (a: unknown, b: unknown) => typeof a === "number" && typeof b === "number" ? near(a, b) : a === b;

/** The fields of `values` that differ from `preset` (fields missing from `values` are skipped). */
export function visualQualityDifferences(values: Partial<Record<string, unknown>>, preset: VisualQualityPreset) {
  const target = VISUAL_QUALITY_PRESETS[preset] as unknown as Record<string, unknown>;
  return Object.keys(target).filter(key => key in values && values[key] !== undefined && !sameValue(values[key], target[key]));
}

/** The level with the fewest differing fields; a tie goes to medium (the default), then high, then low. */
export function nearestVisualQualityPreset(values: Partial<Record<string, unknown>>): VisualQualityPreset {
  let best: VisualQualityPreset = "medium";
  let fewest = Infinity;
  for (const level of ["medium", "high", "low"] as const) {
    const count = visualQualityDifferences(values, level).length;
    if (count < fewest) { best = level; fewest = count; }
  }
  return best;
}
