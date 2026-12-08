/**
 * Playlist multi-select, as in Windows Explorer: a click picks one row, Ctrl
 * adds or removes a row, Shift picks the rows from the anchor to the click,
 * Ctrl+Shift adds that range. Pure functions over track ids (no imports, so
 * tests load this file on its own).
 */
export interface PlaylistSelection {
  readonly ids: ReadonlySet<string>;
  /** Where the next Shift range starts: the last row clicked without Shift. */
  readonly anchor?: string;
}

export const EMPTY_SELECTION: PlaylistSelection = { ids: new Set() };

export interface ClickModifiers { ctrl: boolean; shift: boolean }

/** The selection after a click on `clicked`; `order` is the playlist's ids, top to bottom. */
export function clickSelection(previous: PlaylistSelection, order: readonly string[], clicked: string, { ctrl, shift }: ClickModifiers): PlaylistSelection {
  const anchorIndex = shift && previous.anchor !== undefined ? order.indexOf(previous.anchor) : -1;
  const clickedIndex = order.indexOf(clicked);
  if (clickedIndex < 0) return previous;
  if (anchorIndex >= 0) {
    const [from, to] = anchorIndex <= clickedIndex ? [anchorIndex, clickedIndex] : [clickedIndex, anchorIndex];
    const ids = new Set(ctrl ? previous.ids : []);
    for (let index = from; index <= to; index++) ids.add(order[index]);
    // The anchor stays put, so the next Shift-click redraws the range from it.
    return { ids, anchor: previous.anchor };
  }
  if (ctrl) {
    const ids = new Set(previous.ids);
    if (ids.has(clicked)) ids.delete(clicked); else ids.add(clicked);
    return { ids, anchor: clicked };
  }
  return { ids: new Set([clicked]), anchor: clicked };
}

/** Right-click: a selected row keeps the selection, any other row becomes the selection. */
export function contextSelection(previous: PlaylistSelection, clicked: string): PlaylistSelection {
  return previous.ids.has(clicked) ? previous : { ids: new Set([clicked]), anchor: clicked };
}

export function selectAll(order: readonly string[]): PlaylistSelection {
  return { ids: new Set(order), anchor: order[0] };
}

/** Drops ids no longer in the playlist; the same object when nothing changed. */
export function pruneSelection(previous: PlaylistSelection, order: readonly string[]): PlaylistSelection {
  if (!previous.ids.size && previous.anchor === undefined) return previous;
  const present = new Set(order);
  let changed = false;
  const ids = new Set<string>();
  for (const id of previous.ids) {
    if (present.has(id)) ids.add(id); else changed = true;
  }
  const anchor = previous.anchor !== undefined && present.has(previous.anchor) ? previous.anchor : undefined;
  if (!changed && anchor === previous.anchor) return previous;
  return { ids, anchor };
}

/** The selected items in playlist order. */
export function selectedInOrder<T extends { id: string }>(items: readonly T[], selection: PlaylistSelection): T[] {
  return selection.ids.size ? items.filter(item => selection.ids.has(item.id)) : [];
}
