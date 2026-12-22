import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Disc3 } from "lucide-react";
import { decodeLiveClock, decodeLiveStyle, decodeLiveTrack, type LiveTrackEvent } from "./liveInfo";
import { connectLiveStream, liveStreamUrl } from "./liveStream";
import "../styles/fonts.css";
import "./live-info.css";

// The OBS song card page (/live/nowplaying): cover, title, artist and album of
// what the player plays, like the player's immersive card, sized by the
// browser source. Texts change with the song at once; a cover fades in once
// loaded. Fades out with nothing playing, and when the player is gone. No
// language setting here (the player's is not readable), so the label is English.

/** Until the player's colours arrive. */
const DEFAULT_ACCENT = "#5fd3e6";

/** A cover, shown once it has loaded (a slow image never shows half drawn). */
function Cover({ src }: { src: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <Disc3 />;
  return <img src={src} alt="" referrerPolicy="no-referrer" decoding="async" className={ready ? "ready" : ""}
    onLoad={() => setReady(true)} onError={() => setFailed(true)} />;
}

export default function LiveNowPlaying() {
  const streamUrl = useMemo(() => liveStreamUrl(window.location, "nowplaying"), []);
  const [accent, setAccent] = useState(DEFAULT_ACCENT);
  /** The last song: it stays while the card fades out. */
  const [track, setTrack] = useState<LiveTrackEvent>();
  const [present, setPresent] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [online, setOnline] = useState(false);

  useEffect(() => connectLiveStream(streamUrl, {
    events: {
      style: data => { const next = decodeLiveStyle(data); if (next) setAccent(next); },
      // Shown from the first song this connection tells: a player that has just
      // started has none yet, and the one from before it quit is not playing.
      track: data => {
        const next = decodeLiveTrack(data);
        if (!next) return;
        const song = Boolean(next.key && next.title);
        if (song) setTrack(next);
        setPresent(song);
        setOnline(true);
      },
      clock: data => { const next = decodeLiveClock(data); if (next?.key) setPlaying(next.playing || next.waiting); }
    },
    connected: open => { if (!open) setOnline(false); }
  }), [streamUrl]);

  // The player's own cover path is on its server (in the source build, not this page's).
  const cover = useMemo(() => {
    if (!track?.cover) return undefined;
    try { return new URL(track.cover, streamUrl).toString(); } catch { return undefined; }
  }, [track?.cover, streamUrl]);
  const shown = online && present;
  const details = [track?.artist, track?.album].filter(Boolean).join(" · ");
  return <div className={`live-card ${shown ? "shown" : ""}`} style={{ "--accent": accent } as CSSProperties} aria-hidden="true">
    <div className="live-card-art">
      {cover ? <Cover key={cover} src={cover} /> : track?.pending ? null : <Disc3 />}
    </div>
    <div className="live-card-copy" key={track?.key}>
      <span>{playing ? "NOW PLAYING" : "PAUSED"}</span>
      <b>{track?.title}</b>
      {details ? <small>{details}</small> : null}
    </div>
  </div>;
}
