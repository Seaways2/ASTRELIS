import { useEffect, useRef, useState, type DragEvent } from "react";
import { isAudioFileDrag } from "../app/appShell";

/** Files dragged over the window: the drop overlay's state and the shell's drag handlers. */
export function useFileDrop({ immersiveMode, importFiles }: { immersiveMode: boolean; importFiles(files: File[]): void }) {
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const lastDragEvent = useRef(0);
  useEffect(() => {
    const clearDragState = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    const watchdog = window.setInterval(() => {
      if (dragDepth.current > 0 && performance.now() - lastDragEvent.current > 700) clearDragState();
    }, 250);
    window.addEventListener("blur", clearDragState);
    window.addEventListener("dragend", clearDragState);
    window.addEventListener("drop", clearDragState);
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener("blur", clearDragState);
      window.removeEventListener("dragend", clearDragState);
      window.removeEventListener("drop", clearDragState);
    };
  }, []);
  const cancelDrag = () => { dragDepth.current = 0; setDragging(false); };
  const dropHandlers = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (immersiveMode) {
        dragDepth.current = 0;
        setDragging(false);
        return;
      }
      dragDepth.current += 1;
      lastDragEvent.current = performance.now();
      setDragging(true);
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      if (immersiveMode) return;
      lastDragEvent.current = performance.now();
      if (!dragging) setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      lastDragEvent.current = performance.now();
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!isAudioFileDrag(event.dataTransfer)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (immersiveMode) return;
      importFiles(Array.from(event.dataTransfer.files));
    }
  };
  return { dragging, cancelDrag, dropHandlers };
}
