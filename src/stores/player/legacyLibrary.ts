const LEGACY_LIBRARY_TRACKS_KEY = "auralis.library.tracks";
const LEGACY_LIBRARY_FOLDERS_KEY = "auralis.library.folders";
export const LEGACY_LIBRARY_IMPORTED_KEY = "auralis.library.legacy-import.v2";

const readLegacyLibraryState = () => {
  const tracksRaw = localStorage.getItem(LEGACY_LIBRARY_TRACKS_KEY);
  const foldersRaw = localStorage.getItem(LEGACY_LIBRARY_FOLDERS_KEY);
  if (!tracksRaw && !foldersRaw) return null;
  const tracks = tracksRaw ? JSON.parse(tracksRaw) : [];
  const folders = foldersRaw ? JSON.parse(foldersRaw) : [];
  if (!Array.isArray(tracks) || !Array.isArray(folders) || !folders.every(folder => typeof folder === "string")) {
    throw new Error("旧音乐库浏览器数据格式无效，原始数据已保留");
  }
  return { tracks, folders };
};

export const importLegacyLibraryState = async (force = false) => {
  if (!window.desktop) return "";
  const legacy = readLegacyLibraryState();
  if (!legacy || (!legacy.tracks.length && !legacy.folders.length)) return "";
  if (!force && localStorage.getItem(LEGACY_LIBRARY_IMPORTED_KEY)) return "";
  const result = await window.desktop.library.importLegacyState(legacy.tracks, legacy.folders, {
    requestId: typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `legacy-${Date.now()}-${Math.random().toString(16).slice(2)}`
  });
  if (result.status === "conflict") throw new Error(result.error?.message || "旧音乐库导入时发生版本冲突");
  localStorage.setItem(LEGACY_LIBRARY_IMPORTED_KEY, JSON.stringify({
    sourceHash: result.sourceHash,
    revision: result.revision,
    importedAt: new Date().toISOString()
  }));
  return result.status === "imported" ? "旧音乐库数据已安全导入" : "";
};
