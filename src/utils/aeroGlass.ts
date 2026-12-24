const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * How much tint the Windows 7-style glass carries for the window opacity
 * setting. The setting's default (.94) would hide the blur altogether, so its
 * range maps onto thin glass. The compact player is all text: thicker there.
 */
export const aeroTint = (windowOpacity: number, compact = false) =>
  Math.max(compact ? .5 : 0, .1 + .34 * clamp(windowOpacity));

/** The thin film of cards, meters and the player bar. Pages have none: they lie on the bare glass. */
export const aeroSheet = (windowOpacity: number) => .12 + .2 * clamp(windowOpacity);

/** Aero glass has one look, as the interface themes do, and it is dark. The stored
 * choice is kept for the other materials. */
export const colorModeOf = <Mode extends string>(ui: { glassMaterial: string; colorMode: Mode }): Mode | "dark" =>
  ui.glassMaterial === "aero" ? "dark" : ui.colorMode;
