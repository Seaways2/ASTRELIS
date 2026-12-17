import type { VisualizerMode } from "../types/audio";

/** Shown on first launch and in place of retired modes (overview, waterfall, levels). */
export const DEFAULT_VISUALIZER_MODE: VisualizerMode = "waveform";
export const physicalModes: readonly VisualizerMode[] = ["floatingFerrofluid", "cymatics", "mechanicalSpectrum", "studioVu", "musicBox"];
export const visualizerGroups = [
  { id: "space", modes: ["waveform", "particles", "pulse", "nebulaStorm", "pulsar"] },
  { id: "analysis", modes: ["spectrum", "mirror", "radial"] },
  { id: "light", modes: ["particleBloom", "liquidAurora", "auroraMountains", "luminousBloom", "particleTunnel"] },
  { id: "physical", modes: physicalModes }
] as const satisfies readonly { id: string; modes: readonly VisualizerMode[] }[];

export const VISUALIZER_MODES: readonly VisualizerMode[] = visualizerGroups.flatMap(group => group.modes);
export function normalizeVisualizerMode(value: unknown): VisualizerMode {
  if (value === "ferrofluid") return "floatingFerrofluid";
  return VISUALIZER_MODES.includes(value as VisualizerMode) ? value as VisualizerMode : DEFAULT_VISUALIZER_MODE;
}
