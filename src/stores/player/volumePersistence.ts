// A fader drag changes the volume on every pointermove; persist only the value
// it settles on instead of writing localStorage synchronously each time.
const VOLUME_PERSIST_DELAY_MS = 250;
let pendingPersistedVolume: number | undefined;
let volumePersistTimer: ReturnType<typeof setTimeout> | undefined;
const flushPersistedVolume = () => {
  if (volumePersistTimer !== undefined) clearTimeout(volumePersistTimer);
  volumePersistTimer = undefined;
  if (pendingPersistedVolume === undefined) return;
  const value = pendingPersistedVolume;
  pendingPersistedVolume = undefined;
  try { localStorage.setItem("auralis.volume", String(value)); } catch { /* Storage can be unavailable. */ }
};
export const persistVolume = (volume: number) => {
  pendingPersistedVolume = volume;
  if (volumePersistTimer !== undefined) clearTimeout(volumePersistTimer);
  volumePersistTimer = setTimeout(flushPersistedVolume, VOLUME_PERSIST_DELAY_MS);
};
if (typeof window !== "undefined") {
  // beforeunload also runs when Electron closes the window for quit.
  window.addEventListener?.("beforeunload", flushPersistedVolume);
  window.addEventListener?.("pagehide", flushPersistedVolume);
}
