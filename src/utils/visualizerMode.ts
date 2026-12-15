import type { VisualizerMode } from "../types/audio";

/** Shown on first launch and in place of retired modes (overview, waterfall, levels). */
export const DEFAULT_VISUALIZER_MODE: VisualizerMode = "waveform";
export const physicalModes: readonly VisualizerMode[] = ["mechanicalSpectrum","cymatics","ferrofluid","floatingFerrofluid"];
export const visualizerGroups = [
  { id: "space", modes: ["waveform", "particles", "pulse"] },
  { id: "analysis", modes: ["spectrum", "mirror", "radial", "studioVu"] },
  { id: "light", modes: ["particleBloom", "liquidAurora"] },
  { id: "physical", modes: physicalModes }
] as const satisfies readonly { id: string; modes: readonly VisualizerMode[] }[];

export const VISUALIZER_MODES: readonly VisualizerMode[] = visualizerGroups.flatMap(group => group.modes);
export function normalizeVisualizerMode(value: unknown): VisualizerMode {
  return VISUALIZER_MODES.includes(value as VisualizerMode) ? value as VisualizerMode : DEFAULT_VISUALIZER_MODE;
}
