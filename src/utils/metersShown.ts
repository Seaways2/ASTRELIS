/**
 * Whether the audio meters column on the right is shown: one remembered choice
 * (2.18.60, user). The triangle on the meters' edge flips it on every page, and
 * no window width, zoom or page folds the meters by itself any more (the old
 * crowding rule folded them at 1250 CSS px and when the now-playing mode names
 * ran short, which made the toggle hard to follow). Fullscreen views keep their
 * own layout: immersive, OBS and compact modes hide the meters and the toggle,
 * and the media centre's fullscreen covers the window.
 */
export const METERS_SHOWN_KEY = "astrelis.layout.metersShown";

type MetersStorage = Pick<Storage, "getItem" | "setItem">;

/** Shown unless the user folded them away; without storage they are shown. */
export function readMetersShown(storage: MetersStorage | undefined) {
  try { return storage?.getItem(METERS_SHOWN_KEY) !== "0"; } catch { return true; }
}

export function writeMetersShown(storage: MetersStorage | undefined, shown: boolean) {
  try { storage?.setItem(METERS_SHOWN_KEY, shown ? "1" : "0"); } catch { /* Keep the choice for this run. */ }
}
