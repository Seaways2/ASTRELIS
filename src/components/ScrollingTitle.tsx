import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

/**
 * A one-line title that glides to its end and back when it does not fit (the
 * queue's scrolling title styles, global/responsive.css .queue-scrolling-title; still with
 * reduced motion or the app's animations off). Used by the optical deck and the
 * compact window's title bar; the full text is the tooltip. It re-renders only
 * when the overflow changes size.
 */
export function ScrollingTitle({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setOverflow(Math.max(0, Math.round((node.firstElementChild?.scrollWidth || 0) - node.clientWidth)));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, [text]);
  return <b ref={ref} title={text} className={`queue-scrolling-title ${className}`.trim()} data-overflow={overflow > 0}
    style={{ "--title-travel": `${-overflow}px`, "--title-duration": `${Math.max(6, overflow / 24 + 3)}s` } as CSSProperties}><span>{text}</span></b>;
}
