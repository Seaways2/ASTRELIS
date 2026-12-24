import { useCallback, useEffect, useRef, useState } from "react";

/** Holds the titlebar as a page element for a double-click's span after a press on it closed a popover. */
export function useTitlebarGrace() {
  const [titlebarGrace, setTitlebarGrace] = useState(false);
  const titlebarGraceTimer = useRef<number | undefined>(undefined);
  const releaseTitlebar = useCallback(() => { window.clearTimeout(titlebarGraceTimer.current); setTitlebarGrace(false); }, []);
  const holdTitlebarForDoubleClick = useCallback(() => {
    window.clearTimeout(titlebarGraceTimer.current);
    setTitlebarGrace(true);
    // Windows' default double-click time is 500 ms.
    titlebarGraceTimer.current = window.setTimeout(() => setTitlebarGrace(false), 550);
  }, []);
  useEffect(() => () => window.clearTimeout(titlebarGraceTimer.current), []);
  return { titlebarGrace, releaseTitlebar, holdTitlebarForDoubleClick };
}
