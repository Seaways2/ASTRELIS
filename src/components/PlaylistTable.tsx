import { memo, useEffect, useMemo, useRef } from "react";
import { Heart, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { favoriteTrackKey, usePlayerStore } from "../stores/playerStore";
import { useI18n } from "../i18n";
import { useVirtualQueueRows } from "../hooks/useVirtualQueueRows";
import { NowPlayingBars } from "./NowPlayingBars";
import { trackScrollbarWidth } from "../utils/scrollbarWidth";
import { canConvertTrack, closeConvertMenu, openConvertMenu } from "../features/audioConvert/audioConvert";
import { ConvertMenu, convertMenuAnchor } from "../features/audioConvert/ConvertMenu";
import { clickSelection, contextSelection, pruneSelection, selectAll, selectedInOrder } from "../features/playlistSelection/selection";
import { usePlaylistSelection } from "../features/playlistSelection/playlistSelectionStore";
import { PlaylistSelectionBar } from "../features/playlistSelection/PlaylistSelectionBar";
import "../features/playlistSelection/PlaylistSelection.css";

export const PlaylistTable = memo(function PlaylistTable() {
  const state = usePlayerStore(useShallow(store => ({
    tracks: store.viewedQueueKind === store.queueKind ? store.tracks : store.inactiveTracks,
    viewedQueueKind: store.viewedQueueKind,
    currentIndex: store.viewedQueueKind === store.queueKind ? store.currentIndex : -1,
    playing: store.playing,
    favoriteTrackKeys: store.favoriteTrackKeys,
    playTrack: store.playQueuedTrack,
    toggleFavoriteTrack: store.toggleFavoriteTrack,
    removeTrack: store.removeTrack
  })));
  const { t } = useI18n();
  // Explorer-style multi-select: click, Ctrl+click, Shift+click, Ctrl+A, Esc.
  const selection = usePlaylistSelection(store => store.selection);
  const setSelection = usePlaylistSelection(store => store.setSelection);
  const order = useMemo(() => state.tracks.map(track => track.id), [state.tracks]);
  // The other queue (music/video) starts unselected; removed rows leave the selection.
  useEffect(() => { usePlaylistSelection.getState().clear(); closeConvertMenu(); }, [state.viewedQueueKind]);
  useEffect(() => {
    const live = usePlaylistSelection.getState();
    const pruned = pruneSelection(live.selection, order);
    if (pruned !== live.selection) live.setSelection(pruned);
  }, [order]);
  // Leaving the playlist page forgets the selection.
  useEffect(() => () => usePlaylistSelection.getState().clear(), []);
  // Ctrl+A selects every row, Esc clears. On the window, because focusing the
  // table would take Space/arrow playback shortcuts away (usePlaybackShortcuts).
  const orderRef = useRef(order);
  orderRef.current = order;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || !(event.target instanceof Element)) return;
      // Controls with their own Esc (the timeline's seek cancel is a role=slider canvas) keep it.
      if (event.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="menu"],[role="listbox"],[role="slider"]')) return;
      const live = usePlaylistSelection.getState();
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "a" && orderRef.current.length) {
        event.preventDefault();
        live.setSelection(selectAll(orderRef.current));
      } else if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && live.selection.ids.size) {
        live.clear();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const favorites = useMemo(() => new Set(state.favoriteTrackKeys), [state.favoriteTrackKeys]);
  const rowHeight = 50;
  const virtual = useVirtualQueueRows(state.tracks.length, rowHeight, ".page-content");
  // The page's scrollbar keeps out of its fade mask (workspace-modules.css), which needs its width.
  const tableRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = tableRef.current?.closest<HTMLElement>(".page-content");
    return scroller ? trackScrollbarWidth(scroller) : undefined;
  }, []);
  return <div className="playlist-table" ref={tableRef}>
    {/* While rows are selected the column titles make way for the selection bar: same height, so no row moves. */}
    <div className={`table-head ${selection.ids.size ? "selecting" : ""}`}>{selection.ids.size ? <PlaylistSelectionBar />
      : <><span>#</span><span>{t("common.track")}</span><span>{t("common.format")}</span><span>{t("common.size")}</span><span /></>}</div>
    <div ref={virtual.containerRef} style={{ position: "relative", height: virtual.totalHeight }} data-virtual-queue-count={virtual.limit}>
      {state.tracks.slice(virtual.offset, virtual.offset + virtual.limit).map((track, visibleIndex) => {
        const index = virtual.offset + visibleIndex;
        const favoriteKey = favoriteTrackKey(track);
        const favorite = Boolean(favoriteKey && favorites.has(favoriteKey));
        const selected = selection.ids.has(track.id);
        return <div className={`table-row ${index === state.currentIndex ? "active" : ""} ${track.missing ? "missing" : ""} ${selected ? "selected" : ""}`} key={track.id} title={track.missing ? t("queue.missingHint") : undefined}
          style={{ position: "absolute", top: index * rowHeight, left: 0, right: 0, height: rowHeight, minHeight: 0 }}
          onMouseDown={event => { if (event.shiftKey || event.ctrlKey || event.metaKey) event.preventDefault(); }}
          onClick={event => {
            const ctrl = event.ctrlKey || event.metaKey;
            setSelection(clickSelection(usePlaylistSelection.getState().selection, order, track.id, { ctrl, shift: event.shiftKey }));
          }}
          onContextMenu={event => {
            // A menu left open for earlier rows must not act on them once the selection moves.
            closeConvertMenu();
            // Right-click on a selected row converts the selection; on any other row, that row.
            const next = contextSelection(usePlaylistSelection.getState().selection, track.id);
            if (next !== selection) setSelection(next);
            const picked = selectedInOrder(state.tracks, next);
            const convertible = picked.filter(canConvertTrack);
            if (!convertible.length) return;
            event.preventDefault();
            event.stopPropagation();
            openConvertMenu(convertMenuAnchor(event.clientX, event.clientY, convertible, picked.length - convertible.length));
          }}
          onDoubleClick={() => void state.playTrack(track.id)}>
          <span>{index === state.currentIndex ? <NowPlayingBars state={state.playing ? "playing" : "paused"} /> : String(index + 1).padStart(2, "0")}</span><div><b>{track.name}</b><small>{track.missing && <em className="missing-tag">{t("queue.missing")}</em>}{track.artist} · {track.album}</small></div>
          <span>{track.format}</span><span>{(track.size / 1024 / 1024).toFixed(1)} MB</span>
          <div className="playlist-row-actions">{favoriteKey && <button className={favorite ? "favorite" : ""} type="button" aria-label={t(favorite ? "library.unfavorite" : "library.favorite")} title={t(favorite ? "library.unfavorite" : "library.favorite")} onClick={event => { event.stopPropagation(); state.toggleFavoriteTrack(track); }} onDoubleClick={event => event.stopPropagation()}><Heart fill={favorite ? "currentColor" : "none"} /></button>}<button type="button" aria-label={t("library.removeTrack")} title={t("library.removeTrack")} onClick={event => { event.stopPropagation(); state.removeTrack(track.id); }} onDoubleClick={event => event.stopPropagation()}><Trash2 /></button></div>
        </div>;
      })}
    </div>
    <ConvertMenu />
  </div>;
});
