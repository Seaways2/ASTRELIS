import type { VisualizerMode, VisualizerRenderSettings, VisualizerSettings } from "../types/audio";

// Keep resource limits out of the saved visual parameters so leaving ECO mode
// restores the user's full-quality tuning without another settings migration.
export function resolveVisualizerSettings(
  settings: VisualizerSettings,
  lowPerformanceMode: boolean
): VisualizerRenderSettings {
  return lowPerformanceMode ? {
    ...settings,
    barCount: Math.min(48, settings.barCount),
    animationSpeed: Math.min(.65, settings.animationSpeed),
    torusParticleCount: Math.min(20000, settings.torusParticleCount),
    torusTrailStrength: 0,
    lowPerformance: true
  } : { ...settings, lowPerformance: false };
}

const stars = ["barCount", "lineWidth", "animationSpeed", "barOpacity", "decaySpeed",
  "flashStrength", "glintAmount", "pointerInteraction", "pointerStrength"] as const;
const bars = ["barCount", "barOpacity", "decaySpeed", "peakHoldMs", "linearSpectrum"] as const;

// All scenes consume the analyser. Keep the first five controls in the compact view.
const modeControls = {
  auroraMountains: ["historySeconds", "ridgeHeight"],
  luminousBloom: ["petalOpening", "pollenGain"],
  particleTunnel: ["tunnelSpeed", "tunnelTwist"],
  nebulaStorm: ["cloudMotion", "cloudDust"],
  pulsar: ["spinRate", "beamGain"],
  musicBox: ["reedSeconds", "reedGain"],
  waveform: stars,
  particles: [...stars, "accentShare"],
  pulse: stars,
  spectrum: bars,
  mirror: bars,
  radial: ["lineWidth", ...bars],
  studioVu: ["vuReference", "decaySpeed", "peakHoldMs"],
  particleBloom: ["lineWidth", "animationSpeed", "decaySpeed", "flashStrength", "glintAmount"],
  mechanicalSpectrum: ["animationSpeed", "mechanicalDecaySpeed", "mechanicalDamping", "mechanicalStroke"],
  cymatics: ["animationSpeed", "sandGather", "sandScatter"],
  ferrofluid: ["animationSpeed", "fluidViscosity", "fluidSharpness"],
  floatingFerrofluid: ["animationSpeed", "floatViscosity", "floatStretch"],
  liquidAurora: ["auroraSpeed", "auroraCurl", "auroraSpan"]
} as const satisfies Record<VisualizerMode, readonly (keyof VisualizerSettings)[]>;

export function visualControlsFor(mode: VisualizerMode) {
  return ["smoothing", "sensitivity", ...modeControls[mode]] as const;
}
