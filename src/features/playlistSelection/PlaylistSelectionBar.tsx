/**
 * The playlist toolbar's selection bar: how many rows are selected, select
 * all, "Convert to" for the selection, and clear. Shown while rows are selected.
 */
import { FileAudio, ListChecks, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useI18n } from "../../i18n";
import { usePlayerStore } from "../../stores/playerStore";
import { canConvertTrack, openConvertMenu, useConvertStore } from "../audioConvert/audioConvert";
import { convertMenuAnchor } from "../audioConvert/ConvertMenu";
import { usePlaylistSelection } from "./playlistSelectionStore";
import { selectAll, selectedInOrder } from "./selection";

export function PlaylistSelectionBar() {
  const { t } = useI18n();
  const tracks = usePlayerStore(useShallow(store => store.viewedQueueKind === store.queueKind ? store.tracks : store.inactiveTracks));
  const { selection, setSelection, clear } = usePlaylistSelection();
  const starting = useConvertStore(store => Boolean(store.starting));
  const count = selection.ids.size;
  if (!count) return null;
  const picked = selectedInOrder(tracks, selection);
  const convertible = picked.filter(canConvertTrack);
  return <div className="playlist-selection-bar" role="group" aria-label={t("playlistSelection.count", { count })} title={t("playlistSelection.hint")}>
    <span className="playlist-selection-count"><ListChecks />{t("playlistSelection.count", { count })}</span>
    {count < tracks.length && <button type="button" onClick={() => setSelection(selectAll(tracks.map(track => track.id)))}>{t("playlistSelection.all")}</button>}
    <button type="button" className="playlist-selection-convert" disabled={!convertible.length || starting}
      title={starting ? t("convert.startPending") : convertible.length ? undefined : t("playlistSelection.nothingToConvert")}
      onClick={event => {
        // The menu closes on any window click: keep this one from reaching it.
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        openConvertMenu(convertMenuAnchor(box.left, box.bottom + 6, convertible, picked.length - convertible.length));
      }}><FileAudio />{t("playlistSelection.convert")}</button>
    <button type="button" className="playlist-selection-clear" aria-label={t("playlistSelection.clear")} title={t("playlistSelection.clear")} onClick={clear}><X /></button>
  </div>;
}
