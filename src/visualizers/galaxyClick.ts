import type { VisualizerPointer } from "./visualizerScene";

// Wait for release so the first frame of a drag never starts a wave.
// Measure in CSS pixels, independent of the canvas resolution.
const CLICK_SLOP = 5;
const CLICK_MS = 500;

export function bindGalaxyClick(canvas: HTMLCanvasElement, send: (click: VisualizerPointer) => void) {
  let start: PointerEvent | undefined;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const cancel = () => { start = undefined; };
  const moved = (event: PointerEvent) => start &&
    Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > CLICK_SLOP;

  canvas.addEventListener("pointerdown", event => {
    start = event.isPrimary && event.button === 0 ? event : undefined;
  }, options);
  canvas.addEventListener("pointermove", event => {
    if (event.pointerId === start?.pointerId && moved(event)) cancel();
  }, options);
  canvas.addEventListener("pointerup", event => {
    if (!start || start.pointerId !== event.pointerId) return;
    const click = event.button === 0 && !moved(event) && event.timeStamp - start.timeStamp <= CLICK_MS;
    cancel();
    if (!click) return;
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
      send({ x, y, inside: true, pressed: false, press: true });
    }
  }, options);
  canvas.addEventListener("pointerleave", cancel, options);
  canvas.addEventListener("pointercancel", cancel, options);
  canvas.ownerDocument.defaultView?.addEventListener("blur", cancel, options);
  return () => controller.abort();
}
