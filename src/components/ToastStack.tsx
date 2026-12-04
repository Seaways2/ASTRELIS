import { useState, type ReactNode } from "react";

/**
 * One bottom-right column for every passing notice (errors, VST and output
 * notices, "added to queue", the online rack demo's progress), so they stack
 * instead of overlapping at hard-coded offsets. The library's queue notice is
 * portalled into the slot at the end (MusicLibrary), so it joins the column.
 * The compact window shows only the newest notice as a strip under the title bar.
 */
export function ToastStack({ children }: { children: ReactNode }) {
  return <div className="toast-stack">
    {children}
    <div className="toast-stack-slot" />
  </div>;
}

/**
 * A notice's body text: clamped to a few lines with the full text as a tooltip;
 * a click (or Enter) shows all of it, for long playback errors.
 */
export function ToastText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return <span className={`toast-text ${expanded ? "expanded" : ""}`} title={text} role="button" tabIndex={0}
    aria-expanded={expanded}
    onClick={() => setExpanded(value => !value)}
    onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setExpanded(value => !value); } }}>{text}</span>;
}
