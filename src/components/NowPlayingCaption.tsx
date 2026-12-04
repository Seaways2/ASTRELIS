import { memo, useEffect, useState } from "react";
import { Disc3 } from "lucide-react";

/** How long the card stays after a track change before it fades out (CSS fades it over 1.2 s). */
export const CAPTION_HOLD_MS = 5000;

/**
 * The "now playing" card for immersive mode and fullscreen, where the player
 * bar is hidden: bottom left, cover, title and artist. It fades in when the
 * track changes (and on entering immersive mode), stays about five seconds and
 * fades out; it also shows while the immersive controls are woken. Only
 * opacity and transform change, it never takes a click, and it re-renders only
 * when the track or its shown state changes.
 */
export const NowPlayingCaption = memo(function NowPlayingCaption({ trackKey, title, artist, cover, wake }: {
  trackKey: string; title?: string; artist?: string; cover?: string; wake: boolean;
}) {
  const [recent, setRecent] = useState("");
  const [failedCover, setFailedCover] = useState("");
  useEffect(() => {
    if (!title) return;
    setRecent(trackKey);
    const timer = window.setTimeout(() => setRecent(""), CAPTION_HOLD_MS);
    return () => clearTimeout(timer);
  }, [trackKey, title]);
  if (!title) return null;
  const shown = wake || recent === trackKey;
  return <div className={`np-caption ${shown ? "shown" : ""}`} role="status" aria-live="polite" aria-hidden={!shown}>
    <div className="np-caption-art">{cover && failedCover !== cover ? <img src={cover} alt="" decoding="async" onError={() => setFailedCover(cover)} /> : <Disc3 />}</div>
    <div className="np-caption-copy">
      <span>NOW PLAYING</span>
      <b title={title}>{title}</b>
      {artist ? <small title={artist}>{artist}</small> : null}
    </div>
  </div>;
});
