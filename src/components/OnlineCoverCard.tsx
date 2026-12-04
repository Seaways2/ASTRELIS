import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Heart, ListMusic, LoaderCircle, Pause, Play } from "lucide-react";

import { loadCorsBitmap, readableCoverUrl, useFaceObjectPosition } from "../utils/faceFraming";
import { placeholderHue, sizedArtworkUrl } from "../utils/onlineArtwork";
import { NowPlayingBars } from "./NowPlayingBars";
import "./OnlineCovers.css";

/**
 * An online cover: a plain lazy <img> straight from the platform's CDN, sent
 * without a referrer and asked for near its shown size. Without artwork (or
 * when the image fails) a coloured placeholder carries the title, so a big
 * empty square does not look broken. Covers are never auto-cropped: the
 * media centre's DVD crop is for local video sleeves.
 */
export function OnlineCover({ url, devicePixels, title, fallback, faceFocus = false }: { url?: string; devicePixels: number; title: string; fallback: ReactNode; faceFocus?: boolean }) {
  const sized = sizedArtworkUrl(url, devicePixels);
  const [failed, setFailed] = useState<readonly string[]>([]);
  // The size parameters were not checked on every image host: a resized
  // address the CDN refuses falls back once to the address as given (sized is
  // "" unless url is https, so the fallback is https too).
  const source = [sized, sized && url !== sized ? url ?? "" : ""].find(candidate => candidate && !failed.includes(candidate)) ?? "";
  const image = useRef<HTMLImageElement>(null);
  // A cropped cover (the mosaic) keeps its faces in view. Only covers whose CDN
  // allows reading the pixels; the analysis reads its own CORS copy of the
  // same address, so the shown <img> never depends on CORS.
  const readable = faceFocus && Boolean(source) && readableCoverUrl(source);
  const facePosition = useFaceObjectPosition(image, readable ? source : undefined, readable, () => loadCorsBitmap(source), source);
  // The card or tile shows the title itself; the placeholder is its colour and an icon.
  if (!source) return <div className="online-cover-placeholder" style={{ "--placeholder-hue": placeholderHue(title) } as CSSProperties}>{fallback}</div>;
  return <img ref={image} className="online-cover-image" src={source} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false}
    style={facePosition ? { objectPosition: facePosition } : undefined} onError={() => setFailed(current => current.includes(source) ? current : [...current, source])} />;
}

/** One playlist in the 3D cover flow (MediaFlow): the media centre's card layout with a square cover. */
export function OnlinePlaylistCard({ playlist, devicePixels, title, detail, likedText, openLabel, onOpen }: {
  playlist: OnlinePlaylist; devicePixels: number; title: string; detail: string; likedText: string; openLabel: string; onOpen(): void;
}) {
  return <div className="library-entry online-cover-entry" onClick={onOpen}>
    <div className="library-entry-media online-cover-media">
      <OnlineCover url={playlist.coverUrl} devicePixels={devicePixels} title={title} fallback={playlist.liked ? <Heart /> : <ListMusic />} />
      {playlist.liked && <span className="library-folder-badge online-liked-badge"><Heart /><span>{likedText}</span></span>}
    </div>
    <b className="library-entry-title" title={title}>{title}</b>
    <small className="library-entry-primary">{detail}</small>
    <div className="library-entry-actions"><button type="button" className="queue-track-action" onClick={event => { event.stopPropagation(); onOpen(); }}>{openLabel}</button></div>
  </div>;
}

/** The artwork alone, mirrored under a cover-flow card (MediaFlow reflections). */
export function OnlineCoverReflection({ url, devicePixels, title }: { url?: string; devicePixels: number; title: string }) {
  return <div className="library-entry-media online-cover-media"><OnlineCover url={url} devicePixels={devicePixels} title={title} fallback={null} /></div>;
}

/**
 * One song in the mosaic: double-click or Enter plays it, the box selects it,
 * "+ Queue" (top left) queues it. The play button is big, in the middle of
 * the cover, and shows on hover (always while the song loads).
 */
export function OnlineSongTile({ song, devicePixels, title, artist, active, playing, busy, selected, labels, onPlay, onQueue, onToggle }: {
  song: OnlineSong; devicePixels: number; title: string; artist: string; active: boolean; playing: boolean; busy: boolean; selected: boolean;
  labels: { queue: string; play: string; pause: string; select: string };
  onPlay(): void; onQueue(): void; onToggle(): void;
}) {
  return <div className={`library-entry library-track-entry online-song-tile ${active ? "active" : ""} ${selected ? "selected-favorite" : ""}`}
    role="button" tabIndex={0} onDoubleClick={onPlay} onKeyDown={event => { if (event.key === "Enter" && event.target === event.currentTarget) onPlay(); }}>
    <div className="library-entry-media online-cover-media">
      <OnlineCover url={song.coverUrl} devicePixels={devicePixels} title={title} fallback={<ListMusic />} faceFocus />
      {active && <NowPlayingBars state={playing ? "playing" : "paused"} className="now-playing-mark" />}
      <label className="favorite-select-action online-tile-select" title={labels.select} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        <input type="checkbox" checked={selected} onChange={onToggle} />
      </label>
    </div>
    <b className="library-entry-title" title={title}>{title}</b>
    <small className="library-entry-primary">{artist}</small>
    <div className="library-entry-actions">
      <button type="button" className="queue-track-action" disabled={busy} onClick={event => { event.stopPropagation(); onQueue(); }} onDoubleClick={event => event.stopPropagation()}>+ {labels.queue}</button>
    </div>
    <button type="button" className={`online-tile-play ${busy ? "busy" : ""}`} disabled={busy} title={active && playing ? labels.pause : labels.play} aria-label={active && playing ? labels.pause : labels.play}
      onClick={event => { event.stopPropagation(); onPlay(); }} onDoubleClick={event => event.stopPropagation()}>
      {busy ? <LoaderCircle className="spinning" /> : active && playing ? <Pause className="online-tile-play-glyph" /> : <Play className="online-tile-play-glyph online-tile-play-triangle" />}
    </button>
  </div>;
}
