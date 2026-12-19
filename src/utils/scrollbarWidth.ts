/**
 * Keeps `--scrollbar-width` and `--scrollbar-height` on a scroller equal to
 * its vertical and horizontal scrollbars (0 when there is none), so a mask
 * that fades the scroller's edges can leave the scrollbars whole: faded, a
 * thumb vanished at the end of the list (the media centre's details view
 * scrolls sideways too when the page is narrower than its 900px of columns).
 * The scrollers this serves have no border: the mask's scrollbar strips are
 * anchored at the border box's right and bottom edges.
 * A ResizeObserver reports the content box, which shrinks when a scrollbar
 * appears, so it also catches the list growing past one screen.
 * `holder` takes the variables when the mask is on a frame around the
 * scroller (the online list, 2.20.35); the scroller inherits them from it.
 * Returns the cleanup.
 */
export function trackScrollbarWidth(scroller: HTMLElement, holder: HTMLElement = scroller): () => void {
  const update = () => {
    const style = getComputedStyle(scroller);
    const across = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
    const down = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const width = Math.max(0, scroller.offsetWidth - scroller.clientWidth - across);
    const height = Math.max(0, scroller.offsetHeight - scroller.clientHeight - down);
    holder.style.setProperty("--scrollbar-width", `${width}px`);
    holder.style.setProperty("--scrollbar-height", `${height}px`);
  };
  update();
  if (typeof ResizeObserver !== "function") return () => undefined;
  const observer = new ResizeObserver(update);
  observer.observe(scroller);
  return () => observer.disconnect();
}
