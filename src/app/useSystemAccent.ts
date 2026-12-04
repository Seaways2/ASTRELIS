import { useEffect, useState } from "react";

/** The Windows accent colour ("#rrggbb") while `active`, following changes; undefined otherwise or where unavailable. */
export function useSystemAccent(active: boolean): string | undefined {
  const [color, setColor] = useState<string>();
  useEffect(() => {
    const bridge = window.desktop?.systemAccent;
    if (!active || !bridge) { setColor(undefined); return; }
    let live = true;
    const accept = (value: string | null) => { if (live) setColor(typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined); };
    const unsubscribe = bridge.onChanged(accept);
    void bridge.get().then(accept, () => accept(null));
    return () => { live = false; unsubscribe(); };
  }, [active]);
  return active ? color : undefined;
}
