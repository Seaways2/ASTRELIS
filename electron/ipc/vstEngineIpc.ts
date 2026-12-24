import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { assertNativeHostCompatibility } from "../nativePlaybackEngine";
import { pluginFormatAdapterForPath } from "../pluginFormatAdapters";
import { nativePluginHostPath } from "../pluginScanService";
import type { ScannedPluginPolicy } from "../security/PluginPathPolicy";
import { pluginWindowEditorArgument } from "./pluginWindowAppearanceIpc";

const execFileAsync = promisify(execFile);

export interface VstEngineIpcDeps {
  getMainWindow(): BrowserWindow | null;
  mainWindowHandle(): number;
  pluginPolicy: Pick<ScannedPluginPolicy, "check">;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
  writeLog(level: string, message: string): void;
}

/** The native host outside playback: whether it can run, a plugin's editor in a process of its own, and the question before a plugin is removed. */
export function registerVstEngineIpc({ getMainWindow, mainWindowHandle, pluginPolicy, trustedCacheRequest, writeLog }: VstEngineIpcDeps) {
  ipcMain.handle("vst:engine-status", async () => {
    const executable = nativePluginHostPath();
    if (!fs.existsSync(executable)) return { available: false, backend: "JUCE HOST NOT INSTALLED", detail: "原生宿主程序不可用。" };
    try {
      assertNativeHostCompatibility(executable);
      const { stdout } = await execFileAsync(executable, ["--engine-info"], { windowsHide: true, timeout: 8000 });
      const info = JSON.parse(stdout) as { ready: boolean; device?: string; type?: string; sampleRate?: number; bufferSize?: number; outputs?: number; error?: string };
      return {
        available: info.ready,
        backend: info.ready ? "JUCE AUDIO DEVICE READY" : "JUCE DEVICE ERROR",
        detail: info.ready
          ? `${info.device} · ${info.sampleRate} Hz · ${info.bufferSize} samples · ${info.outputs} ch；插件图正在接入播放链。`
          : info.error || "Windows 原生音频设备初始化失败。"
      };
    } catch {
      return { available: false, backend: "JUCE HOST OFFLINE", detail: "无法启动原生音频引擎探测。" };
    }
  });
  ipcMain.handle("vst:open-editor", (event, pluginPath: string, pluginId: string) => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    const executable = nativePluginHostPath();
    if (!fs.existsSync(executable)) return { ok: false, error: "JUCE 原生宿主不可用" };
    const formatAdapter = typeof pluginPath === "string" ? pluginFormatAdapterForPath(pluginPath) : undefined;
    if (typeof pluginPath !== "string" || !path.isAbsolute(pluginPath) || !formatAdapter?.runtimeAvailable) {
      return { ok: false, error: "该插件格式尚未提供可用的原生运行适配器" };
    }
    const rejected = pluginPolicy.check(pluginPath);
    if (rejected) {
      writeLog("VST", `editor refused for ${pluginPath}: ${rejected}`);
      return { ok: false, error: rejected === "PLUGIN_NOT_SCANNED" ? "该插件尚未通过扫描，请先重新扫描插件" : rejected };
    }
    try {
      const child = spawn(executable, ["--editor", pluginPath, typeof pluginId === "string" ? pluginId : "", String(mainWindowHandle()), pluginWindowEditorArgument()], { detached: true, stdio: "ignore", windowsHide: false });
      child.unref();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "插件编辑器启动失败" };
    }
  });
  ipcMain.handle("dialog:confirm-plugin-removal", async (_, rawName: unknown) => {
    const mainWindow = getMainWindow();
    if (!mainWindow) return false;
    const name = typeof rawName === "string" && rawName.trim() ? rawName.trim().slice(0, 180) : "该插件";
    const result = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "移除插件",
      message: `从机架中移除“${name}”？`,
      detail: "删除后会同时清除该插件的参数记忆；以后重新添加时将从插件默认状态开始。",
      buttons: ["删除并清除记忆", "取消"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    });
    mainWindow.focus();
    mainWindow.webContents.focus();
    return result.response === 0;
  });
}
