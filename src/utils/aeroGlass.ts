const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * How much tint the Windows 7-style glass carries for the window opacity
 * setting. The setting's default (.94) would hide the blur altogether, so its
 * range maps onto thin glass. The compact player is all text: thicker there.
 */
export const aeroTint = (windowOpacity: number, compact = false) =>
  Math.max(compact ? .6 : 0, .18 + .42 * clamp(windowOpacity));

/** The denser sheet under pages of text (playlists, library, settings). */
export const aeroSheet = (windowOpacity: number) => .6 + .25 * clamp(windowOpacity);
