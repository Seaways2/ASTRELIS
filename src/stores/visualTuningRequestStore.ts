import { create } from "zustand";

/**
 * Asks App to show the 可视化调校 popover on the Now Playing page (its open state
 * is App's own). The appearance page's "full visual tuning" button counts up.
 */
export const useVisualTuningRequest = create<{ request: number; open(): void }>(set => ({
  request: 0,
  open: () => set(state => ({ request: state.request + 1 }))
}));
