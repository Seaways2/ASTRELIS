import type { FilmMetadata } from "../../electron/library/media/TmdbClient";
import type { OnlineProviderId } from "../../electron/online/OnlineProvider";
export type RepeatMode = "off" | "all" | "one";
export type VisualizerMode =
  | "waveform"
  | "particles"
  | "pulse"
  | "spectrum"
  | "mirror"
  | "radial";

export type PageId = "nowPlaying" | "playlist" | "library" | "online" | "devices" | "plugins" | "appearance" | "settings";

export interface VisualizerSettings {
  fftSize: 512 | 1024 | 2048 | 4096 | 8192;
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

export interface MeterSnapshot {
  left: number;
  right: number;
  peak: number;
  rms: number;
  low: number;
  mid: number;
  high: number;
  sampleRate: number;
}

export interface OutputDevice {
  id: string;
  label: string;
}
