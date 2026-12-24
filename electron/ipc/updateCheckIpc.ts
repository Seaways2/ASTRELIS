import { ipcMain } from "electron";
import { RELEASE_PAGE, UpdateCheck, type UpdateCheckOptions } from "../updateCheck";

export interface UpdateCheckIpcDeps extends UpdateCheckOptions {
  /** Whether to look by itself after startup (installed builds only). */
  automatic: boolean;
  openExternal(url: string): Promise<void>;
}

/** Settings -> General and the new-version notice. Main guards the sender (ipcSenderGuard.ts). */
export function registerUpdateCheckIpc(deps: UpdateCheckIpcDeps) {
  const updates = new UpdateCheck(deps);
  ipcMain.handle("update-check:state", () => updates.get());
  ipcMain.handle("update-check:check", () => updates.check());
  ipcMain.handle("update-check:open", async () => {
    try { await deps.openExternal(RELEASE_PAGE); return true; }
    catch (error) { deps.log("Release page could not be opened: " + String(error)); return false; }
  });
  if (deps.automatic) updates.start();
  return updates;
}
