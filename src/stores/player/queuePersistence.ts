import type { StoreApi } from "zustand";
import type { Track } from "../../types/audio";
import { isVideoTrack } from "../../utils/videoTrack";
import { isFolderLocked, loadFolderVisibility } from "../folderVisibilityStore";
import type { GetPlayerState, PlayerState, SetPlayerState } from "./playerState";
import { withoutDecodedSource } from "./trackSources";

const QUEUE_STORAGE_KEY = "astrelis.queues.v1";
let queuesRestored = false;
// While the saved queue is loading, a snapshot would replace it on disk with
// whatever was queued in the meantime (an external open, say).
let queueRestore: Promise<boolean> | undefined;
let queueRestoreInFlight = false;
let queueRestoreFailed = false;
let refreshAfterRestore: Track[] = [];
let queueRefresh: Promise<void> = Promise.resolve();
/** Settles when the restored entries have been refreshed from disk (tests). */
export const queueRefreshSettled = () => queueRefresh;
// The current entry is refreshed at once; the rest wait for the first screen
// and the library to load, then go in small batches. A batch that does not
// answer (a network drive gone offline) ends the refresh: the saved entries
// stay as they are, which is what restoring showed anyway.
const QUEUE_REFRESH_DELAY_MS = 1500;
const QUEUE_REFRESH_BATCH = 16;
const QUEUE_REFRESH_TIMEOUT_MS = 10_000;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
const withinTimeout = <T>(promise: Promise<T>, ms: number) => new Promise<T | null>((resolve, reject) => {
  const timer = setTimeout(() => resolve(null), ms);
  promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});
const refreshRestoredQueue = async (displayed: Track[], set: SetPlayerState, get: GetPlayerState) => {
  // What each entry was shown with. Playback that prepared an entry since
  // (a decoded APE…) replaced its url and native path, and keeps them: a new
  // url on the current entry reloads it.
  const shownUrl = new Map(displayed.map(track => [track.id, track.url]));
  const queued = () => { const state = get(); return [...state.tracks, ...state.inactiveTracks]; };
  // What each audio entry was saved with: the main process skips reading the
  // tags again when size (and modification time, once known) still match.
  const knownFile = new Map(displayed.flatMap(track => track.sourcePath && !isVideoTrack(track) && !track.missing
    && typeof track.duration === "number" && track.duration > 0 && Number.isFinite(track.size)
    ? [[track.sourcePath, { path: track.sourcePath, size: track.file?.size ?? track.size, mtimeMs: track.file?.mtimeMs }] as const] : []));
  const refresh = async (paths: string[]) => {
    const known = paths.flatMap(sourcePath => knownFile.get(sourcePath) ?? []);
    const result = await withinTimeout(window.desktop!.library.openFiles(paths, known), QUEUE_REFRESH_TIMEOUT_MS);
    if (!result) return false;
    const fresh = new Map((result.tracks as Track[]).map(item => [item.sourcePath, item]));
    // Merged by id into the queue as it is now: entries may have been moved,
    // removed or added meanwhile. Entries the main process skipped (no access
    // grant, missing file) keep their saved form, so the queue never shrinks.
    const patch = (list: Track[]) => {
      let changed = false;
      const next = list.map(track => {
        const item = shownUrl.has(track.id) && track.sourcePath ? fresh.get(track.sourcePath) : undefined;
        if (!item) return track;
        changed = true;
        return track.url === shownUrl.get(track.id) ? { ...item, id: track.id } : { ...item, id: track.id, url: track.url, nativePath: track.nativePath };
      });
      return changed ? next : list;
    };
    set(state => ({ tracks: patch(state.tracks), inactiveTracks: patch(state.inactiveTracks) }));
    return true;
  };
  try {
    const state = get(), current = state.tracks[state.currentIndex];
    const first = current?.sourcePath && shownUrl.has(current.id) ? current.sourcePath : "";
    if (first && !(await refresh([first]))) return;
    await pause(QUEUE_REFRESH_DELAY_MS);
    const pending = [...new Set(displayed.flatMap(track => track.sourcePath && track.sourcePath !== first ? [track.sourcePath] : []))];
    for (let start = 0; start < pending.length; start += QUEUE_REFRESH_BATCH) {
      const stillQueued = new Set(queued().map(track => track.sourcePath));
      const batch = pending.slice(start, start + QUEUE_REFRESH_BATCH).filter(sourcePath => stillQueued.has(sourcePath));
      if (batch.length && !(await refresh(batch))) { console.warn("[queue] refreshing restored entries timed out; they keep their saved details"); return; }
      await pause(0);
    }
  } catch (error) { console.warn("[queue] refreshing restored entries failed; they keep their saved details", error); }
};
// The saved queue could not be loaded: it stays on disk until the user changes
// the playlist on purpose (add, remove, clear). Opening a file from Explorer
// or restoring does not count, so neither replaces the queue that failed.
export const acceptUserQueueEdit = () => {
  if (!queueRestoreFailed) return;
  queueRestoreFailed = false;
  queuesRestored = true;
};

// Persist only durable local sources; never persist session blob URLs or streams.
let queueSaveTimer = 0;
const saveQueues = (get: GetPlayerState) => {
  const state = get(), current = state.tracks[state.currentIndex];
  const tracks = [...state.tracks, ...state.inactiveTracks].filter(track => track.sourcePath);
  // Until the saved queue has been restored, an empty queue is only "not
  // loaded yet"; saving it (e.g. closing during startup) would replace it.
  // While it is loading, nothing queued meanwhile may replace it either.
  if (queueRestoreInFlight || queueRestoreFailed || (!queuesRestored && !tracks.length)) return;
  const queued = new Set(tracks.map(track => track.id));
  const bookmarks = { ...state.queueBookmarks, ...(current ? { [current.id]: state.duration > 0 && state.currentTime >= state.duration - .5 ? 0 : state.currentTime } : {}) };
  const snapshot: SavedQueueSnapshot = {
    kind: state.queueKind,
    tracks: tracks as unknown as SavedQueueSnapshot["tracks"],
    selection: { ...state.queueSelection, ...(current ? { [state.queueKind]: current.id } : {}) },
    // Only entries still queued; removed ones must not come back mid-song.
    bookmarks: Object.fromEntries(Object.entries(bookmarks).filter(([id]) => queued.has(id)))
  };
  try {
    if (window.desktop?.queue) window.desktop.queue.save(snapshot);
    else localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(snapshot));
  } catch { /* Storage failure must not interrupt playback. */ }
};

/** Saves the queues when they change, every five seconds of playback, and when the window closes. */
export const persistQueues = (store: StoreApi<PlayerState>) => {
  // A new store has nothing restored yet. Vite's hot reload can replace the
  // store without this module; its empty queue must not pass for the saved one.
  queueRestore = undefined;
  queuesRestored = queueRestoreInFlight = queueRestoreFailed = false;
  refreshAfterRestore = [];
  const save = () => saveQueues(store.getState);
  store.subscribe((state, previous) => {
    if (state.tracks !== previous.tracks || state.inactiveTracks !== previous.inactiveTracks || state.queueKind !== previous.queueKind) {
      window.clearTimeout(queueSaveTimer); queueSaveTimer = window.setTimeout(save, 400);
    } else if (Math.floor(state.currentTime / 5) !== Math.floor(previous.currentTime / 5)) save();
  });
  window.addEventListener("beforeunload", save);
};

/** Restoring the queues saved by the last session. */
export const createQueueRestoreSlice = (set: SetPlayerState, get: GetPlayerState,
  { setResumeTrack }: { setResumeTrack: (id: string) => void }) => ({
  restoreQueues: () => queueRestore ||= (async () => {
    if (get().tracks.length || get().inactiveTracks.length || !window.desktop) { queuesRestored = true; return; }
    queueRestoreInFlight = true;
    try {
      // Main-owned store first; localStorage is the pre-migration location
      // (the first save after restoring moves it into the main store).
      // A load that throws is a failed restore (catch below), not "nothing
      // saved": treating it as empty let the next save replace the queue file.
      const fromMain = window.desktop.queue ? await window.desktop.queue.load() : null;
      const saved = fromMain ?? JSON.parse(localStorage.getItem(QUEUE_STORAGE_KEY) || "null");
      if (!saved || !Array.isArray(saved.tracks)) return;
      await loadFolderVisibility();
      // The saved entries are shown as they are (title, artist, cover and
      // duration were saved with them) and refreshed from disk afterwards:
      // waiting for every file to be read first kept a queue on a network
      // drive from showing for half a minute. Playback does not need the
      // refresh; the media protocol checks access per request.
      const restored: Track[] = saved.tracks.filter((track: Track) => typeof track?.sourcePath === "string" && !isFolderLocked(track.sourcePath)).map(withoutDecodedSource);
      refreshAfterRestore = restored;
      const restoredIds = new Set(restored.map(track => track.id));
      const queueBookmarks = Object.fromEntries(Object.entries(saved.bookmarks || {}).filter(([id, value]) => restoredIds.has(id) && typeof value === "number" && Number.isFinite(value) && value >= 0)) as Record<string, number>;
      const kindOf = (track: Track) => isVideoTrack(track) ? "video" : "music";
      const live = get();
      if (live.tracks.length || live.inactiveTracks.length) {
        // Something was queued while the saved queue was loading (a file
        // opened from Explorer at a cold start). Keep it, and what it is
        // playing, after the saved entries instead of discarding either.
        const combine = (savedTracks: Track[], added: Track[]) => [...savedTracks.filter(track => !added.some(item => item.id === track.id)), ...added];
        const tracks = combine(restored.filter(track => kindOf(track) === live.queueKind), live.tracks);
        const inactiveTracks = combine(restored.filter(track => kindOf(track) !== live.queueKind), live.inactiveTracks);
        const current = live.tracks[live.currentIndex];
        set({ tracks, inactiveTracks, currentIndex: current ? tracks.findIndex(track => track.id === current.id) : tracks.length ? 0 : -1,
          queueSelection: { ...(saved.selection || {}), ...live.queueSelection }, queueBookmarks: { ...queueBookmarks, ...live.queueBookmarks } });
        return;
      }
      const kind = saved.kind === "video" ? "video" : "music";
      const tracks = restored.filter(track => kindOf(track) === kind);
      const inactiveTracks = restored.filter(track => kindOf(track) !== kind);
      const currentIndex = tracks.findIndex((track: Track) => track.id === saved.selection?.[kind]);
      setResumeTrack(tracks[currentIndex]?.id || "");
      set({ tracks, inactiveTracks, queueKind: kind, viewedQueueKind: kind, queueSelection: saved.selection || {}, queueBookmarks,
        currentIndex, currentTime: queueBookmarks[tracks[currentIndex]?.id] || 0 });
    } catch (error) {
      // Keep the saved queues intact if a source is unavailable: this session
      // never saves over the queue it could not load.
      queueRestoreFailed = true;
      console.error("[queue] restoring the saved queue failed", error);
      set({ libraryError: "上次的播放队列未能恢复，原队列文件已保留；调整播放列表之后才会保存新的队列" });
    } finally {
      queueRestoreInFlight = false;
      if (!queueRestoreFailed) {
        queuesRestored = true;
        // Saves were held back while loading; write what is queued now.
        if (get().tracks.length || get().inactiveTracks.length) saveQueues(get);
        if (refreshAfterRestore.length) queueRefresh = refreshRestoredQueue(refreshAfterRestore, set, get);
      }
    }
  })().then(() => !queueRestoreFailed)
}) satisfies Partial<PlayerState>;
