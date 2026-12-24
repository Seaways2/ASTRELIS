/** The window's own resize grips where the system frame has none: immersive mode, and beside raised ears. */
export function WindowResizeHandles({ maximized, immersiveMode, immersiveFullscreen, ears, compactMode }: {
  maximized: boolean; immersiveMode: boolean; immersiveFullscreen: boolean; ears: boolean; compactMode: boolean;
}) {
  return <>
    {!maximized && !immersiveFullscreen && (immersiveMode
      ? ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
      : ears && !compactMode ? ["n", "ne", "nw"] : []).map(edge => <div
      key={edge}
      className={`immersive-resize-handle resize-${edge}`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        window.desktop?.beginResize(edge);
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if ((event.buttons & 1) === 0) {
          event.currentTarget.releasePointerCapture(event.pointerId);
          window.desktop?.endResize();
        } else window.desktop?.resizeTo();
      }}
      onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); window.desktop?.endResize(); }}
      onPointerCancel={() => window.desktop?.endResize()}
      onLostPointerCapture={() => window.desktop?.endResize()}
    />)}
  </>;
}
