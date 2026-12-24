import { create } from "zustand";
import { createLibrarySlice } from "./player/librarySlice";
import { cancelPendingPlay, createPlaybackSlice, pendingPlayTrack } from "./player/playbackSlice";
import type { PlayerState } from "./player/playerState";
import { acceptUserQueueEdit, createQueueRestoreSlice, persistQueues } from "./player/queuePersistence";
import { resumeTrack, setResumeTrack } from "./player/queuePositions";
import { createQueueSlice } from "./player/queueSlice";
import { createSettingsSlice } from "./player/settingsSlice";

// The player store is composed here from the slices in ./player; components
// import everything they need from this file.
export { favoriteTrackKey } from "./player/favorites";
export { libraryScanMessage } from "./player/libraryScan";
export { queueRefreshSettled } from "./player/queuePersistence";
export { AUDIO_FILE_PATTERN, WEB_DECODED_AUDIO_PATTERN, awaitsDecodedSource, withoutDecodedSource } from "./player/trackSources";
export { defaultUiSettings, type AccentSource, type StartupPage, type UiSettings } from "./player/uiSettings";
export { VISUAL_TUNING_RANGES, defaultVisualizerSettings } from "./player/visualSettings";

export const usePlayerStore = create<PlayerState>((set, get) => ({
  ...createQueueSlice(set, get, { resumeTrack, setResumeTrack, pendingPlayTrack, cancelPendingPlay, acceptUserQueueEdit }),
  ...createQueueRestoreSlice(set, get, { setResumeTrack }),
  ...createPlaybackSlice(set, get, { resumeTrack, setResumeTrack }),
  ...createLibrarySlice(set, get),
  ...createSettingsSlice(set, get)
}));

persistQueues(usePlayerStore);
