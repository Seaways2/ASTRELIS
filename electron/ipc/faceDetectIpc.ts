import path from "node:path";
import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

export interface FaceRectangle { x: number; y: number; width: number; height: number }
/** native-window/face_detect.cpp: one byte per pixel. */
interface FaceModule { detect(gray: Buffer, width: number, height: number): Promise<FaceRectangle[]> }

/** The page sends covers reduced to this (src/utils/faceFraming.ts). */
const MAX_SIDE = 1024;

function loadFaceModule(): FaceModule {
  const file = app.isPackaged
    ? path.join(process.resourcesPath, "native-window", "face_detect.node")
    : path.join(__dirname, "../../native-window/build/Release/face_detect.node");
  return require(file) as FaceModule;
}

export interface FaceDetectIpcDeps {
  getMainWindow(): BrowserWindow | null;
  log(message: string): void;
  load?: () => FaceModule;
}

/**
 * Faces in a cover for the mosaics' crop, found by Windows on this machine:
 * the pixels go nowhere else and are not kept. Answers null when this system
 * cannot (Windows N without the media pack); the page then stops asking.
 */
export function registerFaceDetectIpc({ getMainWindow, log, load = loadFaceModule }: FaceDetectIpcDeps) {
  let module: FaceModule | null | undefined;
  const unavailable = (error: unknown) => {
    module = null;
    log(`Face detection is not available: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  };
  ipcMain.handle("faces:detect", async (event: IpcMainInvokeEvent, gray: unknown, width: unknown, height: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return null;
    const side = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_SIDE;
    if (!(gray instanceof Uint8Array) || !side(width) || !side(height) || gray.byteLength !== width * height) return [];
    if (module === undefined) {
      try { module = load(); } catch (error) { return unavailable(error); }
    }
    if (!module) return null;
    try { return await module.detect(Buffer.from(gray.buffer, gray.byteOffset, gray.byteLength), width, height); }
    catch (error) {
      if (error instanceof Error && error.message === "UNSUPPORTED") return unavailable(error);
      // This picture only.
      return [];
    }
  });
}
