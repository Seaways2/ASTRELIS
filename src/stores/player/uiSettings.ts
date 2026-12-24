import type { GpuVisualQuality } from "../../visualizers/gpuVisualRuntime";
import { DEFAULT_BACKGROUND_OPACITY, storedBackgroundSettings, type BackgroundFraming, type BackgroundOrder } from "../../utils/backgroundDisplay";

export type StartupPage = "nowPlaying" | "playlist" | "library" | "online";
export const normalizeStartupPage = (value: unknown): StartupPage =>
  value === "playlist" || value === "library" || value === "online" ? value : "nowPlaying";

export type AccentSource = "manual" | "cover" | "system";

export interface UiSettings {
  startupPage: StartupPage;
  colorMode: "dark" | "light" | "system";
  /** Where the accent comes from; the chosen accent (state.accent) stays the fallback and is never overwritten. */
  accentSource: AccentSource;
  windowOpacity: number;
  blurStrength: number;
  glassMaterial: "mica" | "acrylic" | "aero" | "none";
  glowStrength: number;
  animations: boolean;
  visualTransition: "dissolve" | "fade" | "zoom" | "slide" | "scan";
  lowPerformanceMode: boolean;
  gpuAccelerationEnabled: boolean;
  gpuQuality: GpuVisualQuality;
  gpuAutoQuality: boolean;
  nativeOutputEnabled: boolean;
  hdmiDirectEnabled: boolean;
  hdmiEndpointId: string;
  hdmiDeviceName: string;
  /** ONLINE-RACK-DEMO: online entries are decoded to a WAV and played by the native rack. */
  onlineRackDemo: boolean;
  customBackgroundPath: string;
  customBackgroundUrl: string;
  backgroundImages: {path:string;url:string}[];
  backgroundFolder: string;
  backgroundInterval: number;
  /** How much of the custom background shows (0-1), apart from the window opacity. */
  backgroundOpacity: number;
  backgroundFraming: BackgroundFraming;
  backgroundOrder: BackgroundOrder;
}

export const defaultUiSettings: UiSettings = {
  startupPage: "nowPlaying",
  colorMode: "dark",
  accentSource: "manual",
  windowOpacity: .94,
  // The custom background's blur in CSS pixels (2.18.40; before, an unused 18).
  blurStrength: 0,
  glassMaterial: "mica",
  glowStrength: 1,
  animations: true,
  visualTransition: "dissolve",
  lowPerformanceMode: false,
  gpuAccelerationEnabled: true,
  gpuQuality: "standard",
  gpuAutoQuality: true,
  nativeOutputEnabled: false,
  hdmiDirectEnabled: false,
  hdmiEndpointId: "",
  hdmiDeviceName: "",
  onlineRackDemo: false, // ONLINE-RACK-DEMO
  customBackgroundPath: "",
  customBackgroundUrl: "",
  backgroundImages: [],
  backgroundFolder: "",
  backgroundInterval: 0,
  backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
  backgroundFraming: "center",
  backgroundOrder: "sequential"
};

export const storedUiSettings = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem("auralis.ui.settings") || "{}");
    // The YouTube VST lab and its process loopback backend were removed (2.18.57):
    // drop what older builds saved instead of carrying it along.
    delete stored.youtubeVstLabEnabled;
    delete stored.youtubeProcessLoopbackEnabled;
    const glassMaterial = stored.glassMaterial === "none" || stored.glassMaterial === "acrylic" || stored.glassMaterial === "aero"
      ? stored.glassMaterial
      : "mica";
    const colorMode = stored.colorMode === "light" || stored.colorMode === "system" ? stored.colorMode : "dark";
    const visualTransition = stored.visualTransition === "fade" || stored.visualTransition === "zoom"
      || stored.visualTransition === "slide" || stored.visualTransition === "scan"
      ? stored.visualTransition : "dissolve";
    const gpuQuality: GpuVisualQuality = stored.gpuQuality === "eco" || stored.gpuQuality === "cosmic"
      ? stored.gpuQuality : "standard";
    return {
      ...defaultUiSettings,
      ...stored,
      startupPage: normalizeStartupPage(stored.startupPage),
      colorMode,
      accentSource: stored.accentSource === "cover" || stored.accentSource === "system" ? stored.accentSource : "manual",
      glassMaterial,
      visualTransition,
      lowPerformanceMode: stored.lowPerformanceMode === true,
      gpuAccelerationEnabled: stored.gpuAccelerationEnabled !== false,
      gpuQuality,
      gpuAutoQuality: stored.gpuAutoQuality !== false,
      hdmiDirectEnabled: stored.hdmiDirectEnabled === true && typeof stored.hdmiEndpointId === "string" && !!stored.hdmiEndpointId,
      hdmiEndpointId: typeof stored.hdmiEndpointId === "string" ? stored.hdmiEndpointId : "",
      hdmiDeviceName: typeof stored.hdmiDeviceName === "string" ? stored.hdmiDeviceName : "",
      nativeOutputEnabled: stored.nativeOutputEnabled === true
        || (stored.nativeOutputEnabled === undefined && localStorage.getItem("auralis.vst.enabled") === "true"),
      onlineRackDemo: stored.onlineRackDemo === true, // ONLINE-RACK-DEMO
      customBackgroundPath: typeof stored.customBackgroundPath === "string" ? stored.customBackgroundPath : "",
      backgroundImages: Array.isArray(stored.backgroundImages) ? stored.backgroundImages.filter((item: {path?:unknown;url?:unknown}) => typeof item?.path === "string" && typeof item?.url === "string" && item.url.startsWith("auralis-media://local/")) : [],
      backgroundFolder: typeof stored.backgroundFolder === "string" ? stored.backgroundFolder : "",
      backgroundInterval: [0,15,30,60,300,600,1800].includes(stored.backgroundInterval) ? stored.backgroundInterval : 0,
      customBackgroundUrl: typeof stored.customBackgroundUrl === "string" && stored.customBackgroundUrl.startsWith("auralis-media://local/")
        ? stored.customBackgroundUrl : "",
      windowOpacity: Number(stored.windowOpacity ?? stored.panelOpacity ?? defaultUiSettings.windowOpacity),
      ...storedBackgroundSettings(stored)
    };
  } catch {
    return defaultUiSettings;
  }
})();
