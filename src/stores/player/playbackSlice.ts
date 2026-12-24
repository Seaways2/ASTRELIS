import { abandonOnlineRackDemo, prepareOnlineRackDemo } from "../../features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import type { RepeatMode } from "../../types/audio";
import { isOnlineStreamTrack } from "../../utils/onlineTrack";
import { SOURCE_MISSING, relocateMissingTrack } from "../../utils/relocateTrack";
import { isVideoTrack } from "../../utils/videoTrack";
import { isFolderLocked } from "../folderVisibilityStore";
import type { GetPlayerState, PlayerState, SetPlayerState } from "./playerState";
import { entryPosition, leavePosition, withoutBookmarks } from "./queuePositions";
import { WEB_DECODED_AUDIO_PATTERN } from "./trackSources";
import { persistVolume } from "./volumePersistence";

let playTrackRequestGeneration = 0;
let pendingPlayTrackId = "";
/** The entry being prepared for playback, or "". */
export const pendingPlayTrack = () => pendingPlayTrackId;
export const cancelPendingPlay = () => {
  playTrackRequestGeneration++;
  pendingPlayTrackId = "";
  abandonOnlineRackDemo(typeof window === "undefined" ? undefined : window.desktop?.onlineRackDemo); // ONLINE-RACK-DEMO: main stops that download/decode
};

// How many unplayable entries the current play request may still skip, and
// which play request (localPlayRequest) that budget belongs to.
let playbackSkip = { request: -1, remaining: 0 };
// Past the end only with repeat-all, as when a song ends normally.
const skipTargetIndex = (index: number, count: number, repeat: RepeatMode) =>
  index + 1 < count ? index + 1 : repeat === "all" ? 0 : -1;

/** Starting, skipping and controlling playback of the current queue. */
export const createPlaybackSlice = (set: SetPlayerState, get: GetPlayerState,
  { resumeTrack, setResumeTrack }: { resumeTrack: () => string; setResumeTrack: (id: string) => void }) => ({
  currentIndex: -1,
  localPlayRequest: 0,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: Number(localStorage.getItem("auralis.volume") ?? 0.72),
  muted: false,
  shuffle: false,
  repeat: "all",
  onlineMedia: null,
  fadeMs: Number(localStorage.getItem("auralis.fx.fadeMs") || 350),
  onlineRackDemoPreparing: null, // ONLINE-RACK-DEMO
  playTrack: async (index, options) => {
    const requestGeneration = ++playTrackRequestGeneration;
    const track = get().tracks[index];
    abandonOnlineRackDemo(window.desktop?.onlineRackDemo, track?.onlineSource); // ONLINE-RACK-DEMO: a superseded prepare stops in main
    pendingPlayTrackId = "";
    if (!track || isFolderLocked(track.sourcePath)) return;
    pendingPlayTrackId = track.id;
    set({ viewedQueueKind: get().queueKind });
    const requestIsCurrent = () => requestGeneration === playTrackRequestGeneration
      && get().tracks.some(item => item.id === track.id);
    // An automatic or Next request (it carries a skip budget) moves past an
    // entry that cannot be prepared, and stops when it cannot: the previous
    // track has ended, so "playing" would stay on without sound. A track the
    // user chose only reports the failure.
    const skipPastFailure = () => {
      const remaining = options?.skipMissing;
      // A chosen entry only reports: what was playing is still audible (the
      // current entry changes only once the new one is ready).
      if (remaining === undefined) return;
      const count = get().tracks.length;
      const next = remaining > 0 && count > 1 ? skipTargetIndex(index, count, get().repeat) : -1;
      pendingPlayTrackId = "";
      if (next >= 0) void get().playTrack(next, { ...options, skipMissing: Math.min(remaining, count) - 1 });
      else get().setPlaying(false);
    };
    try {
      if (get().onlineMedia?.playing) {
        // Direct playback has no native PCM source to release. Pause the page
        // before preparing local audio, preserving its position for later.
        const stopped = await window.desktop?.browser.mediaAction("pause");
        if (!requestIsCurrent()) return;
        if (!stopped?.ok) {
          set({ libraryError: stopped?.error || "无法暂停 YouTube，已取消本地播放" });
          return;
        }
        set(state => ({
          onlineMedia: state.onlineMedia ? { ...state.onlineMedia, playing: false } : null
        }));
      }
      // ONLINE-RACK-DEMO: with the demo on (and native output), an online entry is downloaded
      // and decoded to a local WAV before it becomes current, like a local file needing
      // preparation; otherwise (or when that fails) a WAV left from earlier is dropped and
      // the entry plays through web direct.
      if (isOnlineStreamTrack(track)) {
        let preparing = 0;
        const demo = await prepareOnlineRackDemo(track, get().uiSettings, window.desktop?.onlineRackDemo,
          request => { preparing = request; set({ onlineRackDemoPreparing: { trackId: track.id, name: track.name, request } }); });
        if (preparing && get().onlineRackDemoPreparing?.request === preparing) set({ onlineRackDemoPreparing: null });
        if (demo.cancelled || !requestIsCurrent()) return;
        set(state => {
          const tracks = state.tracks.map(item => item.id === track.id ? demo.apply(item) : item);
          const libraryError = demo.notice || state.libraryError;
          return tracks.some((item, index) => item !== state.tracks[index]) ? { tracks, libraryError } : { libraryError };
        });
        // Prepared in place (Play on a current entry): its url did not change, so
        // App loads it again for web direct from the same position.
        if (demo.fellBack && options?.keepPosition && get().tracks[get().currentIndex]?.id === track.id) get().reloadCurrentTrack();
      }
      if (track.sourcePath && !isVideoTrack(track) && !get().uiSettings.hdmiDirectEnabled) {
        if (WEB_DECODED_AUDIO_PATTERN.test(track.sourcePath)) set({ libraryError: "正在准备 HiFi 音源…" });
        let prepared = await window.desktop?.library.prepare(track.sourcePath);
        if (!requestIsCurrent()) return;
        if (prepared?.code === SOURCE_MISSING) {
          // The file moved (a tagging tool reorganised the folders, say): the
          // rescanned library knows where. The entry keeps its id, so the
          // queue position and the current index stay as they are.
          const moved = relocateMissingTrack(track, get().libraryTracks);
          if (moved?.sourcePath && !isFolderLocked(moved.sourcePath)) {
            prepared = await window.desktop?.library.prepare(moved.sourcePath);
            if (!requestIsCurrent()) return;
            if (prepared?.ok) set(state => ({ tracks: state.tracks.map(item => item.id === track.id ? { ...moved, id: track.id } : item) }));
          }
          if (!prepared?.ok) {
            set(state => ({
              tracks: state.tracks.map(item => item.id === track.id ? { ...item, missing: true } : item),
              libraryError: `${prepared?.error || "找不到音频文件。"}重新扫描所在文件夹后，可从媒体中心再次加入。`
            }));
            skipPastFailure();
            return;
          }
        }
        if (!prepared?.ok || !prepared.url) { set({ libraryError: prepared?.error || "HiFi 音源解码失败" }); skipPastFailure(); return; }
        const ready = prepared;
        set(state => {
          const tracks = state.tracks.map(item => item.id === track.id ? { ...item, url: ready.url!, nativePath: ready.path, missing: undefined } : item);
          return { tracks, libraryError: "" };
        });
      }
      if (!requestIsCurrent()) return;
      if (options?.navigateToNowPlaying !== false) get().setActivePage("nowPlaying");
      const position = get().tracks.findIndex(item => item.id === track.id);
      // An entry prepared in place keeps its request and position: its new
      // url makes App load the decoded file and seek to the position.
      if (!options?.keepPosition || position !== get().currentIndex) get().setCurrentIndex(position);
      playbackSkip = { request: get().localPlayRequest, remaining: options?.skipMissing ?? 0 };
      get().setPlaying(true);
    } catch (error) {
      if (requestIsCurrent()) { set({ libraryError: error instanceof Error ? error.message : "音频准备失败" }); skipPastFailure(); }
    } finally {
      if (requestGeneration === playTrackRequestGeneration) pendingPlayTrackId = "";
    }
  },
  cancelPendingPlay,
  hasPendingPlay: () => Boolean(pendingPlayTrackId),
  skipUnplayableTrack: () => {
    const state = get();
    // A paused entry (an automatic advance the user paused, say) reports the
    // failure only: moving on would start the next track against the pause.
    if (!state.playing) return false;
    const remaining = playbackSkip.request === state.localPlayRequest ? playbackSkip.remaining : 0;
    playbackSkip = { request: -1, remaining: 0 };
    const count = state.tracks.length;
    // The budget shrinks with every skip, so a queue of broken files stops.
    const next = remaining > 0 && count > 1 && state.currentIndex >= 0 ? skipTargetIndex(state.currentIndex, count, state.repeat) : -1;
    if (next < 0) {
      get().setPlaying(false);
      return false;
    }
    void get().playTrack(next, { navigateToNowPlaying: false, skipMissing: Math.min(remaining, count) - 1 });
    return true;
  },
  reloadCurrentTrack: () => set(state => state.tracks[state.currentIndex]
    ? { localPlayRequest: state.localPlayRequest + 1 } : state),
  setCurrentIndex: currentIndex => set(state => {
    const old = state.tracks[state.currentIndex];
    const track = state.tracks[currentIndex];
    const queueSelection = { ...state.queueSelection, ...(track ? { [state.queueKind]: track.id } : {}) };
    // The entry a queue switch or restart positioned on its bookmark resumes there.
    const resume = Boolean(track && track.id === resumeTrack());
    setResumeTrack("");
    if (resume) return { currentIndex, queueSelection, localPlayRequest: state.localPlayRequest + 1 };
    let queueBookmarks = leavePosition(state.queueBookmarks, old, state.currentTime, state.duration);
    // Choosing the entry that is already current plays it again from the top.
    if (track && track.id === old?.id) queueBookmarks = withoutBookmarks(queueBookmarks, new Set([track.id]));
    return { currentIndex, queueBookmarks, currentTime: entryPosition(track, queueBookmarks), duration: 0, queueSelection,
      localPlayRequest: state.localPlayRequest + 1 };
  }),
  setPlaying: (playing) => {
    if (!playing) cancelPendingPlay();
    // Once playback starts, the restored position is in use; a later choice
    // of the same entry starts it again.
    else setResumeTrack("");
    set({ playing });
  },
  // Media events describe the old source; they must not cancel an accepted
  // user selection that is still being decoded.
  setPlaybackObserved: (playing) => set({ playing }),
  setTiming: (currentTime, duration) => set({ currentTime, duration }),
  setVolume: (volume) => {
    persistVolume(volume);
    set({ volume });
  },
  setMuted: (muted) => set({ muted }),
  setShuffle: (shuffle) => set({ shuffle }),
  cycleRepeat: () => set((state) => ({ repeat: state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off" })),
  setOnlineMedia: (onlineMedia) => set({ onlineMedia }),
  setFadeMs: (fadeMs) => {
    localStorage.setItem("auralis.fx.fadeMs", String(fadeMs));
    set({ fadeMs });
  }
}) satisfies Partial<PlayerState>;
