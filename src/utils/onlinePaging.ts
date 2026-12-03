/**
 * Paging for stream-source pages (search "load more", playlists loaded page
 * by page). No React and no imports, so the renderer tests run it directly.
 */

export interface PageOf<T> { items: T[]; offset: number; hasMore: boolean }
export type PageReply<T, E> = { ok: true; page: PageOf<T> } | { ok: false; error: E };

/** Appends the items whose id is not shown yet. */
export const appendUnique = <T extends { id: string }>(current: T[], next: T[]): T[] => {
  const seen = new Set(current.map(item => item.id));
  return [...current, ...next.filter(item => !seen.has(item.id))];
};

/**
 * Where the next page starts: after what the source returned, not after what
 * is shown. Repeated ids are dropped from the list, so its length can fall
 * behind and would ask for the same page again and again.
 */
export const nextPageOffset = (requestedOffset: number, items: readonly unknown[]) => requestedOffset + items.length;

export type RemainingPages<E> = { status: "complete" } | { status: "stale" } | { status: "failed"; error: E };

/**
 * Fetches the pages after `first` one at a time until the source has no
 * more or `maxOffset` is passed (complete), a page fails (failed), or
 * `isCurrent` turns false because the user opened something else or left the
 * page (stale; nothing more is reported).
 */
export async function loadRemainingPages<T, E>(
  first: PageOf<T>,
  fetchPage: (offset: number) => Promise<PageReply<T, E>>,
  options: { maxOffset: number; isCurrent(): boolean; onPage(items: T[]): void }
): Promise<RemainingPages<E>> {
  let offset = nextPageOffset(first.offset, first.items);
  let more = first.hasMore && first.items.length > 0;
  while (more && offset <= options.maxOffset) {
    const next = await fetchPage(offset);
    if (!options.isCurrent()) return { status: "stale" };
    if (!next.ok) return { status: "failed", error: next.error };
    if (!next.page.items.length) break;
    options.onPage(next.page.items);
    offset = nextPageOffset(offset, next.page.items);
    more = next.page.hasMore;
  }
  return { status: "complete" };
}
