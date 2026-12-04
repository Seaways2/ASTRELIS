/** The shape of what is loading: a card grid, list rows, or a cover flow (a few cards around a bigger middle one). */
export type LoadingSkeletonLayout = "cards" | "rows" | "flow";

/**
 * Placeholder cards or rows while a list loads (the media centre's index at
 * startup, an online search or playlist), so the page does not claim to be
 * empty. Static shapes; a slow, low-contrast light band passes over them
 * (styles/appearance/library.css) unless motion is reduced or switched off.
 */
export function LoadingSkeleton({ layout, count, label }: { layout: LoadingSkeletonLayout; count: number; label: string }) {
  return <div className={`loading-skeleton loading-skeleton-${layout}`} role="status" aria-busy="true" aria-label={label}>
    {Array.from({ length: count }, (_, index) => <div className="loading-skeleton-item" key={index} aria-hidden="true">
      <i className="loading-skeleton-art" /><i className="loading-skeleton-line" /><i className="loading-skeleton-line short" />
    </div>)}
  </div>;
}
