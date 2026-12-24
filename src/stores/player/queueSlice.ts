import { parseBlob } from "music-metadata";
import { keepOnlineRackDemo } from "../../features/onlineRackDemo/onlineRackDemo"; // ONLINE-RACK-DEMO
import type { Track } from "../../types/audio";
import { isVideoFile, isVideoTrack } from "../../utils/videoTrack";
import { isFolderLocked, loadFolderVisibility } from "../folderVisibilityStore";
import { followingEpisodes, placeRun } from "./episodeRun";
import type { GetPlayerState, PlayerState, SetPlayerState } from "./playerState";
import { entryPosition, withoutBookmarks } from "./queuePositions";
import { AUDIO_FILE_PATTERN, cleanName, extension } from "./trackSources";

/** Mutable state other player modules own; the store file wires it in. */
export interface QueueSliceDeps {
  resumeTrack: () => string;
  setResumeTrack: (id: string) => void;
  pendingPlayTrack: () => string;
  cancelPendingPlay: () => void;
  acceptUserQueueEdit: () => void;
}

/** The music and video queues: what is in them, switching between them, adding and removing. */
export const createQueueSlice = (set: SetPlayerState, get: GetPlayerState,
  { resumeTrack, setResumeTrack, pendingPlayTrack, cancelPendingPlay, acceptUserQueueEdit }: QueueSliceDeps) => ({
  tracks: [],
  inactiveTracks: [],
  queueKind: "music",
  viewedQueueKind: "music",
  viewQueue: viewedQueueKind => set({ viewedQueueKind }),
  playQueuedTrack: async id => {
    const state = get();
    const track = [...state.tracks, ...state.inactiveTracks].find(item => item.id === id);
    if (!track) return;
    get().switchQueue(isVideoTrack(track) ? "video" : "music");
    set({ viewedQueueKind: get().queueKind });
    await get().playTrack(get().tracks.findIndex(item => item.id === id));
  },
  queueSelection: {},
  queueBookmarks: {},
  switchQueue: kind => {
    const state = get();
    if (state.queueKind === kind) return;
    cancelPendingPlay();
    const current = state.tracks[state.currentIndex];
    const queueBookmarks = { ...state.queueBookmarks, ...(current ? { [current.id]: state.duration > 0 && state.currentTime >= state.duration - .5 ? 0 : state.currentTime } : {}) };
    const queueSelection = { ...state.queueSelection, ...(current ? { [state.queueKind]: current.id } : {}) };
    const tracks = state.inactiveTracks;
    const index = tracks.findIndex(track => track.id === queueSelection[kind]);
    const currentIndex = index >= 0 ? index : tracks.length ? 0 : -1;
    setResumeTrack(tracks[currentIndex]?.id || "");
    set({ tracks, inactiveTracks: state.tracks, queueKind: kind, viewedQueueKind: kind, queueBookmarks, queueSelection,
      currentIndex, currentTime: queueBookmarks[tracks[currentIndex]?.id] || 0, duration: 0, playing: false,
      localPlayRequest: state.localPlayRequest + 1 });
  },
  addQueueTracks: incoming => set(state => {
    incoming = incoming.filter(track => !isFolderLocked(track.sourcePath));
    // Adding an entry that is already queued refreshes its metadata. Its
    // playable url and native path stay: playback may have replaced them with
    // a decoded cache file (APE/DSF/WMA…) that the current track is using. A
    // missing or moved entry takes the new copy, which is how it is repaired.
    const refresh = (queued: Track, added: Track) => queued.missing || queued.sourcePath !== added.sourcePath
      ? added : keepOnlineRackDemo(queued, { ...added, url: queued.url, nativePath: queued.nativePath }); // ONLINE-RACK-DEMO: the demo WAV's marker stays with its nativePath
    const merge = (existing: Track[], added: Track[]) => {
      const byId = new Map(added.map(track => [track.id, track]));
      return [...existing.map(track => byId.has(track.id) ? refresh(track, byId.get(track.id)!) : track), ...[...byId.values()].filter(track => !existing.some(item => item.id === track.id))];
    };
    const active = incoming.filter(track => (isVideoTrack(track) ? "video" : "music") === state.queueKind);
    const inactive = incoming.filter(track => (isVideoTrack(track) ? "video" : "music") !== state.queueKind);
    const tracks = merge(state.tracks, active);
    const selectsFirst = state.currentIndex < 0 && tracks.length > 0;
    return { tracks, inactiveTracks: merge(state.inactiveTracks, inactive), currentIndex: selectsFirst ? 0 : state.currentIndex,
      ...(selectsFirst ? { currentTime: entryPosition(tracks[0], state.queueBookmarks), duration: 0 } : {}) };
  }),
  addTracks: async (files) => {
      acceptUserQueueEdit();
      await loadFolderVisibility();
      if (window.desktop) files = files.filter(file => !isFolderLocked(window.desktop!.getFilePath(file)));
      if (files.some(file => isVideoFile(file.name)) && window.desktop) {
        const paths = files.map(file => window.desktop!.getFilePath(file)).filter(Boolean);
        await get().openExternalFiles(paths);
        get().setActivePage("nowPlaying");
        return;
      }
      const audioFiles = files.filter((file) => AUDIO_FILE_PATTERN.test(file.name));
      const added = await Promise.all(audioFiles.map(async (file) => {
        let name = cleanName(file.name), artist = "本地音频", album = "未识别专辑", coverUrl: string | undefined;
        try {
          const metadata = await parseBlob(file, { duration: true });
          name = metadata.common.title || name;
          artist = metadata.common.artist || artist;
          album = metadata.common.album || album;
          const picture = metadata.common.picture?.[0];
          if (picture) coverUrl = URL.createObjectURL(new Blob([new Uint8Array(picture.data)], { type: picture.format }));
        } catch { /* Unsupported metadata never blocks playback. */ }
        const sourcePath = window.desktop?.getFilePath(file) || undefined;
        const prepared = sourcePath && !get().uiSettings.hdmiDirectEnabled ? await window.desktop?.library.prepare(sourcePath) : undefined;
        return {
        id: `${file.name}-${file.size}-${file.lastModified}`,
        name, artist, album, coverUrl,
        url: prepared?.ok && prepared.url ? prepared.url : URL.createObjectURL(file),
        nativePath: prepared?.ok ? prepared.path : sourcePath,
        sourcePath,
        format: extension(file.name),
        size: file.size
      };
      }));
      get().addQueueTracks(added);
    },
  openExternalFiles: async (paths) => {
    if (!window.desktop?.library || !paths.length) return;
    try {
      // At a cold start folder visibility may still be loading; until it is,
      // every path counts as locked and the opened file would be dropped.
      await loadFolderVisibility();
      const result = await window.desktop.library.openFiles(paths);
      const incoming = Array.isArray(result.tracks) ? result.tracks as Track[] : [];
      if (!incoming.length) {
        set({ libraryError: "没有找到可播放的音频文件" });
        return;
      }
      const firstId = incoming[0].id;
      get().addQueueTracks(incoming);
      get().switchQueue(isVideoTrack(incoming[0]) ? "video" : "music");
      set({ libraryError: result.errors.length ? `${result.errors.length} 个文件读取失败` : "" });
      const firstIndex = get().tracks.findIndex(track => track.id === firstId);
      if (firstIndex >= 0) await get().playTrack(firstIndex);
    } catch (error) {
      set({ libraryError: error instanceof Error ? error.message : "无法打开外部音频文件" });
    }
  },
  enqueueLibraryTrack: async (id, playNow = false) => {
    const source = get().libraryTracks.find(track => track.id === id);
    if (!source || isFolderLocked(source.sourcePath)) return;
    acceptUserQueueEdit();
    if (playNow && isVideoTrack(source)) {
      // Playing an episode queues the rest of its season after it, in order,
      // so the next episode follows instead of an unrelated queued video.
      const run = followingEpisodes(source, get().libraryTracks).filter(track => !isFolderLocked(track.sourcePath));
      get().addQueueTracks(run);
      const ids = run.map(track => track.id);
      set(state => {
        if (state.queueKind !== "video") return { inactiveTracks: placeRun(state.inactiveTracks, ids) };
        const current = state.tracks[state.currentIndex];
        const tracks = placeRun(state.tracks, ids);
        return { tracks, currentIndex: current ? tracks.findIndex(track => track.id === current.id) : state.currentIndex };
      });
    } else get().addQueueTracks([source]);
    if (playNow) {
      get().switchQueue(isVideoTrack(source) ? "video" : "music");
      await get().playTrack(get().tracks.findIndex(track => track.id === source.id));
    }
  },
  enqueueLibraryTracks: ids => {
    acceptUserQueueEdit();
    const byId = new Map(get().libraryTracks.flatMap(track => [[track.id, track] as const, ...(track.mediaId ? [[track.mediaId, track] as const] : [])]));
    get().addQueueTracks(ids.map(id => byId.get(id)).filter((track): track is Track => Boolean(track)));
  },
  enqueueStreamTrack: async (track, playNow = true) => {
    acceptUserQueueEdit();
    get().addQueueTracks([track]);
    if (playNow) {
      get().switchQueue(isVideoTrack(track) ? "video" : "music");
      await get().playTrack(get().tracks.findIndex(item => item.id === track.id));
    }
  },
  enqueueStreamTracks: tracks => { acceptUserQueueEdit(); get().addQueueTracks(tracks); },
  removeTrack: (id) =>
    set((state) => {
      acceptUserQueueEdit();
      if (pendingPlayTrack() === id) cancelPendingPlay();
      if (resumeTrack() === id) setResumeTrack("");
      const queueBookmarks = withoutBookmarks(state.queueBookmarks, new Set([id]));
      const target = state.tracks.find((track) => track.id === id);
      if (!target) {
        const removed = state.inactiveTracks.find(track => track.id === id);
        if (!removed) return state;
        if (removed.url.startsWith("blob:")) URL.revokeObjectURL(removed.url);
        if (removed.coverUrl?.startsWith("blob:")) URL.revokeObjectURL(removed.coverUrl);
        return { inactiveTracks: state.inactiveTracks.filter(track => track.id !== id), queueBookmarks };
      }
      if (target) {
        URL.revokeObjectURL(target.url);
        if (target.coverUrl) URL.revokeObjectURL(target.coverUrl);
      }
      const index = state.tracks.findIndex((track) => track.id === id);
      const tracks = state.tracks.filter((track) => track.id !== id);
      let currentIndex = state.currentIndex;
      if (!tracks.length) currentIndex = -1;
      else if (index < currentIndex) currentIndex--;
      else if (currentIndex >= tracks.length) currentIndex = tracks.length - 1;
      if (index !== state.currentIndex) return { tracks, currentIndex, queueBookmarks, playing: tracks.length ? state.playing : false };
      // Removing the current entry moves to the one in its place like any track
      // change: from that entry's own start, as a new play request, and still
      // playing when it was playing.
      const next = tracks[currentIndex];
      return { tracks, currentIndex, queueBookmarks, currentTime: entryPosition(next, queueBookmarks), duration: 0,
        localPlayRequest: state.localPlayRequest + 1, queueSelection: { ...state.queueSelection, [state.queueKind]: next?.id },
        playing: tracks.length ? state.playing : false };
    }),
  clearTracks: () => set(state => {
    cancelPendingPlay();
    acceptUserQueueEdit();
    const cleared = new Set(state.tracks.map(track => track.id));
    if (cleared.has(resumeTrack())) setResumeTrack("");
    state.tracks.forEach(track => {
      if (track.url.startsWith("blob:")) URL.revokeObjectURL(track.url);
      if (track.coverUrl?.startsWith("blob:")) URL.revokeObjectURL(track.coverUrl);
    });
    return { tracks: [], currentIndex: -1, playing: false, currentTime: 0, duration: 0, localPlayRequest: state.localPlayRequest + 1,
      queueBookmarks: withoutBookmarks(state.queueBookmarks, cleared) };
  })
}) satisfies Partial<PlayerState>;
