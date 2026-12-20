import type { FilmMetadata } from "../../electron/library/media/TmdbClient";
import type { OnlineProviderId } from "../../electron/online/OnlineProvider";
export type RepeatMode = "off" | "all" | "one";
export type VisualizerMode =
  | "waveform"
  | "particles"
  | "pulse"
  | "spectrum"
  | "mirror"
  | "radial"
  | "auroraMountains"
  | "luminousBloom"
  | "particleTunnel"
  | "nebulaStorm"
  | "pulsar"
  | "musicBox"
  | "studioVu"
  | "particleBloom"
  | "liquidAurora"
  | "mechanicalSpectrum"
  | "cymatics"
  | "ferrofluid"
  | "floatingFerrofluid";

export type PageId = "nowPlaying" | "playlist" | "library" | "online" | "devices" | "plugins" | "appearance" | "settings";

export interface VisualizerSettings {
  smoothing: number;
  sensitivity: number;
  barCount: number;
  barOpacity: number;
  lineWidth: number;
  animationSpeed: number;
  decaySpeed: number;
  peakHoldMs: number;
  torusParticleCount: number;
  torusRadius: number;
  torusThickness: number;
  torusFlowSpeed: number;
  torusNoiseStrength: number;
  torusLowResponse: number;
  torusMidResponse: number;
  torusHighResponse: number;
  torusShockSpeed: number;
  torusTrailStrength: number;
  torusColorScheme: "ice" | "cyan" | "violet";
  ringTilt: number;
  holeSize: number;
  ringThicknessVariation: number;
  tangentialFlowSpeed: number;
  curlNoiseStrength: number;
  particleStretch: number;
  densityFalloff: number;
  asymmetry: number;
  impulsePropagationSpeed: number;
  bloomThreshold: number;
  /** Hover and press effects on the galaxy, starfield and black hole. */
  pointerInteraction: boolean;
  /** Beat flash of the galaxy, starfield and black hole (×, 0–2). */
  flashStrength: number;
  /** How many four-point glints the particle scenes may show (×, 0–2). */
  glintAmount: number;
  /** Share of the starfield's stars in the theme colour (0.3–0.95). */
  accentShare: number;
  /** Strength of the pointer effects (×, 0.25–2). */
  pointerStrength: number;
  /** Spectrum, mirror and radial on the old linear frequency scale instead of the logarithmic one. */
  linearSpectrum: boolean;
  /** Studio VU: the RMS level (dBFS) that reads 0 VU; -20, -18 or -14. */
  vuReference: number;
  /** Each physical instrument owns its material controls. */
  mechanicalDecaySpeed: number;
  mechanicalDamping: number;
  mechanicalStroke: number;
  sandGather: number;
  sandScatter: number;
  fluidViscosity: number;
  fluidSharpness: number;
  floatViscosity: number;
  floatStretch: number;
  historySeconds: number;
  ridgeHeight: number;
  petalOpening: number;
  pollenGain: number;
  tunnelSpeed: number;
  tunnelTwist: number;
  cloudMotion: number;
  cloudDust: number;
  spinRate: number;
  beamGain: number;
  reedSeconds: number;
  reedGain: number;
  /** Liquid Aurora controls are independent of the spectrum and particle settings. */
  auroraCurl: number;
  auroraSpeed: number;
  auroraSpan: number;
}

// Derived for rendering only; resource policy is owned by the system settings.
export interface VisualizerRenderSettings extends VisualizerSettings {
  readonly lowPerformance: boolean;
}

export interface Track {
  mediaKind?: "audio" | "video";
  id: string;
  mediaId?: string;
  albumId?: string;
  name: string;
  artist: string;
  album: string;
  url: string;
  format: string;
  size: number;
  coverUrl?: string;
  videoInfo?: string;
  coverLocked?: boolean;
  onlineMetadata?: FilmMetadata;
  nativePath?: string;
  sourcePath?: string;
  duration?: number;
  year?: number;
  genre?: string;
  folder?: string;
  location?: { rootId: string; sourcePath: string; canonicalPath: string };
  file?: { size: number; mtimeMs: number; fingerprint?: string };
  /** The file was not found when the queue last tried to play it. */
  missing?: boolean;
  /**
   * A track streamed from an online source through auralis-online://. Not
   * `onlineMedia` (the store's YouTube page state) and not `onlineMetadata`
   * (film metadata). NetEase tracks keep id "netease-<id>" and format "NETEASE".
   */
  onlineSource?: { provider: OnlineProviderId; id: string; preview?: boolean };
  /**
   * ONLINE-RACK-DEMO: the decoded WAV the online rack demo prepared for this
   * entry (equal to nativePath while it applies). Session only: online
   * entries are never saved with the queue.
   */
  onlineRackPath?: string;
  tags?: {
    title?: string;
    artists: Array<{ artistId: string; name: string }>;
    album?: string;
    albumArtist?: string;
    genres: string[];
    year?: number;
    trackNumber?: number;
    discNumber?: number;
    compilation?: boolean;
  };
}

/** Independent L/R low (20–250), mid (250–4000), high (4000–16000 Hz). */
export interface StereoBandLevels { left: [number,number,number]; right: [number,number,number]; }
export interface MeterSnapshot {
  tubeBands?: StereoBandLevels;
  stopped?: boolean;
  left: number;
  right: number;
  peak: number;
  rms: number;
  low: number;
  mid: number;
  high: number;
  sampleRate: number;
  /**
   * Plain RMS of each channel (linear, 1 = full scale), for the Studio VU
   * needles. `left`/`right` above mix in the peaks and are not a VU reading.
   * Missing means no reliable per-channel level.
   */
  leftRms?: number;
  rightRms?: number;
}

export interface OutputDevice {
  id: string;
  label: string;
}
