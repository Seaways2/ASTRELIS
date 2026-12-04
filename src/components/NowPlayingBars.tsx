import { memo } from "react";
import { usePlayerStore } from "../stores/playerStore";
import { useI18n } from "../i18n";

export type NowPlayingState = "playing" | "paused";

/**
 * The shared "now playing" mark: three thin bars that rise and fall softly
 * while the entry plays and stand still, dimmed, while it is paused.
 *
 * Motion is a CSS animation of transform alone (styles/appearance/nowplaying.css),
 * so it runs on the compositor and never re-renders React. Where the glass
 * reflection follows the music, the bars' reach follows the same stepped
 * --fx-reflection-gain the shell already carries. With reduced motion, the
 * app's animations switch off or ECO, the bars stand still at fixed heights.
 */
export function NowPlayingBars({ state, className = "" }: { state: NowPlayingState; className?: string }) {
  const { t } = useI18n();
  const label = t(state === "playing" ? "nowplaying.bars.playing" : "nowplaying.bars.paused");
  return <i className={`now-playing-bars ${state} ${className}`} role="img" aria-label={label} title={label}><i /><i /><i /></i>;
}

/**
 * The mark for one track id, for lists that do not know the current entry
 * (media-centre cards). Each mark watches only whether its own track is the
 * current one, so a track change re-renders the one or two marks involved,
 * never the grid around them.
 */
export const NowPlayingMark = memo(function NowPlayingMark({ trackId, className }: { trackId: string; className?: string }) {
  const state = usePlayerStore(store => {
    const current = store.tracks[store.currentIndex];
    return current && current.id === trackId ? (store.playing ? "playing" : "paused") : null;
  });
  return state ? <NowPlayingBars state={state} className={className} /> : null;
});
