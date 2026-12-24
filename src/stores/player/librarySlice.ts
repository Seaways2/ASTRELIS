import type { LibraryDerivedIndexSnapshot } from "../../library/LibraryQueryService";
import type { Track } from "../../types/audio";
import { mergeScannedLibrary, sanitizeLibraryFolders } from "../../utils/libraryCoverMerge";
import { refreshLibraryThumbnails } from "../../utils/libraryThumbnailRefresh";
import { loadFolderVisibility } from "../folderVisibilityStore";
import { FAVORITES_V2_STORAGE_KEY, favoriteTrackKey, migrateFavoriteTrackKeys, storedFavoriteTrackKeys } from "./favorites";
import { LEGACY_LIBRARY_IMPORTED_KEY, importLegacyLibraryState } from "./legacyLibrary";
import { libraryCommandMeta, libraryScanMessage } from "./libraryScan";
import type { GetPlayerState, PlayerState, SetPlayerState } from "./playerState";

/** The media library: loading its index, scanning folders, favourites. */
export const createLibrarySlice = (set: SetPlayerState, get: GetPlayerState) => ({
  libraryTracks: [],
  libraryDerivedIndexCache: null,
  favoriteTrackKeys: storedFavoriteTrackKeys,
  libraryFolders: [],
  libraryRevision: 0,
  libraryScanRequestId: "",
  libraryScanCancelling: false,
  libraryScanning: false,
  libraryError: "",
  libraryScanProgress: null,
  libraryHydrated: false,
  hydrateLibrary: async () => {
    // Every way out (no desktop bridge, a load error, success) ends the startup skeleton.
    const settled = () => { if (!get().libraryHydrated) set({ libraryHydrated: true }); };
    if (!window.desktop) { settled(); return; }
    try {
      await loadFolderVisibility();
      let importMessage = "";
      try { importMessage = await importLegacyLibraryState(); }
      catch (error) { importMessage = error instanceof Error ? error.message : "旧音乐库导入失败，原始数据已保留"; }
      let library = await window.desktop.library.load();
      if ((library.status === "empty" || library.status === "error")
        && localStorage.getItem(LEGACY_LIBRARY_IMPORTED_KEY)) {
        try {
          const recoveredMessage = await importLegacyLibraryState(true);
          importMessage = recoveredMessage || importMessage;
          library = await window.desktop.library.load();
        } catch (error) {
          importMessage = error instanceof Error ? error.message : "旧音乐库恢复导入失败，原始数据已保留";
        }
      }
      if (library.status === "error") {
        set({ libraryError: importMessage || `${library.error?.code || "LIBRARY_UNKNOWN_ERROR"}: ${library.error?.message || "音乐库索引加载失败"}` });
        return;
      }
      const loadedTracks = Array.isArray(library.tracks) ? library.tracks as Track[] : [];
      const libraryTracks = mergeScannedLibrary(loadedTracks, []);
      const favoriteTrackKeys = migrateFavoriteTrackKeys(libraryTracks, get().favoriteTrackKeys);
      const libraryFolders = sanitizeLibraryFolders(Array.isArray(library.folders) ? library.folders : []);
      let libraryDerivedIndexCache: LibraryDerivedIndexSnapshot | null = null;
      try {
        libraryDerivedIndexCache = await window.desktop.library.loadDerivedIndex(library.revision) as LibraryDerivedIndexSnapshot | null;
      } catch { /* A derived cache failure must never block the canonical library snapshot. */ }
      set({
        libraryTracks,
        libraryDerivedIndexCache,
        favoriteTrackKeys,
        libraryFolders,
        libraryRevision: library.revision,
        libraryError: importMessage || (library.status === "recovered"
          ? `音乐库已恢复到有效版本 ${library.recoveredFromRevision || library.revision}`
          : "")
      });
    } catch (error) { set({ libraryError: error instanceof Error ? error.message : "音乐库索引加载失败" }); }
    finally { settled(); }
  },
  importLibraryFolder: async () => {
    if (get().libraryScanning) return;
    if (!window.desktop) return;
    set({ libraryScanning: true, libraryError: "", libraryScanProgress: { phase: "discovering", completed: 0, total: 0, current: "等待选择目录" } });
    const state = get();
    const meta = libraryCommandMeta(state.libraryRevision);
    // Cancellable from the first progress on: before that, the folder dialog is open.
    const stopProgress = window.desktop.library.onScanProgress(libraryScanProgress => set({ libraryScanProgress, libraryScanRequestId: meta.requestId }));
    try {
      const result = await window.desktop.library.chooseFolder(meta);
      // Nothing comes back when the dialog was closed, or when the scan was cancelled.
      if (!result) { set({ libraryScanning: false, libraryScanProgress: null, libraryError: get().libraryScanCancelling ? "media.scanCancelled" : "" }); return; }
      if (result.mutation.status === "conflict") {
        await get().hydrateLibrary();
        throw new Error(result.mutation.error?.message || "音乐库已在其他操作中更新，请重试");
      }
      refreshLibraryThumbnails(result.scan.tracks.flatMap(track => track.coverUrl ? [track.coverUrl] : []));
      const libraryTracks = mergeScannedLibrary(result.tracks as Array<Track & { metadataRead?: boolean }>, state.libraryTracks);
      set({ libraryTracks, libraryDerivedIndexCache: null, libraryFolders: result.folders, libraryRevision: result.revision, libraryScanning: false, libraryScanProgress: null,
        libraryError: libraryScanMessage(result.scan) });
    } catch (error) { set({ libraryScanning: false, libraryScanProgress: null, libraryError: error instanceof Error ? error.message : "目录扫描失败" }); }
    finally { stopProgress(); set({ libraryScanRequestId: "", libraryScanCancelling: false }); }
  },
  rescanLibrary: async () => {
    if (get().libraryScanning) return;
    const folders = sanitizeLibraryFolders(get().libraryFolders);
    if (!window.desktop || !folders.length) return;
    const meta = libraryCommandMeta(get().libraryRevision);
    set({ libraryScanRequestId: meta.requestId, libraryScanCancelling: false, libraryScanning: true, libraryError: "", libraryScanProgress: { phase: "discovering", completed: 0, total: 0, current: folders[0] } });
    const stopProgress = window.desktop.library.onScanProgress(libraryScanProgress => set({ libraryScanProgress }));
    try {
      const result = await window.desktop.library.rescan(folders, meta);
      if (!result) { set({ libraryScanning: false, libraryScanProgress: null, libraryError: "media.scanCancelled" }); return; }
      if (result.mutation.status === "conflict") {
        await get().hydrateLibrary();
        throw new Error(result.mutation.error?.message || "音乐库已在其他操作中更新，请重试");
      }
      refreshLibraryThumbnails(result.scan.tracks.flatMap(track => track.coverUrl ? [track.coverUrl] : []));
      const libraryTracks = mergeScannedLibrary(result.tracks as Array<Track & { metadataRead?: boolean }>, get().libraryTracks);
      set({ libraryTracks, libraryDerivedIndexCache: null, libraryFolders: result.folders, libraryRevision: result.revision, libraryScanning: false, libraryScanProgress: null,
        libraryError: libraryScanMessage(result.scan) });
    } catch (error) { set({ libraryScanning: false, libraryScanProgress: null, libraryError: error instanceof Error ? error.message : "重新扫描失败" }); }
    finally { stopProgress(); set({ libraryScanRequestId: "", libraryScanCancelling: false }); }
  },
  cancelLibraryScan: async () => {
    const requestId = get().libraryScanRequestId;
    if (!window.desktop || !requestId || get().libraryScanCancelling) return;
    set({ libraryScanCancelling: true });
    try {
      const result = await window.desktop.library.cancelScan(requestId);
      if (get().libraryScanRequestId === requestId && !result.ok) set({ libraryScanCancelling: false });
    } catch {
      if (get().libraryScanRequestId === requestId) set({ libraryScanCancelling: false, libraryError: "media.scanCancelFailed" });
    }
  },
  removeLibraryFolder: async (folder) => {
    if (!window.desktop || get().libraryScanning) return;
    set({ libraryScanning: true, libraryError: "" });
    try {
      const result = await window.desktop.library.removeFolder(folder, libraryCommandMeta(get().libraryRevision));
      await get().hydrateLibrary();
      if (result.status !== "committed") throw new Error(result.error?.message || "Library update failed");
    } catch (error) {
      set({ libraryError: error instanceof Error ? error.message : "Library update failed" });
    } finally { set({ libraryScanning: false }); }
  },
  toggleFavoriteTrack: (track) => {
    const key = favoriteTrackKey(track);
    if (!key) return;
    set(state => {
      const favorites = new Set(state.favoriteTrackKeys);
      if (favorites.has(key)) favorites.delete(key);
      else favorites.add(key);
      const favoriteTrackKeys = Array.from(favorites);
      localStorage.setItem(FAVORITES_V2_STORAGE_KEY, JSON.stringify(favoriteTrackKeys));
      return { favoriteTrackKeys };
    });
  }
}) satisfies Partial<PlayerState>;
