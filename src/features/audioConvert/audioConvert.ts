/**
 * Playlist "Convert to …": which entries can be converted, and the converter's
 * state as main reports it (electron/ipc/audioConvertIpc.ts).
 */
import { create } from "zustand";
import type { ConvertFormat, ConvertState } from "../../../electron/library/media/AudioConverter";
import type { Track } from "../../types/audio";
import { isVideoTrack } from "../../utils/videoTrack";
import { isOnlineStreamTrack } from "../../utils/onlineTrack";
import { translate } from "../../i18n";

export type { ConvertFormat, ConvertState };
/** Menu order; the same list main accepts (CONVERT_FORMATS). */
export const CONVERT_MENU_FORMATS: readonly ConvertFormat[] = ["mp3", "flac", "wav", "m4a", "ogg", "opus"];

export type ConvertibleTrack = Track & { sourcePath: string };

/** A local audio file that is still there: not video, not an online stream. */
export const canConvertTrack = (track: Track | undefined): track is ConvertibleTrack =>
  Boolean(track?.sourcePath && !track.missing && !isVideoTrack(track) && !isOnlineStreamTrack(track));

/** The track is already in that format (skipped; greyed out when every track is). */
export const sameFormat = (track: Pick<Track, "format" | "sourcePath">, format: ConvertFormat) => {
  const extension = /\.([a-z0-9]+)$/i.exec(track.sourcePath || "")?.[1]?.toLowerCase();
  return extension === format || track.format.toLowerCase() === format;
};

/** What a "Convert to <format>" click does with these tracks. */
export function convertPlan(tracks: readonly ConvertibleTrack[], format: ConvertFormat) {
  const convert = tracks.filter(track => !sameFormat(track, format));
  return { convert, same: tracks.length - convert.length };
}

/** Where the menu opens and which tracks it converts (the selection's convertible rows). */
export interface ConvertMenuAnchor {
  x: number;
  y: number;
  tracks: ConvertibleTrack[];
  /** Selected rows that cannot be converted (video, online, missing). */
  skipped: number;
}
interface ConvertMenuStore { anchor?: ConvertMenuAnchor }
/** The open "Convert to" menu: opened from a row's right-click or the selection bar. */
export const useConvertMenu = create<ConvertMenuStore>(() => ({}));
export const openConvertMenu = (anchor: ConvertMenuAnchor) => useConvertMenu.setState({ anchor });
export const closeConvertMenu = () => useConvertMenu.setState({ anchor: undefined });

interface ConvertStore {
  state?: ConvertState;
  /** A start that failed before anything was queued (not authorised, no window). */
  startError?: string;
  /** The finished/cancelled summary was closed by the user. */
  dismissed: boolean;
  /** Tracks of a start main is still checking or asking a folder for (nothing queued yet). */
  starting?: number;
}
export const useConvertStore = create<ConvertStore>(() => ({ dismissed: false }));

/** The most tracks one start may send; main's CONVERT_MAX_ITEMS (audioConvertIpc.ts). */
export const CONVERT_MAX_TRACKS = 10000;

let subscribed = false;
/** Follows main's convert:state reports; once per page. */
export function followConvertState() {
  const desktop = window.desktop?.convert;
  if (subscribed || !desktop) return;
  subscribed = true;
  desktop.onState(state => useConvertStore.setState(live => ({ state, dismissed: state.running ? false : live.dismissed })));
  void desktop.state().then(state => { if (state) useConvertStore.setState({ state }); }).catch(() => undefined);
}

/** Asks main for one output folder and queues the tracks not already in `format`. */
export async function startConversion(tracks: readonly ConvertibleTrack[], format: ConvertFormat) {
  const desktop = window.desktop?.convert;
  const { convert } = convertPlan(tracks, format);
  // One start at a time: checking thousands of files can take a while, and a
  // second click would queue them all again.
  if (!desktop || !convert.length || useConvertStore.getState().starting) return;
  if (convert.length > CONVERT_MAX_TRACKS) {
    useConvertStore.setState({ startError: translate("convert.tooMany", { count: convert.length, max: CONVERT_MAX_TRACKS }) });
    return;
  }
  useConvertStore.setState({ startError: undefined, starting: convert.length });
  try {
    const items = convert.map(track => ({ path: track.sourcePath, duration: track.duration }));
    const result = await desktop.start(items, format, translate("convert.chooseFolder"));
    if (!result.ok && !result.canceled) useConvertStore.setState({ startError: result.error || translate("convert.startFailed") });
  } catch (error) {
    useConvertStore.setState({ startError: error instanceof Error ? error.message : String(error) });
  } finally {
    useConvertStore.setState({ starting: undefined });
  }
}
