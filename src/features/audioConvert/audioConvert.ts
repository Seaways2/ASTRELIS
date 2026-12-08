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

/** A local audio file that is still there: not video, not an online stream. */
export const canConvertTrack = (track: Track | undefined): track is Track & { sourcePath: string } =>
  Boolean(track?.sourcePath && !track.missing && !isVideoTrack(track) && !isOnlineStreamTrack(track));

/** The track is already in that format (the menu greys it out). */
export const sameFormat = (track: Pick<Track, "format" | "sourcePath">, format: ConvertFormat) => {
  const extension = /\.([a-z0-9]+)$/i.exec(track.sourcePath || "")?.[1]?.toLowerCase();
  return extension === format || track.format.toLowerCase() === format;
};

interface ConvertStore {
  state?: ConvertState;
  /** A start that failed before anything was queued (not authorised, no window). */
  startError?: string;
  /** The finished/cancelled summary was closed by the user. */
  dismissed: boolean;
}
export const useConvertStore = create<ConvertStore>(() => ({ dismissed: false }));

let subscribed = false;
/** Follows main's convert:state reports; once per page. */
export function followConvertState() {
  const desktop = window.desktop?.convert;
  if (subscribed || !desktop) return;
  subscribed = true;
  desktop.onState(state => useConvertStore.setState(live => ({ state, dismissed: state.running ? false : live.dismissed })));
  void desktop.state().then(state => { if (state) useConvertStore.setState({ state }); }).catch(() => undefined);
}

export async function startConversion(track: Track & { sourcePath: string }, format: ConvertFormat) {
  const desktop = window.desktop?.convert;
  if (!desktop) return;
  useConvertStore.setState({ startError: undefined });
  try {
    const result = await desktop.start(track.sourcePath, format, track.duration, translate("convert.chooseFolder"));
    if (!result.ok && !result.canceled) useConvertStore.setState({ startError: result.error || translate("convert.startFailed") });
  } catch (error) {
    useConvertStore.setState({ startError: error instanceof Error ? error.message : String(error) });
  }
}
