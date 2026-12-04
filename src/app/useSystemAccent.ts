import { useEffect, useState } from "react";

/** The last Windows accent seen, so a launch starts in it instead of switching to it a moment later. */
export const SYSTEM_ACCENT_STORAGE_KEY = "auralis.ui.systemAccent";

const isAccent = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function rememberedAccent(): string | undefined {
  try {
    const value = localStorage.getItem(SYSTEM_ACCENT_STORAGE_KEY);
    return isAccent(value) ? value : undefined;
  } catch { return undefined; }
}

/** The Windows accent colour ("#rrggbb") while `active`, following changes; undefined otherwise or where unavailable. */
export function useSystemAccent(active: boolean): string | undefined {
  const [color, setColor] = useState<string | undefined>(rememberedAccent);
  useEffect(() => {
    const bridge = window.desktop?.systemAccent;
    if (!bridge) { setColor(undefined); return; }
    if (!active) return;
    let live = true;
    const accept = (value: string | null) => {
      if (!live) return;
      const next = isAccent(value) ? value : undefined;
      setColor(next);
      try {
        if (next) localStorage.setItem(SYSTEM_ACCENT_STORAGE_KEY, next);
        else localStorage.removeItem(SYSTEM_ACCENT_STORAGE_KEY);
      } catch { /* Only the next launch starts from the chosen colour. */ }
    };
    const unsubscribe = bridge.onChanged(accept);
    void bridge.get().then(accept, () => accept(null));
    return () => { live = false; unsubscribe(); };
  }, [active]);
  return active ? color : undefined;
}
