import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";

/**
 * The player's theme as the native plugin windows draw their title bar
 * (2.18.41): dark or light, the theme accent and the accent the renderer made
 * readable on its surface. The native host keeps no colour logic of its own.
 */
export interface PluginWindowAppearance {
  theme: "dark" | "light";
  accent: string;
  accentText: string;
}

/** What earlier builds drew, until the renderer reports its theme. */
export const DEFAULT_PLUGIN_WINDOW_APPEARANCE: PluginWindowAppearance = Object.freeze({ theme: "dark", accent: "#39d9e9", accentText: "#72dce7" });

const hex = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;

/** A renderer report checked field by field; a bad field keeps the previous value. */
export function normalizePluginWindowAppearance(value: unknown, previous: PluginWindowAppearance = DEFAULT_PLUGIN_WINDOW_APPEARANCE): PluginWindowAppearance {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    theme: input.theme === "light" || input.theme === "dark" ? input.theme : previous.theme,
    accent: hex(input.accent) ?? previous.accent,
    accentText: hex(input.accentText) ?? previous.accentText
  };
}

let current: PluginWindowAppearance = DEFAULT_PLUGIN_WINDOW_APPEARANCE;

/** The theme to send with every editor command, so new windows and new hosts open in it. */
export function currentPluginWindowAppearance(): PluginWindowAppearance {
  return { ...current };
}

/** The --editor process's argument (it has no command channel): "dark|light,#accent,#accentText". */
export function pluginWindowEditorArgument(appearance: PluginWindowAppearance = current) {
  return `${appearance.theme},${appearance.accent},${appearance.accentText}`;
}

/** Only the main window's top frame may report; onChange runs when the theme really changed. */
export function registerPluginWindowAppearanceIpc({ getMainWindow, onChange }: {
  getMainWindow(): BrowserWindow | null;
  onChange(appearance: PluginWindowAppearance): void;
}) {
  ipcMain.on("window:plugin-appearance", (event: IpcMainEvent, value: unknown) => {
    const window = getMainWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return;
    const next = normalizePluginWindowAppearance(value, current);
    if (next.theme === current.theme && next.accent === current.accent && next.accentText === current.accentText) return;
    current = next;
    onChange(currentPluginWindowAppearance());
  });
}
