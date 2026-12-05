import { CoverFlowWheel } from "../utils/coverFlowWheel";
import { sampleCoverWash, showCoverWash } from "../utils/coverWash";
import { useEffect, useLayoutEffect, useRef, type ReactNode, type MouseEvent } from "react";
import "./MediaFlow.css";
/** The backdrop wash follows the focused cover once paging settles, not every card passed on the way. */
const COVER_WASH_DELAY = 150;
/** Below this card height the selected card keeps one title line (the text rows are sized in CSS px). */
export const FLOW_COMPACT_CARD_HEIGHT = 340;
/** Card height outside the artwork row: 2 border + 16 padding + rows 40/18/32 + 3 gaps of 6. */
export const FLOW_TEXT_ROWS = 126;
/** The same in a compact card: 2 + 16 + rows 22/32 + 2 gaps of 6. */
export const FLOW_COMPACT_TEXT_ROWS = 84;
/** Card height in CSS px for a flow element `height` CSS px tall. `height - 68` leaves the
 *  navigation (42), the top offset (8) and the reflection (18). Up to 200% scaling the 660 px
 *  cap is unchanged; beyond that 660 CSS px is a minority of the device pixels (225% on 4K
 *  leaves 912 CSS px), so cards may grow with the stage, but never past 2160 device px.
 *  `fill` (the media centre's fullscreen, 2.18.58): the 660 px cap left a wide empty band
 *  under the toolbar (user), so the card grows as far as its nearest neighbour fits. The
 *  selected card and FLOW_FILL_REFLECTION of it below are centred on the stage (MediaFlow.css),
 *  so its top is `lift` of the card above the stage's centre. A neighbour turns FLOW_TILT_DEG
 *  about its centre and sits FLOW_DEPTH_STEP back, so its near edge comes z towards the viewer
 *  and the stage's perspective (FLOW_PERSPECTIVE, about the stage's centre) makes that edge
 *  P / (P - z) taller. It must stay FLOW_FILL_MARGIN inside the stage: 2.18.58 sized the flat
 *  card only and cut those edges off (user, 2.18.59). Still never past 2160 device px.
 *  `aspect` is the artwork's width over height, as MediaFlow's. */
export function flowCardHeight(height: number, zoom: number, devicePixelRatio: number, fill = false, aspect = FLOW_POSTER_ASPECT) {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = Math.max(660, Math.min(660 * (ratio - 1), 2160 / ratio));
  let card = Math.min(cap, height - 68);
  if (fill) {
    // The near edge's depth is z = alpha * card + beta: half the card's width,
    // (card - FLOW_TEXT_ROWS) * aspect + 18, times sin(tilt), less the step back.
    const tilt = Math.sin(FLOW_TILT_DEG * Math.PI / 180) / 2;
    const alpha = tilt * aspect, beta = tilt * (18 - FLOW_TEXT_ROWS * aspect) - FLOW_DEPTH_STEP;
    const half = (height - 42) / 2 - FLOW_FILL_MARGIN, lift = (1 + FLOW_FILL_REFLECTION) / 2;
    // lift * card * P / (P - z) <= half, solved for card.
    card = Math.min(Math.max(660, 2160 / ratio), half * (FLOW_PERSPECTIVE - beta) / (lift * FLOW_PERSPECTIVE + half * alpha));
  }
  return Math.max(150, Math.round(Math.max(180, card) * zoom));
}
/** Fullscreen: the share of the card kept free under it for the floor reflection. MediaFlow.css repeats it. */
export const FLOW_FILL_REFLECTION = .12;
/** Fullscreen: the least space between the stage's top and the nearest tilted card's top edge, in
 *  CSS px. A moderate size with some air above, not edge to edge (user, 2.18.59). */
export const FLOW_FILL_MARGIN = 36;
/** The stage's perspective (MediaFlow.css), and how far each neighbour turns and steps back (the item transform). */
export const FLOW_PERSPECTIVE = 1000;
export const FLOW_TILT_DEG = 30;
export const FLOW_DEPTH_STEP = 45;
/** Artwork width over height: the media centre's posters are 2:3; album covers are square (1). */
export const FLOW_POSTER_ASPECT = 2 / 3;
/** `reflections[i]` is the artwork mirrored under card i (none when it is null). Outside the
 *  media centre the host element carries `media-flow-host`, so the glass and motion rules in
 *  MediaFlow.css reach these cards too. */
export function MediaFlow({ count, selected, offset, navigationKey, zoom = 1, fill = false, visibleRadius = 3, aspect = FLOW_POSTER_ASPECT, label = "MediaFlow", onSelect, onActivate, onItemContextMenu, children, reflections }: { navigationKey: string; count: number; selected: number; offset: number; zoom?: number; fill?: boolean; visibleRadius?: number; aspect?: number; label?: string; onSelect(index: number): void; onActivate(): void; onItemContextMenu?(index: number, event: MouseEvent): void; children: ReactNode[]; reflections?: ReactNode[] }) {
  const artAspect = Number.isFinite(aspect) && aspect > 0 ? Math.min(2, Math.max(.4, aspect)) : FLOW_POSTER_ASPECT;
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = root.current;
    const scroller = element?.closest<HTMLElement>(".page-content");
    if (!element || !scroller) return;
    const resize = () => {
      const cardHeight = flowCardHeight(element.clientHeight, zoom, devicePixelRatio, fill, artAspect);
      const compact = cardHeight < FLOW_COMPACT_CARD_HEIGHT;
      element.classList.toggle("flow-compact", compact);
      const cardWidth = (cardHeight - (compact ? 88 : 126)) * artAspect + 18;
      element.style.setProperty("--flow-card-height", `${cardHeight}px`);
      element.style.setProperty("--flow-card-width", `${cardWidth}px`);
      element.style.setProperty("--flow-cover-height", `${cardHeight - 100}px`);
      // The artwork row of the card grid (MediaFlow.css): the card less its 1px
      // border and 8px padding, the text rows and their 6px gaps. The floor
      // reflection is sized to it so its crop matches the card's cover.
      element.style.setProperty("--flow-art-height", `${cardHeight - (compact ? FLOW_COMPACT_TEXT_ROWS : FLOW_TEXT_ROWS)}px`);
      // Keep the default seven-card spread while scaling spacing with the card size.
      const spacing = Math.max(cardWidth * .58, (element.clientWidth * .46 - cardWidth * .38) / 3 * 1.14 * zoom);
      element.style.setProperty("--flow-spacing", `${spacing}px`);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(scroller);
    observer.observe(element);
    scroller.scrollTop = 0;
    const header = element.parentElement?.querySelector(".library-header");
    if (header) observer.observe(header);
    // Moving to a monitor with another scale can change the ratio without a CSS resize.
    let scale: MediaQueryList | undefined;
    const watchScale = () => {
      scale?.removeEventListener("change", rescale);
      scale = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      scale.addEventListener("change", rescale);
    };
    const rescale = () => { watchScale(); resize(); };
    watchScale();
    return () => { observer.disconnect(); scale?.removeEventListener("change", rescale); };
  }, [navigationKey, zoom, artAspect, fill]);
  const gesture = useRef<{ x: number; index: number; time: number }>();
  const wheelMotion = useRef(new CoverFlowWheel());
  const wheelIndex = useRef(selected);
  useLayoutEffect(() => { wheelIndex.current = selected; }, [selected]);
  useEffect(() => { wheelMotion.current = new CoverFlowWheel(); }, [navigationKey]);
  const suppressClick = useRef(false);
  const select = (n: number) => onSelect(Math.max(0, Math.min(count - 1, n)));
  // A soft colour wash behind the stage, taken from the focused card's cover
  // (coverWash.ts). It sits outside the 3D stage so it is never part of the
  // card compositing, and the global low-performance mode hides it.
  const wash = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current, layers = wash.current;
    if (!element || !layers) return;
    let cancelled = false, timer = 0;
    const read = () => {
      timer = 0;
      if (element.closest(".low-performance-mode")) return;
      const card = element.querySelector(".media-flow-item.selected > div:first-child");
      if (!card) return;
      const image = card.querySelector<HTMLImageElement>(".library-entry-media img");
      if (!image) { showCoverWash(layers, null); return; }
      // undefined: the cover is still on its way; its load event asks again.
      void sampleCoverWash(image).then(result => { if (!cancelled && result !== undefined) showCoverWash(layers, result); });
    };
    const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(read, COVER_WASH_DELAY); };
    schedule();
    // Thumbnails arrive (or step up a tier) after the card mounts: look again when the focused cover loads.
    // A failed cover looks again too: the next fallback loads, or the card ends on its placeholder or a
    // broken image, which take the accent instead of the previous card's colours.
    const loaded = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.closest(".media-flow-item.selected") && !target.closest(".media-flow-reflection")) schedule();
    };
    element.addEventListener("load", loaded, true);
    element.addEventListener("error", loaded, true);
    return () => { cancelled = true; window.clearTimeout(timer); element.removeEventListener("load", loaded, true); element.removeEventListener("error", loaded, true); };
  }, [selected, offset, navigationKey]);
  useEffect(() => {
    const element = root.current;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || count < 2) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const steps = wheelMotion.current.step(delta, e.deltaMode, performance.now());
      if (!steps) return;
      wheelIndex.current = Math.max(0, Math.min(count - 1, wheelIndex.current + steps));
      onSelect(wheelIndex.current);
    };
    element?.addEventListener("wheel", wheel, { passive: false });
    return () => element?.removeEventListener("wheel", wheel);
  }, [count, onSelect]);
  return <section ref={root} className="media-flow" tabIndex={0} aria-label={label} onKeyDown={e => {
    if ((e.target as HTMLElement).closest("input,select")) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); select(selected + (e.key === "ArrowRight" ? 1 : -1)); }
    if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); onActivate(); }
    if (e.key === "Home") { e.preventDefault(); select(0); }
    if (e.key === "End") { e.preventDefault(); select(count - 1); }
  }}
  onPointerDown={e => { if (!(e.target as HTMLElement).closest("button,input")) gesture.current = { x: e.clientX, index: selected, time: Date.now() }; }}
  onPointerUp={e => { const start = gesture.current; gesture.current = undefined; if (start && Math.abs(e.clientX - start.x) > 35) { suppressClick.current = true; const delta = start.x - e.clientX; const momentum = Math.max(-180, Math.min(180, delta / Math.max(80, Date.now() - start.time) * 100)); select(start.index + Math.round((delta + momentum) / 90)); } }}
  onClickCapture={e => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); suppressClick.current = false; } }}
  onPointerCancel={() => { gesture.current = undefined; }}>
    <div className="media-flow-wash" ref={wash} aria-hidden="true"><i /><i /></div>
    <div className="media-flow-stage">{children.map((child, i) => {
      const index = offset + i, distance = index - selected;
      return <div className={`media-flow-item ${distance === 0 ? "selected" : ""}`} key={index} aria-hidden={Math.abs(distance) > visibleRadius}
        style={{ transform: `translateX(calc(-50% + ${distance} * var(--flow-spacing, 180px))) translateZ(${-Math.abs(distance) * FLOW_DEPTH_STEP}px) rotateY(${distance === 0 ? 0 : distance > 0 ? -FLOW_TILT_DEG : FLOW_TILT_DEG}deg)`, zIndex: 10 - Math.abs(distance), opacity: Math.abs(distance) > visibleRadius ? 0 : 1 }}
        onContextMenu={e => onItemContextMenu?.(index, e)}
        onClickCapture={e => { if (distance) { e.preventDefault(); e.stopPropagation(); select(index); } }}
><div {...(distance ? { inert: "" } : {})} style={distance ? { pointerEvents: "none" } : undefined}>{child}</div>
        {/* The floor reflection is the artwork alone, flipped and clipped under a plain
            mask-image. A copy of the whole card mirrored its path, title and buttons
            into the navigation strip and doubled every card's DOM; -webkit-box-reflect
            rasterized its gradient mask at full card size and sent it with every
            compositor frame (6-18 MB at 300%, 18 fps in fullscreen). */}
        {reflections?.[i] ? <div className="media-flow-reflection" aria-hidden="true" {...{ inert: "" }}><div>{reflections[i]}</div></div> : null}</div>;
    })}</div>
    <div className="media-flow-navigation"><input className="media-flow-slider" type="range" min={0} max={Math.max(0, count - 1)} step={1} value={selected} disabled={count < 2} aria-label={label} aria-valuetext={`${count ? selected + 1 : 0} / ${count}`} onChange={e => select(Number(e.target.value))} /><span>{count ? selected + 1 : 0} / {count}</span></div>
  </section>;
}
