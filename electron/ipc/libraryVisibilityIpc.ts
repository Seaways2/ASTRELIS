import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { FolderVisibility } from "../FolderVisibility";
import type { LibraryService } from "../library/LibraryService";
import { parseAbsolutePath } from "../library/validation/LibraryIpcValidator";
import type { LocalMediaAccessPolicy } from "../security/ElectronSecurity";

export interface LibraryVisibilityIpcDeps {
  folderVisibility: FolderVisibility;
  libraryService: Pick<LibraryService, "getSnapshot">;
  localMediaAccess: Pick<LocalMediaAccessPolicy, "isAllowedAsync">;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
}

/** library:visibility — hides folders and files behind a password. One request at a time, in order. */
export function registerLibraryVisibilityIpc({ folderVisibility, libraryService, localMediaAccess, trustedCacheRequest }: LibraryVisibilityIpcDeps) {
  let visibilityQueue: Promise<unknown> = Promise.resolve();
  ipcMain.handle("library:visibility", (event, request: Record<string, unknown>) => {
    if (!trustedCacheRequest(event)) return {ok:false,error:"UNTRUSTED_SENDER"};
    const operation = visibilityQueue.catch(() => undefined).then(async () => {
      try {
        switch (request?.action) {
          case "status": break;
          case "hide": {
            const folder = parseAbsolutePath(request.folder, "folder");
            if (!(await localMediaAccess.isAllowedAsync(folder)) && !folderVisibility.blocked(folder)) throw Error("请先扫描该文件夹");
            await folderVisibility.hide(folder, request.password); break;
          }
          case "hide-file": {
            const snapshot = await libraryService.getSnapshot();
            const track = (snapshot.snapshot?.tracks as Array<Record<string, unknown>> | undefined)?.find(item => item.id === request.id);
            const file = track && typeof track.sourcePath === "string" ? track.sourcePath : "";
            if (!file || !(await localMediaAccess.isAllowedAsync(file))) throw Error("文件不存在于可访问的媒体库");
            await folderVisibility.hide(file, request.password); break;
          }
          case "unlock": await folderVisibility.unlock(request.password); break;
          case "lock": folderVisibility.lock(); break;
          case "unhide": folderVisibility.unhide(parseAbsolutePath(request.folder,"folder")); break;
          case "change": await folderVisibility.change(request.password,request.nextPassword); break;
          default: throw Error("未知操作");
        }
        return {ok:true,...folderVisibility.status()};
      } catch (error) { return {ok:false,error:error instanceof Error ? error.message : String(error)}; }
    });
    visibilityQueue = operation; return operation;
  });
}
