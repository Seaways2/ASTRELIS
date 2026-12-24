import type { StoreApi } from "zustand";
import type { OnlineRackDemoPreparing } from "../../features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import type { LibraryDerivedIndexSnapshot } from "../../library/LibraryQueryService";
import type { PageId, RepeatMode, Track, VisualizerMode, VisualizerSettings } from "../../types/audio";
import type { UiSettings } from "./uiSettings";

export interface PlayerState {
  tracks: Track[];
  inactiveTracks: Track[];
  queueKind: "music" | "video";
  viewedQueueKind: "music" | "video";
  viewQueue(kind: "music" | "video"): void;
  playQueuedTrack(id: string): Promise<void>;
  queueSelection: Partial<Record<"music" | "video", string>>;
  queueBookmarks: Record<string, number>;
  switchQueue(kind: "music" | "video"): void;
  addQueueTracks(tracks: Track[]): void;
  /** Resolves false when the saved queue could not be loaded (it is then kept on disk). */
  restoreQueues(): Promise<boolean>;
  libraryTracks: Track[];
  libraryDerivedIndexCache: LibraryDerivedIndexSnapshot | null;
  favoriteTrackKeys: string[];
  currentIndex: number;
  localPlayRequest: number;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  visualizer: VisualizerMode;
  visualSettings: VisualizerSettings;
  activePage: PageId;
  nativeOutputGuideRequest: number;
  accent: string;
  uiSettings: UiSettings;
  obsMode: boolean;
  onlineMedia: OnlineMediaState | null;
  /** The YouTube Music tab shows the embedded web player (else the stream source). Remembered. */
  youtubeWebMode: boolean;
  fadeMs: number;
  libraryFolders: string[];
  libraryRevision: number;
  libraryScanning: boolean;
  libraryScanRequestId: string;
  libraryScanCancelling: boolean;
  cancelLibraryScan: () => Promise<void>;
  libraryError: string;
  /** ONLINE-RACK-DEMO: the online entry being downloaded and decoded for the rack (progress toast). */
  onlineRackDemoPreparing: OnlineRackDemoPreparing | null;
  libraryScanProgress: LibraryScanProgress | null;
  /** False until the first hydrateLibrary finished (loaded, failed or no desktop bridge): the media centre shows skeleton cards, not "no library yet". */
  libraryHydrated: boolean;
  hydrateLibrary: () => Promise<void>;
  addTracks: (files: File[]) => Promise<void>;
  openExternalFiles: (paths: string[]) => Promise<void>;
  importLibraryFolder: () => Promise<void>;
  removeLibraryFolder: (folder: string) => Promise<void>;
  rescanLibrary: () => Promise<void>;
  /**
   * Plays a queue entry. `skipMissing` lets automatic advancement move past
   * that many entries whose files are gone instead of stopping on the first.
   * `keepPosition` prepares the entry that is already current in place: it
   * keeps its play request and position (see awaitsDecodedSource).
   */
  playTrack: (index: number, options?: { navigateToNowPlaying?: boolean; skipMissing?: number; keepPosition?: boolean }) => Promise<void>;
  cancelPendingPlay: () => void;
  hasPendingPlay: () => boolean;
  /**
   * The current entry cannot be decoded. Moves on when its play request was
   * allowed to skip entries (automatic advancement, Next) and it is playing;
   * a playing entry that may not skip stops. A paused entry stays where it is
   * and keeps its budget. Returns whether another entry is being started.
   */
  skipUnplayableTrack: () => boolean;
  /**
   * Loads the current entry again as a new play request, from the position it
   * has now (its backend was lost, e.g. the native host exited).
   */
  reloadCurrentTrack: () => void;
  enqueueLibraryTrack: (id: string, playNow?: boolean) => Promise<void>;
  enqueueLibraryTracks: (ids: string[]) => void;
  enqueueStreamTrack: (track: Track, playNow?: boolean) => Promise<void>;
  enqueueStreamTracks: (tracks: Track[]) => void;
  toggleFavoriteTrack: (track: Track) => void;
  removeTrack: (id: string) => void;
  clearTracks: () => void;
  setCurrentIndex: (index: number) => void;
  setPlaying: (playing: boolean) => void;
  setPlaybackObserved: (playing: boolean) => void;
  setTiming: (currentTime: number, duration: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setShuffle: (shuffle: boolean) => void;
  cycleRepeat: () => void;
  setVisualizer: (mode: VisualizerMode) => void;
  setVisualSetting: <K extends keyof VisualizerSettings>(key: K, value: VisualizerSettings[K]) => void;
  resetVisualSettings: (keys?: readonly (keyof VisualizerSettings)[]) => void;
  setActivePage: (page: PageId) => void;
  requestNativeOutputForVst: () => boolean;
  setAccent: (accent: string) => void;
  setUiSetting: <K extends keyof UiSettings>(key: K, value: UiSettings[K]) => void;
  setObsMode: (enabled: boolean) => void;
  setOnlineMedia: (media: OnlineMediaState | null) => void;
  setYoutubeWebMode: (webMode: boolean) => void;
  setFadeMs: (fadeMs: number) => void;
}

/** What the store hands each slice creator. */
export type SetPlayerState = StoreApi<PlayerState>["setState"];
export type GetPlayerState = StoreApi<PlayerState>["getState"];
