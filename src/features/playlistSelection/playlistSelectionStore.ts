/**
 * The playlist's selected rows (PlaylistTable), shared with the toolbar's
 * selection bar. Cleared when the other queue (music/video) is shown.
 */
import { create } from "zustand";
import { EMPTY_SELECTION, type PlaylistSelection } from "./selection";

interface PlaylistSelectionStore {
  selection: PlaylistSelection;
  setSelection(selection: PlaylistSelection): void;
  clear(): void;
}

export const usePlaylistSelection = create<PlaylistSelectionStore>(set => ({
  selection: EMPTY_SELECTION,
  setSelection: selection => set({ selection }),
  clear: () => set({ selection: EMPTY_SELECTION })
}));
