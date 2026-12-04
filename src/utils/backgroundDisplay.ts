/** How the custom background is cropped to the window. */
export type BackgroundFraming = "center" | "top" | "bottom" | "face";
/** The order of a background folder's rotation. */
export type BackgroundOrder = "sequential" | "random";
export const BACKGROUND_FRAMINGS: readonly BackgroundFraming[] = ["center", "top", "bottom", "face"];
export const BACKGROUND_ORDERS: readonly BackgroundOrder[] = ["sequential", "random"];
export const MAX_BACKGROUND_BLUR = 30;
/** For a background chosen in an older version, or none yet: about half shows through. */
export const DEFAULT_BACKGROUND_OPACITY = .45;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface BackgroundSettings {
  backgroundOpacity: number;
  blurStrength: number;
  backgroundFraming: BackgroundFraming;
  backgroundOrder: BackgroundOrder;
}

/**
 * The background settings from stored UI settings. Before 2.18.40 the image
 * showed through as 1 - windowOpacity and blurStrength (always 18) had no
 * control and no effect. Settings saved without backgroundOpacity are from
 * then: an existing background keeps exactly its look (its share becomes the
 * new value) and the blur starts at 0 so nothing turns blurry on upgrade.
 */
export function storedBackgroundSettings(stored: Record<string, unknown>): BackgroundSettings {
  const current = typeof stored.backgroundOpacity === "number" && Number.isFinite(stored.backgroundOpacity);
  const windowOpacity = Number(stored.windowOpacity ?? stored.panelOpacity ?? .94);
  const legacyOpacity = typeof stored.customBackgroundUrl === "string" && stored.customBackgroundUrl && Number.isFinite(windowOpacity)
    ? 1 - windowOpacity : DEFAULT_BACKGROUND_OPACITY;
  const blur = Number(stored.blurStrength);
  return {
    backgroundOpacity: clamp(current ? stored.backgroundOpacity as number : legacyOpacity, 0, 1),
    blurStrength: current && Number.isFinite(blur) ? Math.round(clamp(blur, 0, MAX_BACKGROUND_BLUR)) : 0,
    backgroundFraming: BACKGROUND_FRAMINGS.includes(stored.backgroundFraming as BackgroundFraming)
      ? stored.backgroundFraming as BackgroundFraming : "center",
    backgroundOrder: stored.backgroundOrder === "random" ? "random" : "sequential"
  };
}

/** The next picture of a rotation: the following one, or any other one at random (never the same twice in a row). */
export function nextBackgroundIndex(count: number, current: number, order: BackgroundOrder, random: () => number = Math.random): number {
  if (count < 2) return 0;
  const from = current >= 0 && current < count ? current : -1;
  if (order !== "random" || from < 0) return (from + 1) % count;
  // Pick among the other count - 1 pictures, skipping the current one.
  const pick = Math.min(count - 2, Math.floor(random() * (count - 1)));
  return pick >= from ? pick + 1 : pick;
}

/** Why a chosen background is hidden or hard to see; the settings page explains each in place. */
export type BackgroundVisibilityIssue = "obs" | "lowPerformance" | "glassOff" | "faint" | "opaqueWindow";
export const FAINT_BACKGROUND_OPACITY = .15;
export const OPAQUE_WINDOW_OPACITY = .85;

export function backgroundVisibilityIssues(options: {
  hasBackground: boolean; obsMode: boolean; lowPerformanceMode: boolean;
  glassMaterial: string; backgroundOpacity: number; windowOpacity: number;
}): BackgroundVisibilityIssue[] {
  if (!options.hasBackground) return [];
  // The first three hide the picture altogether (App.tsx customBackgroundActive).
  if (options.obsMode) return ["obs"];
  if (options.lowPerformanceMode) return ["lowPerformance"];
  if (options.glassMaterial === "none") return ["glassOff"];
  const issues: BackgroundVisibilityIssue[] = [];
  if (options.backgroundOpacity < FAINT_BACKGROUND_OPACITY) issues.push("faint");
  if (options.windowOpacity > OPAQUE_WINDOW_OPACITY) issues.push("opaqueWindow");
  return issues;
}

/** A percentage for the status text: 0.06 → "6%". */
export const percent = (value: number) => `${Math.round(clamp(value, 0, 1) * 100)}%`;

/**
 * The size a background is prepared at: just covering the screen in device
 * pixels, never larger than the picture. A blurred picture holds no fine
 * detail, so half of that is plenty (and a quarter of the video memory).
 */
export function backgroundPrepareSize(imageWidth: number, imageHeight: number, screenWidth: number, screenHeight: number, blurred: boolean) {
  if (!(imageWidth > 0) || !(imageHeight > 0)) return null;
  const cover = Math.max(Math.max(1, screenWidth) / imageWidth, Math.max(1, screenHeight) / imageHeight) * (blurred ? .5 : 1);
  const scale = Math.min(1, cover);
  return { width: Math.max(1, Math.round(imageWidth * scale)), height: Math.max(1, Math.round(imageHeight * scale)), scale };
}

/**
 * The blur in prepared-image pixels for a blur of `blurCss` CSS pixels on the
 * window: the image is shown covering the screen (CSS size screenCss), so one
 * CSS pixel there is preparedWidth / coveredCssWidth image pixels.
 */
export function preparedBlurRadius(blurCss: number, prepared: { width: number; height: number }, screenCssWidth: number, screenCssHeight: number) {
  if (!(blurCss > 0)) return 0;
  const coverCss = Math.max(screenCssWidth / prepared.width, screenCssHeight / prepared.height);
  return coverCss > 0 ? blurCss / coverCss : blurCss;
}

/** Edge pixels repeated around the picture before blurring, so the blur does not fade the borders to black. */
export const blurPadding = (radius: number) => radius > 0 ? Math.ceil(radius * 3) : 0;

/**
 * The background-position (percentages) for a framing choice. "face" uses
 * the position that keeps the faces in the window (faceObjectPosition in
 * faceFraming.ts) and falls back to the centre when none were found or
 * nothing is cropped.
 */
export function backgroundPosition(framing: BackgroundFraming, facePosition: { x: number; y: number } | null | undefined) {
  if (framing === "top") return { x: 50, y: 0 };
  if (framing === "bottom") return { x: 50, y: 100 };
  if (framing === "face" && facePosition) return facePosition;
  return { x: 50, y: 50 };
}
