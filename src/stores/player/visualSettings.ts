import type { VisualizerSettings } from "../../types/audio";
import { DEFAULT_VU_REFERENCE_DBFS, vuReferenceOf } from "../../visualizers/vuBallistics";

export const defaultVisualizerSettings: VisualizerSettings = {
  smoothing: .76,
  sensitivity: 1,
  barCount: 90,
  barOpacity: 1,
  lineWidth: 1.5,
  animationSpeed: 1,
  decaySpeed: 1,
  peakHoldMs: 650,
  torusParticleCount: 80000,
  torusRadius: .61,
  torusThickness: .205,
  torusFlowSpeed: 1,
  torusNoiseStrength: 1,
  torusLowResponse: 1,
  torusMidResponse: 1,
  torusHighResponse: 1,
  torusShockSpeed: 1,
  torusTrailStrength: .35,
  torusColorScheme: "ice",
  ringTilt: .82,
  holeSize: .48,
  ringThicknessVariation: .55,
  tangentialFlowSpeed: 1,
  curlNoiseStrength: 1,
  particleStretch: .72,
  densityFalloff: 1.7,
  asymmetry: .55,
  impulsePropagationSpeed: 1,
  bloomThreshold: .68,
  pointerInteraction: true,
  flashStrength: 1,
  glintAmount: 1,
  accentShare: .65,
  pointerStrength: 1,
  linearSpectrum: false,
  mechanicalDecaySpeed: 2.5, mechanicalDamping: .82, mechanicalStroke: 1, sandGather: 1, sandScatter: 1, fluidViscosity: 1, fluidSharpness: 1.6,
  historySeconds: 10,
  ridgeHeight: 1,
  petalOpening: 1,
  pollenGain: 1,
  tunnelSpeed: 1,
  tunnelTwist: 1,
  cloudMotion: 1,
  cloudDust: 1,
  spinRate: 1,
  beamGain: 1,
  reedSeconds: 0.7,
  reedGain: 1,
  floatViscosity: 1, floatStretch: 1,
  auroraCurl: 1, auroraSpeed: 1, auroraSpan: 1,
  vuReference: DEFAULT_VU_REFERENCE_DBFS
};

/** Ranges of the tuning sliders; a stored value outside them falls back to the default. */
export const VISUAL_TUNING_RANGES = {
  mechanicalDecaySpeed: [.05, 5], mechanicalDamping: [0.55, 1.2], mechanicalStroke: [0.4, 1.6], sandGather: [0.5, 2], sandScatter: [0, 1.5], fluidViscosity: [0.5, 1.8], fluidSharpness: [0.8, 2.5],
  historySeconds: [3, 10],
  ridgeHeight: [0.4, 1.6],
  petalOpening: [0.25, 1.6],
  pollenGain: [0, 2],
  tunnelSpeed: [0.25, 2],
  tunnelTwist: [0, 2],
  cloudMotion: [0.25, 2],
  cloudDust: [0, 2],
  spinRate: [0.4, 2],
  beamGain: [0.2, 1.6],
  reedSeconds: [0.15, 1.5],
  reedGain: [0.4, 2],
  floatViscosity: [.55, 1.8], floatStretch: [.35, 1.6],
  auroraCurl: [0, 1.6], auroraSpeed: [.25, 3], auroraSpan: [0, 1.4],
  flashStrength: [0, 2], glintAmount: [0, 2], accentShare: [.3, .95], pointerStrength: [.25, 2]
} as const;

export const storedVisualizerSettings = (() => {
  try {
    const raw = localStorage.getItem("auralis.visual.settings");
    const parsed: unknown = JSON.parse(raw || "{}");
    const stored = { ...defaultVisualizerSettings };
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      // Only supported parameters survive upgrades. Removed controls must not
      // come back through a stale profile or be persisted again by a later edit.
      for (const key of Object.keys(defaultVisualizerSettings) as Array<keyof VisualizerSettings>) {
        if (Object.prototype.hasOwnProperty.call(parsed, key)) {
          Object.assign(stored, { [key]: (parsed as Record<string, unknown>)[key] });
        }
      }
    }
    // Undo the short-lived compact decay-range migration if it reached this
    // profile before the feature was rolled back.
    const compactDecay = localStorage.getItem("auralis.visual.decay-range-v2") === "1";
    if (compactDecay && parsed && typeof parsed === "object" && "decaySpeed" in parsed) {
      const compactDecaySpeed = Number(parsed.decaySpeed);
      if (Number.isFinite(compactDecaySpeed)) {
        stored.decaySpeed = .2 + (Math.min(2, Math.max(.05, compactDecaySpeed)) - .05) / 1.95 * 4.8;
      }
    }
    if (typeof stored.pointerInteraction !== "boolean") stored.pointerInteraction = defaultVisualizerSettings.pointerInteraction;
    if (typeof stored.linearSpectrum !== "boolean") stored.linearSpectrum = defaultVisualizerSettings.linearSpectrum;
    stored.vuReference = vuReferenceOf(stored.vuReference);
    // 2.20.1 moved Studio VU's default from -18 to -12 dBFS (-18 pinned the
    // needles on mastered music); a saved -18 is the old default, moved once.
    if (localStorage.getItem("auralis.visual.vuReference-v2") !== "1") {
      if (stored.vuReference === -18) stored.vuReference = DEFAULT_VU_REFERENCE_DBFS;
      localStorage.setItem("auralis.visual.vuReference-v2", "1");
    }
    for (const [key, [minimum, maximum]] of Object.entries(VISUAL_TUNING_RANGES) as Array<[keyof typeof VISUAL_TUNING_RANGES, readonly [number, number]]>) {
      const value = Number(stored[key]);
      stored[key] = Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : defaultVisualizerSettings[key];
    }
    const storedDecaySpeed = Number(stored.decaySpeed);
    stored.decaySpeed = Number.isFinite(storedDecaySpeed)
      ? Math.min(1, Math.max(.05, storedDecaySpeed))
      : defaultVisualizerSettings.decaySpeed;
    const sanitized = JSON.stringify(stored);
    try {
      if (raw !== null && raw !== sanitized) localStorage.setItem("auralis.visual.settings", sanitized);
      if (compactDecay) localStorage.removeItem("auralis.visual.decay-range-v2");
    } catch { /* Read-only storage must not discard the loaded user parameters. */ }
    return stored;
  } catch {
    return defaultVisualizerSettings;
  }
})();
