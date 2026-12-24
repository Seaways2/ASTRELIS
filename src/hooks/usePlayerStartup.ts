import { useEffect } from "react";
import type { ShellState, Translate } from "../app/appShell";
import { usePlayerStore } from "../stores/playerStore";
import { useVstRackStore } from "../stores/vstRackStore";

/** What runs once when the window opens: the library, the rack, the kept queues and files opened from Explorer. */
export function usePlayerStartup({ state, setDeviceError, t }: { state: ShellState; setDeviceError(message: string): void; t: Translate }) {
  useEffect(() => { void usePlayerStore.getState().hydrateLibrary(); }, []);
  useEffect(() => {
    void useVstRackStore.getState().initialize();
    // A file opened from Explorer meanwhile may clear the library notice; the
    // kept queue file is worth telling about in any case.
    void usePlayerStore.getState().restoreQueues().then(restored => { if (!restored) setDeviceError(t("queue.restoreFailed")); });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount
  }, []);
  useEffect(() => {
    const dispose = window.desktop?.externalOpen.onFiles(paths => {
      void usePlayerStore.getState().openExternalFiles(paths).then(() => {
        const result = usePlayerStore.getState();
        window.desktop?.externalOpen.report(paths.length, result.playing);
      });
    });
    void window.desktop?.externalOpen.ready();
    return dispose;
  }, []);
  useEffect(() => {
    if ((state.activePage as string) === "均衡器") state.setActivePage("plugins");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a one-off redirect when the page changes
  }, [state.activePage]);
}
