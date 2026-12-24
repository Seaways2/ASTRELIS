import { useEffect, useMemo, useState } from "react";
import { audioEngine } from "../audio/AudioEngine";
import { useTrackLyrics } from "../features/lyrics/trackLyrics";
import { isLiveCoverUrl, LIVE_OUTPUT_DEFAULT_PORT } from "../live/liveConstants";
import { DARK_THEME_SURFACE, parseColor, readableAccent } from "../utils/color";
import { playbackClock } from "./playbackClock";

// The player's side of live output (docs/notes/LIVE-OUTPUT-PLAN.md 4.4): main's state,
// what the output pages (OBS and Spout) show (scene, song, lyrics, clock, colours), and the
// analysis feed while a visualizer page is connected.

/** While playing, read and send the analysis this often: a timer, not rAF, so a minimized or tray window keeps feeding OBS. */
export const LIVE_FRAME_MS = 16;
/** Paused or stopped the scene eases to rest on its own; a slow feed is enough. */
export const LIVE_IDLE_FRAME_MS = 100;
/** A cover goes to the page at most this large (longest edge, CSS px of a big OBS card at 2x). */
export const LIVE_COVER_EDGE = 640;

const NO_PAGES = { visualizer: 0, lyrics: 0, nowplaying: 0 };
const offline: LiveOutputState = {
  enabled: false, port: LIVE_OUTPUT_DEFAULT_PORT, listening: false, clients: 0, pages: NO_PAGES,
  spout: { visualizer: false, lyrics: false, nowplaying: false },
  senders: { visualizer: { status: "off" }, lyrics: { status: "off" }, nowplaying: { status: "off" } },
  feed: { on: false, pages: NO_PAGES, visualizerShown: false }
};

/** What main outputs and how many pages are connected (the switches are in the settings). */
export function useLiveOutputState(): LiveOutputState {
  const [state, setState] = useState<LiveOutputState>(offline);
  useEffect(() => {
    const api = window.desktop?.liveOutput;
    if (!api) return;
    let alive = true;
    let heard = false;
    const off = api.onState(next => { heard = true; setState(next); });
    void api.state().then(next => { if (alive && next && !heard) setState(next); }).catch(() => undefined);
    return () => { alive = false; off(); };
  }, []);
  return state;
}

/** Whether a visualizer page is connected: it needs the player's analysis. */
export const liveVisualizerFed = (state: LiveOutputState) => state.feed.on && state.feed.pages.visualizer > 0;
/** Whether an output really shows the visualizer (not a Spout sender that fails): the player stops its own. */
export const liveVisualizerShown = (state: LiveOutputState) => state.feed.on && state.feed.visualizerShown;

/**
 * Sends the scene (encodeLiveScene text, "" for none) whenever it changes while
 * an output runs, and the analysis frames while a visualizer page is connected.
 * Nothing is sent with live output off. Only new frames go out (the native
 * host gives one about every 50 ms, a web source up to one per 16 ms).
 */
export function useLiveOutputFeed(state: LiveOutputState, scene: string, tubes: boolean, playing: boolean) {
  useEffect(() => {
    if (state.feed.on && scene) window.desktop?.liveOutput?.pushScene(scene);
  }, [state.feed.on, scene]);

  const sending = liveVisualizerFed(state);
  useEffect(() => {
    const api = window.desktop?.liveOutput;
    if (!sending || !api) return;
    let lastId = Number.NaN;
    const timer = window.setInterval(() => {
      // Read the bins first: AudioEngine analyses on demand, and that moves frameId on.
      const frequency = audioEngine.getFrequencyData();
      const frameId = audioEngine.frameId();
      if (frameId === lastId) return;
      lastId = frameId;
      api.pushFrame({ frequency: frequency.slice(), frameId, meters: audioEngine.meters(tubes) });
    }, playing ? LIVE_FRAME_MS : LIVE_IDLE_FRAME_MS);
    return () => window.clearInterval(timer);
  }, [sending, tubes, playing]);
}

/** The pages' accent: the colour as it reads on the dark theme (the pages are dark), as #rrggbb. */
export function liveAccentOf(accent: string) {
  const rgb = parseColor(readableAccent(accent, DARK_THEME_SURFACE)) ?? parseColor(accent) ?? [56, 212, 232];
  return `#${rgb.map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0")).join("")}`;
}

/** The song the lyrics and song card pages show. */
export interface LiveTrack {
  /** Names what is playing ("" for nothing). */
  key: string;
  title?: string;
  artist?: string;
  album?: string;
  /** The cover as the player shows it (any URL the player loads). */
  cover?: string;
  /** features/lyrics/trackLyrics lyricsKeyOf ("" for none). */
  lyricsKey: string;
}

/**
 * The cover as WebP bytes for main to serve: a local file, a blob or another
 * site the page does not load itself. At most LIVE_COVER_EDGE wide or high (an
 * embedded cover can be a few MB). Rejects when it cannot be read or decoded,
 * as then the player shows none either.
 */
export async function liveCoverBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cover: ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const scale = Math.min(1, LIVE_COVER_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("cover: no canvas");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = await canvas.convertToBlob({ type: "image/webp", quality: .9 });
    return new Uint8Array(await image.arrayBuffer());
  } finally { bitmap.close(); }
}

/**
 * Feeds the lyrics and song card pages while an output runs: the colours, the
 * song (and its cover image when a song card page is connected), the lyrics
 * (only while a lyrics page is connected) and the playback clock. The OBS
 * lyrics follow the same clock as the player's own lyrics.
 */
export function useLiveOutputInfo(state: LiveOutputState, track: LiveTrack, accent: string) {
  const { on, pages } = state.feed;
  const lyricsShown = on && pages.lyrics > 0;
  const cardShown = on && pages.nowplaying > 0;
  const { key, title, artist, album, cover, lyricsKey } = track;
  const coverUrl = isLiveCoverUrl(cover) ? cover : undefined;
  // A cover that could not be read: the card shows its placeholder instead of waiting for it.
  const [failedCover, setFailedCover] = useState<string>();
  const coverPending = Boolean(cover) && !coverUrl && cover !== failedCover;
  // Names this picture to main: songs of one album keep the image already served.
  // Never its URL (may be a local path), and new after a reload of this window.
  const coverId = useMemo(() => cover ? crypto.randomUUID() : undefined, [cover]);

  useEffect(() => {
    if (on) window.desktop?.liveOutput?.pushStyle({ accent });
  }, [on, accent]);

  useEffect(() => {
    if (on) window.desktop?.liveOutput?.pushTrack({ key, title, artist, album, coverUrl, coverPending, coverId });
  }, [on, key, title, artist, album, coverUrl, coverPending, coverId]);

  // The cover image, once per picture while a song card page is connected.
  useEffect(() => {
    if (!cardShown || !coverPending || !cover || !coverId) return;
    let cancelled = false;
    void liveCoverBytes(cover).then(bytes => {
      if (!cancelled) window.desktop?.liveOutput?.pushCover({ id: coverId, bytes });
    }).catch(() => { if (!cancelled) setFailedCover(cover); });
    return () => { cancelled = true; };
  }, [cardShown, coverPending, cover, coverId]);

  // The lyrics: [] for a song without any (videos, the YouTube web player, none found).
  const lines = useTrackLyrics(lyricsShown ? lyricsKey : "");
  useEffect(() => {
    if (!lyricsShown) return;
    if (!lyricsKey) window.desktop?.liveOutput?.pushLyrics({ key, lines: [] });
    else if (lines) window.desktop?.liveOutput?.pushLyrics({ key, lines });
  }, [lyricsShown, key, lyricsKey, lines]);

  // The clock: every new anchor (a report, a seek, a pause, another song), with its wall-clock time.
  const clockShown = lyricsShown || cardShown;
  useEffect(() => {
    if (!clockShown) return;
    const send = () => {
      const anchor = playbackClock.anchor();
      window.desktop?.liveOutput?.pushClock({ key: anchor.key, position: anchor.position, at: anchor.wall, playing: anchor.playing, waiting: anchor.waiting });
    };
    send();
    return playbackClock.subscribe(send);
  }, [clockShown]);
}
