import { cloneElement, useCallback, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { VisualizerCanvasProps } from "./VisualizerCanvas";

interface Layer {
  id: string;
  children: ReactElement<VisualizerCanvasProps>;
}

/** Keep the last painted canvas mounted until its replacement has a frame.
 * A new selection during loading replaces only the hidden canvas. */
export function VisualizerTransition({ id, children, duration }: Layer & { duration: number }) {
  const [shown, setShown] = useState(id);
  const [leaving, setLeaving] = useState<Layer>();
  const current = useRef<Layer>({ id, children });
  const pending = shown !== id;
  const visible = children.props.visible !== false;

  useLayoutEffect(() => {
    if (!pending) current.current = { id, children };
  }, [id, children, pending]);

  const reveal = useCallback(() => {
    setLeaving(duration ? current.current : undefined);
    setShown(id);
  }, [duration, id]);

  useLayoutEffect(() => {
    if (!visible) {
      setShown(id);
      setLeaving(undefined);
      return;
    }
    if (pending) {
      setLeaving(undefined);
      // A broken backend must not keep a stale scene mounted indefinitely.
      const timer = window.setTimeout(reveal, 5500);
      return () => window.clearTimeout(timer);
    }
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(undefined), duration);
    return () => window.clearTimeout(timer);
  }, [duration, id, leaving, pending, reveal, visible]);

  const old = pending ? current.current : leaving;
  const layer = ({id: key, children: canvas}: Layer, phase: string, previous: boolean) => (
    <div key={key} className={`visualizer-transition-layer visual-mode-${canvas.props.mode} ${phase}`}>
      {cloneElement(canvas, previous
        ? { visible: false, onBackendFailure: undefined, onFallback: undefined, onStarsReady: undefined }
        : { onFirstFrame: pending ? reveal : undefined })}
    </div>
  );
  return [
    old && layer(old, pending ? "visual-hold" : "visual-switch-out", true),
    layer({ id, children }, pending ? "visual-pending" : leaving ? "visual-switch-in" : "", false)
  ];
}
