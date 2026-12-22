import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { LyricsLines } from "../features/lyrics/LyricsLines";
import { decodeLiveClock, decodeLiveLyrics, decodeLiveStyle, decodeLiveTrack, StreamClock, type LiveLyricsEvent, type LiveTrackEvent } from "./liveInfo";
import { connectLiveStream, liveStreamUrl } from "./liveStream";
import "./live-info.css";

// The OBS lyrics page (/live/lyrics): the current song's synced lyrics on a
// transparent page, the current line in the player's accent. It follows the
// player's playback clock, the same one the player's own lyrics follow, so
// both change line together; a seek or a pause reaches it as it happens.
// Fades out without lyrics, and when the player is gone.

/** Until the player's colours arrive. */
const DEFAULT_ACCENT = "#5fd3e6";

export default function LiveLyrics() {
  const clock = useMemo(() => new StreamClock(), []);
  const [accent, setAccent] = useState(DEFAULT_ACCENT);
  const [track, setTrack] = useState<LiveTrackEvent>();
  const [lyrics, setLyrics] = useState<LiveLyricsEvent>();
  const [hasLines, setHasLines] = useState(false);
  const [online, setOnline] = useState(false);

  useEffect(() => connectLiveStream(liveStreamUrl(window.location, "lyrics"), {
    events: {
      style: data => { const next = decodeLiveStyle(data); if (next) setAccent(next); },
      // Shown from the first song this connection tells: a player that has just
      // started has none yet, and the one from before it quit is not playing.
      track: data => { const next = decodeLiveTrack(data); if (next) { setTrack(next); setOnline(true); } },
      // None ([]): the last ones stay for the fade-out.
      lyrics: data => {
        const next = decodeLiveLyrics(data);
        if (!next) return;
        setHasLines(next.lines.length > 0);
        if (next.lines.length) setLyrics(next);
      },
      clock: data => { const next = decodeLiveClock(data); if (next) clock.set(next); }
    },
    connected: open => {
      if (open) return;
      clock.freeze();
      setOnline(false);
    }
  }), [clock]);

  // The last lyrics stay while the page fades out (the next song's are on
  // their way or it has none, the player is gone), on their own song's clock.
  const songClock = useMemo(() => clock.song(lyrics?.key ?? ""), [clock, lyrics?.key]);
  const shown = online && hasLines && lyrics?.key === track?.key;
  return <div className={`live-lyrics ${shown ? "shown" : ""}`} style={{ "--accent": accent } as CSSProperties} aria-hidden="true">
    {lyrics ? <LyricsLines lines={lyrics.lines} clock={songClock} /> : null}
  </div>;
}
