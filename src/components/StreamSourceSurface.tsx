import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Cloud, Grid3X3, Home, List, ListMusic, LoaderCircle, LogOut, Pause, Play, Plus, Search } from "lucide-react";

import { useVirtualLibraryGrid } from "../hooks/useVirtualLibraryGrid";
import { useI18n } from "../i18n";
import { usePlayerStore } from "../stores/playerStore";
import type { Track } from "../types/audio";
import { hasOwnLogin, onlineErrorKey } from "../utils/onlineLogin";
import { appendUnique, loadRemainingPages, nextPageOffset } from "../utils/onlinePaging";
import { trackScrollbarWidth } from "../utils/scrollbarWidth";
import { onlineStreamUrl, onlineTrackFormat, onlineTrackId } from "../utils/onlineTrack";
import { MediaFlow } from "./MediaFlow";
import { NowPlayingBars } from "./NowPlayingBars";
import { OnlineCover, OnlineCoverReflection, OnlinePlaylistCard, OnlineSongTile } from "./OnlineCoverCard";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { OnlineLoginDialog } from "./OnlineLoginDialog";

type View = "search" | "playlists" | "playlist";
/** A playlist's songs as the table or as the media centre's mosaic; remembered per source. */
type TrackLayout = "list" | "mosaic";
const trackLayoutKey = (provider: OnlineProviderId) => `auralis.online.trackLayout.${provider}`;
const storedTrackLayout = (provider: OnlineProviderId): TrackLayout => {
  try { return localStorage.getItem(trackLayoutKey(provider)) === "mosaic" ? "mosaic" : "list"; } catch { return "list"; }
};
/** Cover-flow cards mounted on each side of the selected playlist (MediaFlow shows three). */
const FLOW_RADIUS = 4;
const SEARCH_PAGE = 30;
const PLAYLIST_PAGE = 50;
/** Main refuses offsets past this; a longer playlist shows its first 5000 tracks. */
const MAX_OFFSET = 5000;
const signedOut: OnlineAccount = { loggedIn: false, userId: "", nickname: "", avatarUrl: "" };
/**
 * Marks the result list as scrolled: an open playlist's bar (sticky at its top) then turns to the
 * media centre's stuck-bar glass over the songs under it (workspace-modules.css). An attribute React
 * does not own, so a re-render never drops it; set on every scroll and when a position is restored.
 */
const markScrolled = (list: HTMLElement) => list.toggleAttribute("data-scrolled", list.scrollTop > 0);

/** Each source's page survives switching tabs or pages during this session. */
interface SourceMemory {
  query: string;
  searchedQuery: string;
  songs: OnlineSong[];
  searchHasMore: boolean;
  /** The source's offset for "load more" (see nextPageOffset). */
  searchOffset: number;
  playlists: OnlinePlaylist[];
  view: View;
  selectedPlaylist: OnlinePlaylist | null;
  /** False while the open playlist's pages are still arriving (or one failed). */
  playlistComplete: boolean;
  playlistFocus: number;
  scrollTop: number;
}
const memories = new Map<OnlineProviderId, SourceMemory>();
const memoryFor = (provider: OnlineProviderId) => {
  let memory = memories.get(provider);
  if (!memory) {
    memory = {
      query: "", searchedQuery: "", songs: [], searchHasMore: false, searchOffset: 0, playlists: [], view: "search",
      selectedPlaylist: null, playlistComplete: true, playlistFocus: 0, scrollTop: 0
    };
    memories.set(provider, memory);
  }
  return memory;
};

/**
 * A source whose audio the main process streams into the player (NetEase,
 * the YouTube Music stream source). What it offers follows the provider's capabilities. The class names
 * are still the original .netease-* ones the stylesheet and tests know.
 */
export function StreamSourceSurface({ provider, capabilities, embeddedActions, embeddedSignOut = false, accountVersion = 0 }: {
  provider: OnlineProviderId;
  capabilities: OnlineProviderCapabilitiesView;
  /** For a source signed in through another page (embedded-web): the buttons that sign in there, shown in the account bar
   *  (a function gets whether the source is signed in, so "sign in" can step aside once it is). */
  embeddedActions?: ReactNode | ((signedIn: boolean) => ReactNode);
  /** That page can be signed out from here (the provider implements logout). */
  embeddedSignOut?: boolean;
  /** Bumped by the parent when the account may have changed elsewhere: it is read again. */
  accountVersion?: number;
}) {
  const { t, appName } = useI18n();
  const memory = memoryFor(provider);
  const name = t(`source.${provider}`);
  const enqueueStreamTrack = usePlayerStore(state => state.enqueueStreamTrack);
  const enqueueStreamTracks = usePlayerStore(state => state.enqueueStreamTracks);
  const currentTrackId = usePlayerStore(state => state.tracks[state.currentIndex]?.id || "");
  const playing = usePlayerStore(state => state.playing);
  const setPlaying = usePlayerStore(state => state.setPlaying);
  const resultsRef = useRef<HTMLDivElement>(null);
  const playlistLoad = useRef(0);
  const playlistsLoading = useRef(false);
  const [query, setQuery] = useState(memory.query);
  const [searchedQuery, setSearchedQuery] = useState(memory.searchedQuery);
  const [songs, setSongs] = useState<OnlineSong[]>(memory.songs);
  const [searchHasMore, setSearchHasMore] = useState(memory.searchHasMore);
  const [searchOffset, setSearchOffset] = useState(memory.searchOffset);
  const [playlistComplete, setPlaylistComplete] = useState(memory.playlistComplete);
  const [loading, setLoading] = useState(false);
  /** What is loading into the result list, for its skeleton: a new search, "my playlists" or a playlist's first page. */
  const [pending, setPending] = useState<"search" | "playlists" | "playlist" | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [account, setAccount] = useState<OnlineAccount>(signedOut);
  const [accountLoading, setAccountLoading] = useState(true);
  const [playlists, setPlaylists] = useState<OnlinePlaylist[]>(memory.playlists);
  const [playlistFocus, setPlaylistFocus] = useState(memory.playlistFocus);
  const [view, setView] = useState<View>(memory.view);
  const [selectedPlaylist, setSelectedPlaylist] = useState<OnlinePlaylist | null>(memory.selectedPlaylist);
  const [loginOpen, setLoginOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [playlistAdded, setPlaylistAdded] = useState(false);
  const [selectedSongIds, setSelectedSongIds] = useState<Set<string>>(new Set());
  const [trackLayout, setTrackLayoutState] = useState<TrackLayout>(() => storedTrackLayout(provider));
  const setTrackLayout = (next: TrackLayout) => {
    try { localStorage.setItem(trackLayoutKey(provider), next); } catch { /* Not remembered. */ }
    memory.scrollTop = 0;
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
    setTrackLayoutState(next);
  };
  const errorText = (code: OnlineErrorCode) => t(`source.error.${code}`);
  // A source whose only sign-in is a web page (the YouTube stream source reads
  // the embedded YouTube Music browser's session) has no login gate and no QR
  // dialog; the parent gives it the buttons that open that page (embeddedActions).
  const ownLogin = hasOwnLogin(capabilities.login);
  const embeddedHint = () => t(onlineErrorKey("LOGIN_REQUIRED", provider, false));
  const loginRequiredText = (code: OnlineErrorCode) => t(onlineErrorKey(code, provider, ownLogin));

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 4500);
    return () => window.clearTimeout(timer);
  }, [error]);

  const refreshAccount = () => {
    const sources = window.desktop?.onlineSources;
    if (!sources) { setAccountLoading(false); return; }
    void sources.account(provider).then(result => {
      setAccount(result.ok ? result.account : signedOut);
      setAccountLoading(false);
    }, () => setAccountLoading(false));
  };
  // Read once per source (the page is keyed by provider); the dialog and logout update it afterwards,
  // and the parent asks again after a sign-in or sign-out in the embedded browser.
  useEffect(refreshAccount, [provider, accountVersion]);
  // A playlist still loading pages stops when the page goes away.
  useEffect(() => () => { playlistLoad.current++; }, []);

  useEffect(() => {
    Object.assign(memory, { query, searchedQuery, songs, searchHasMore, searchOffset, playlists, view, selectedPlaylist, playlistComplete, playlistFocus });
  }, [memory, query, searchedQuery, songs, searchHasMore, searchOffset, playlists, view, selectedPlaylist, playlistComplete, playlistFocus]);

  // The list fades out over its last 56px (workspace-modules.css); the scrollbar keeps out of that
  // fade, which needs its width. The list mounts once the account is read and no login gate shows.
  // The fade's mask is on the list's frame, so the width goes there (the list inherits it).
  useEffect(() => {
    const list = resultsRef.current;
    const frame = list?.parentElement;
    return list && frame ? trackScrollbarWidth(list, frame) : undefined;
  }, [accountLoading, account.loggedIn, ownLogin]);

  useLayoutEffect(() => {
    const element = resultsRef.current;
    if (!element) return;
    element.scrollTop = memory.scrollTop;
    markScrolled(element);
  }, [memory, view]);
  // The playlist mosaic restores from the page's scroll memory but never writes it: the list's
  // own onScroll keeps it, and the grid hook's write-back when the mosaic unmounts would undo a
  // reset made in the same commit (searching from a playlist shown as a mosaic opened the
  // results scrolled down; 2.19.0 review).
  const mosaicSession = useMemo(() => ({
    get scrollTop() { return memory.scrollTop; },
    set scrollTop(_value: number) { /* see above */ }
  }), [memory]);

  const logout = async () => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    setLogoutBusy(true); setError("");
    const result = await sources.logout(provider);
    setLogoutBusy(false);
    if (!result.ok) { setError(errorText(result.error)); return; }
    setAccount(signedOut);
    clearSignedInPage();
  };
  /** What was read with the account (playlists, an open playlist, results) goes when it does. */
  const clearSignedInPage = () => {
    playlistLoad.current++;
    memory.scrollTop = 0;
    // A playlist load cut off here never clears `loading` itself (its generation is stale).
    setLoading(false); setPending(null);
    setPlaylists([]); setSongs([]); setSearchHasMore(false); setSearchOffset(0); setSelectedPlaylist(null); setPlaylistComplete(true); setView("search"); setLoginOpen(false);
  };

  const search = async (more = false) => {
    const sources = window.desktop?.onlineSources;
    const text = more ? searchedQuery : query.trim();
    if (!text || !sources) return;
    playlistLoad.current++;
    setLoading(true); setError(""); setLoadingMore(false);
    setPending(more ? null : "search");
    const offset = more ? searchOffset : 0;
    const result = await sources.search(provider, text, { limit: SEARCH_PAGE, offset });
    setLoading(false); setPending(null);
    if (!result.ok) { if (!more) { setSongs([]); setSearchHasMore(false); setSearchOffset(0); } setError(errorText(result.error)); return; }
    if (more) setSongs(current => appendUnique(current, result.page.items));
    else { memory.scrollTop = 0; setSongs(result.page.items); }
    setSearchOffset(nextPageOffset(offset, result.page.items));
    setSearchedQuery(text);
    setSearchHasMore(capabilities.searchPaging && result.page.hasMore && result.page.items.length > 0);
    setSelectedPlaylist(null); setView("search");
  };
  const loadPlaylists = async () => {
    // One load at a time: the account update below flips account.loggedIn,
    // whose effect would otherwise start a second load (and a second walk of
    // the signed-in library) while this one is still running.
    if (playlistsLoading.current) return;
    playlistsLoading.current = true;
    try {
      const sources = window.desktop?.onlineSources;
      let signedIn = account.loggedIn;
      // Signing in happens in another tab, so ask again rather than trust the state read on mount.
      if (sources && !signedIn && !ownLogin) {
        const current = await sources.account(provider).catch(() => null);
        signedIn = Boolean(current?.ok && current.account.loggedIn);
        if (current?.ok && signedIn) setAccount(current.account);
      }
      if (!sources || !signedIn) { setError(loginRequiredText("LOGIN_REQUIRED")); return; }
      playlistLoad.current++;
      setLoading(true); setError(""); setLoadingMore(false); setPending("playlists");
      const result = await sources.playlists(provider);
      setLoading(false); setPending(current => current === "playlists" ? null : current);
      if (!result.ok) { setError(loginRequiredText(result.error)); return; }
      memory.scrollTop = 0;
      setPlaylists(result.playlists); setPlaylistFocus(0); setView("playlists"); setSelectedPlaylist(null);
    } finally {
      playlistsLoading.current = false;
    }
  };
  /** Shows the first page at once and appends the rest as it arrives. */
  const openPlaylist = async (playlist: OnlinePlaylist) => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    const generation = ++playlistLoad.current;
    setLoading(true); setError(""); setSelectedPlaylist(playlist); setPlaylistComplete(false); setPending("playlist");
    const first = await sources.playlistTracks(provider, playlist.id, { limit: PLAYLIST_PAGE, offset: 0 });
    if (generation !== playlistLoad.current) return;
    setLoading(false); setPending(null);
    if (!first.ok) { setError(loginRequiredText(first.error)); return; }
    memory.scrollTop = 0;
    setSongs(first.page.items); setSelectedSongIds(new Set()); setPlaylistAdded(false); setView("playlist");
    setLoadingMore(first.page.hasMore && first.page.items.length > 0);
    const rest = await loadRemainingPages(first.page, offset => sources.playlistTracks(provider, playlist.id, { limit: PLAYLIST_PAGE, offset }), {
      maxOffset: MAX_OFFSET,
      isCurrent: () => generation === playlistLoad.current,
      onPage: items => setSongs(current => appendUnique(current, items))
    });
    if (rest.status === "stale") return;
    setLoadingMore(false);
    // Only a whole list counts as loaded; an interrupted one is reloaded when the page comes back.
    if (rest.status === "failed") setError(loginRequiredText(rest.error));
    else setPlaylistComplete(true);
  };
  // Left while the playlist was still loading (or a page failed): what was
  // kept is only part of it, so load it again rather than show a short list
  // as if it were the whole playlist.
  useEffect(() => {
    if (memory.view === "playlist" && memory.selectedPlaylist && !memory.playlistComplete) void openPlaylist(memory.selectedPlaylist);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount, for the page restored from memory
  }, []);
  const toggleSongSelection = (id: string) => {
    setPlaylistAdded(false);
    setSelectedSongIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setPlaylistAdded(false);
    setSelectedSongIds(current => current.size === songs.length ? new Set() : new Set(songs.map(song => song.id)));
  };
  const toTrack = (song: OnlineSong, url: string, preview?: boolean): Track => ({
    id: onlineTrackId(provider, song.id),
    name: song.name || t("source.unknownTrack"),
    artist: song.artist || t("source.unknownArtist"),
    album: song.album || t("source.unknownAlbum"),
    coverUrl: song.coverUrl || undefined,
    duration: song.duration,
    url,
    format: onlineTrackFormat(provider),
    size: 0,
    onlineSource: preview ? { provider, id: song.id, preview } : { provider, id: song.id }
  });
  const addSelectedSongs = () => {
    const selected = songs.filter(item => selectedSongIds.has(item.id));
    if (!selected.length) return;
    // Resolved when each one plays; main refuses an id the provider does not accept.
    enqueueStreamTracks(selected.map(item => toTrack(item, onlineStreamUrl(provider, item.id))));
    setPlaylistAdded(true);
  };
  const addSong = async (song: OnlineSong, playNow: boolean) => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    if (playNow && currentTrackId === onlineTrackId(provider, song.id)) {
      setPlaying(!playing);
      return;
    }
    setBusyId(song.id); setError("");
    const prepared = await sources.prepare(provider, song.id);
    if (!prepared.ok) {
      setError(t("source.trackError", { name: song.name || t("source.unknownTrack"), error: errorText(prepared.error) }));
      setBusyId(null);
      return;
    }
    await enqueueStreamTrack(toTrack(song, prepared.url, prepared.preview), playNow);
    setBusyId(null);
  };

  useEffect(() => {
    if (account.loggedIn && capabilities.library && !playlists.length) void loadPlaylists();
    // Signed out in the embedded browser (or its cookie went): the page read with that account is cleared.
    else if (!account.loggedIn && !accountLoading && !ownLogin && playlists.length) clearSignedInPage();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- loads playlists once after logging in, not again whenever the list changes
  }, [account.loggedIn, accountLoading]);

  const providerClass = `online-provider-content netease-provider stream-source stream-source-${provider}`;
  const errorBanner = error && <div className="netease-error"><span>{error}</span><button title={t("source.dismiss")} onClick={() => setError("")}>×</button></div>;
  if (accountLoading) return <div className={`${providerClass} netease-login-gate`}><LoaderCircle className="spinning" /><b>{t("source.login.restoring", { name })}</b></div>;
  if (!account.loggedIn && ownLogin) return <div className={`${providerClass} netease-login-gate`}>
    {!loginOpen ? <div className="netease-login-entry">
      <div className="netease-login-mark"><Cloud /></div>
      <span>{t(`source.brand.${provider}`)}</span>
      <h2>{t("source.login.title", { name })}</h2>
      <p>{t("source.login.intro", { app: appName })}</p>
      <button onClick={() => { setError(""); setLoginOpen(true); }}><Cloud />{t("source.login.start", { name })}</button>
      {errorBanner}
    </div> : <OnlineLoginDialog provider={provider} methods={capabilities.login}
      onClose={() => { setLoginOpen(false); refreshAccount(); }}
      onLoggedIn={signedIn => { setAccount(signedIn); setLoginOpen(false); refreshAccount(); }} />}
  </div>;

  const searchAllowed = capabilities.search && (account.loggedIn || !capabilities.searchRequiresLogin);
  // One row above the results: search, then the account and its buttons (not inside a playlist,
  // whose own bar has "back"). The stream note that used to take a row is the search box's hint.
  const accountShown = view !== "playlist" && (account.loggedIn || (!ownLogin && capabilities.library));
  const actions = typeof embeddedActions === "function" ? embeddedActions(account.loggedIn) : embeddedActions;
  const streamNote = `${t("source.status.stream")} · ${t("source.status.handover", { app: appName })}`;
  const searchForm = searchAllowed && <form className="netease-search" title={streamNote} onSubmit={event => { event.preventDefault(); void search(); }}>
    <Search /><input value={query} onChange={event => setQuery(event.target.value)} maxLength={200} placeholder={t("source.search.placeholder", { name })} />
    <button type="submit" disabled={loading || !query.trim()}>{loading ? <LoaderCircle className="spinning" /> : t("source.search.submit")}</button>
  </form>;
  // Inside a playlist the search box moves into the playlist's own bar, so there is one row, not two.
  const playlistOpen = view === "playlist" && Boolean(selectedPlaylist);
  const listArtPixels = rowArtPixels();
  // A search made from inside a playlist keeps the playlist (its bar holds the search box and spinner).
  const skeleton = pending === "playlist" || pending === "playlists" || (pending === "search" && view === "search" && !songs.length);
  return <div className={providerClass}>
    {((searchAllowed && !playlistOpen) || accountShown) && <div className={`netease-user-toolbar stream-source-topbar${accountShown && !account.loggedIn ? " stream-source-embedded-login" : ""}`}>
      {!playlistOpen && searchForm}
      {accountShown && account.loggedIn && <>
        {account.avatarUrl && <img src={account.avatarUrl} alt="" />}
        <b title={account.nickname || undefined}>{account.nickname || t("source.account.fallbackName", { name })}</b>
        {capabilities.library && <button onClick={() => void loadPlaylists()}><ListMusic />{t("source.playlists")}</button>}
        {ownLogin && <button disabled={logoutBusy} onClick={() => void logout()}>{logoutBusy ? <LoaderCircle className="spinning" /> : <LogOut />}{logoutBusy ? t("source.loggingOut") : t("source.logout")}</button>}
        {!ownLogin && embeddedSignOut && <button disabled={logoutBusy} title={t("source.embeddedLogoutHint")} onClick={() => void logout()}>{logoutBusy ? <LoaderCircle className="spinning" /> : <LogOut />}{logoutBusy ? t("source.loggingOut") : t("source.logout")}</button>}
        {actions}
      </>}
      {accountShown && !account.loggedIn && <>
        <b title={embeddedHint()}>{embeddedHint()}</b>
        <button onClick={() => void loadPlaylists()}><ListMusic />{t("source.playlists")}</button>
        {actions}
      </>}
    </div>}
    {errorBanner}
    {/* The fade mask is on this frame, not on the scrolling list: Electron 33 drew the masked scroller
        of a long playlist as a black block, only the fade showing (2.20.35, user's 4K screen). */}
    <div className="netease-results-frame">
    <div className="netease-results" ref={resultsRef} onScroll={event => { memory.scrollTop = event.currentTarget.scrollTop; markScrolled(event.currentTarget); }}>
      {!skeleton && view === "playlists" && playlists.length > 0 && (() => {
        // The media centre's 3D cover flow with square covers; only the cards near the selected one mount.
        const focus = Math.max(0, Math.min(playlistFocus, playlists.length - 1));
        const offset = Math.max(0, focus - FLOW_RADIUS);
        const shown = playlists.slice(offset, focus + FLOW_RADIUS + 1);
        const pixels = flowArtPixels();
        const titleOf = (playlist: OnlinePlaylist) => playlist.name || t("source.untitledPlaylist");
        return <div className="online-flow media-flow-host">
          <MediaFlow navigationKey={`${provider}-playlists`} count={playlists.length} selected={focus} offset={offset} aspect={1} label={t("source.playlists")}
            onSelect={setPlaylistFocus} onActivate={() => { const playlist = playlists[focus]; if (playlist) void openPlaylist(playlist); }}
            reflections={shown.map(playlist => <OnlineCoverReflection key={playlist.id} url={playlist.coverUrl} devicePixels={pixels} title={titleOf(playlist)} />)}>
            {shown.map(playlist => <OnlinePlaylistCard key={playlist.id} playlist={playlist} devicePixels={pixels} title={titleOf(playlist)}
              detail={`${t("source.tracksCount", { count: playlist.trackCount || 0 })}${account.nickname ? ` · ${account.nickname}` : ""}`}
              likedText={t("source.liked")} openLabel={t("source.openPlaylist")} onOpen={() => void openPlaylist(playlist)} />)}
          </MediaFlow>
        </div>;
      })()}
      {view === "playlist" && selectedPlaylist && <div className={`netease-playlist-toolbar${searchForm ? " with-search" : ""}`}>
        <button className="netease-home-button" onClick={() => { playlistLoad.current++; setLoading(false); setLoadingMore(false); setPending(null); setView("playlists"); }}><Home />{t("source.back")}</button>
        <div><b title={selectedPlaylist.name || undefined}>{selectedPlaylist.name || t("source.untitledPlaylist")}</b><span>{t("source.playlistSummary", { count: songs.length, selected: selectedSongIds.size })}{loadingMore ? ` · ${t("source.loadingMore")}` : ""}</span></div>
        {searchForm}
        <div className="netease-selection-actions">
          <div className="online-track-layout" role="group" aria-label={t("source.layout")}>
            <button aria-pressed={trackLayout === "list"} title={t("source.layout.list")} aria-label={t("source.layout.list")} onClick={() => setTrackLayout("list")}><List /></button>
            <button aria-pressed={trackLayout === "mosaic"} title={t("source.layout.mosaic")} aria-label={t("source.layout.mosaic")} onClick={() => setTrackLayout("mosaic")}><Grid3X3 /></button>
          </div>
          <button onClick={toggleSelectAll}><Check />{selectedSongIds.size === songs.length && songs.length ? t("source.selectNone") : t("source.selectAll")}</button>
          <button className={playlistAdded ? "added" : ""} disabled={!selectedSongIds.size} onClick={addSelectedSongs}>{playlistAdded ? <Check /> : <ListMusic />}{playlistAdded ? t("source.added") : t("source.addSelected")}</button>
        </div>
      </div>}
      {/* The open playlist's bar (back, search) stays; only the results give way to the skeleton. */}
      {skeleton ? <LoadingSkeleton layout={pending === "playlists" ? "flow" : pending === "playlist" && trackLayout === "mosaic" ? "cards" : "rows"}
        count={pending === "playlists" ? 5 : 8} label={t("appearanceLibrary.onlineLoading")} /> : <>
      {view === "playlist" && selectedPlaylist && trackLayout === "mosaic" && songs.length > 0 && <OnlineSongMosaic songs={songs} resetKey={`${provider}-${selectedPlaylist.id}`} session={mosaicSession}
        renderTile={song => {
          const active = currentTrackId === onlineTrackId(provider, song.id);
          return <OnlineSongTile song={song} devicePixels={mosaicArtPixels()} title={song.name || t("source.unknownTrack")} artist={song.artist || t("source.unknownArtist")}
            active={active} playing={playing} busy={busyId === song.id} selected={selectedSongIds.has(song.id)}
            labels={{ queue: t("source.queueShort"), play: t("source.playNow"), pause: t("source.pause"), select: t("source.selectTrack") }}
            onPlay={() => void addSong(song, true)} onQueue={() => void addSong(song, false)} onToggle={() => toggleSongSelection(song.id)} />;
        }} />}
      {view !== "playlists" && !(view === "playlist" && trackLayout === "mosaic") && songs.map((song, index) => {
        const active = currentTrackId === onlineTrackId(provider, song.id);
        return <article className={`${active ? "active" : ""} ${view === "playlist" ? "selectable" : ""}`} key={song.id}>
        {view === "playlist" && <label className="netease-song-check" title={t("source.selectTrack")}><input type="checkbox" checked={selectedSongIds.has(song.id)} onChange={() => toggleSongSelection(song.id)} /><span /></label>}
        <span className="netease-index">{active ? <NowPlayingBars state={playing ? "playing" : "paused"} /> : String(index + 1).padStart(2, "0")}</span>
        <div className="netease-cover">{song.coverUrl ? <OnlineCover url={song.coverUrl} devicePixels={listArtPixels} title={song.name || ""} fallback={<Cloud />} /> : <Cloud />}</div>
        <div className="netease-song"><b>{song.name || t("source.unknownTrack")}</b><span>{song.artist || t("source.unknownArtist")}</span><small>{active ? `${playing ? t("source.nowPlaying") : t("source.paused")} · ` : ""}{song.album || t("source.unknownAlbum")}</small></div>
        <time>{formatDuration(song.duration)}</time>
        <button disabled={busyId === song.id} title={t("source.addToQueue")} onClick={() => void addSong(song, false)}><Plus /></button>
        {view !== "playlist" && <button className="netease-play" disabled={busyId === song.id} title={active && playing ? t("source.pause") : t("source.playNow")} onClick={() => void addSong(song, true)}>{busyId === song.id ? <LoaderCircle className="spinning" /> : active && playing ? <Pause /> : <Play />}</button>}
      </article>;})}
      {view === "search" && searchHasMore && songs.length > 0 && searchOffset <= MAX_OFFSET && <button className="stream-source-more" disabled={loading} onClick={() => void search(true)}>{loading ? <LoaderCircle className="spinning" /> : t("source.search.more")}</button>}
      {!loading && view !== "playlists" && !songs.length && !error && <div className="netease-empty"><Cloud /><b>{t("source.search.emptyTitle", { name })}</b><span>{t("source.search.empty")}</span></div>}
      {!loading && view === "playlists" && !playlists.length && !error && <div className="netease-empty"><ListMusic /><b>{t("appearanceLibrary.playlistsEmpty")}</b><span>{t("appearanceLibrary.playlistsEmptyHint", { name })}</span></div>}
      </>}
    </div>
    </div>
  </div>;
}

/** Device pixels for a list row's cover (46 CSS px, .netease-cover): a thumbnail, not the original artwork. */
const rowArtPixels = () => Math.round(46 * (window.devicePixelRatio || 1));
/** Device pixels for a cover-flow cover: MediaFlow cards are at most 660 CSS px tall. */
const flowArtPixels = () => Math.round(Math.min(560, window.innerHeight * .55) * (window.devicePixelRatio || 1));
/** Device pixels for a mosaic tile: most tiles are one or two cells of a board about as wide as the page. */
const mosaicArtPixels = () => Math.round(Math.min(480, window.innerWidth / 4) * (window.devicePixelRatio || 1));

/**
 * A playlist's songs as the media centre's mosaic: boards of ten tiles in
 * virtual rows (useVirtualLibraryGrid), scrolling inside the result list.
 */
function OnlineSongMosaic({ songs, resetKey, session, renderTile }: { songs: OnlineSong[]; resetKey: string; session: { scrollTop: number }; renderTile(song: OnlineSong): ReactNode }) {
  const virtual = useVirtualLibraryGrid(songs.length, "mosaic", resetKey, session, false, ".netease-results");
  const shown = songs.slice(virtual.offset, virtual.offset + virtual.limit);
  const rows: { row: number; top: number; songs: OnlineSong[] }[] = [];
  for (let index = 0; index < shown.length; index += virtual.columns) {
    const row = Math.floor((virtual.offset + index) / virtual.columns);
    rows.push({ row, top: row * (virtual.rowHeight + virtual.gap), songs: shown.slice(index, index + virtual.columns) });
  }
  return <div className="library-grid advanced virtualized library-view-mosaic online-song-mosaic">
    <div className="library-virtual-body" ref={virtual.containerRef} style={{ height: virtual.totalHeight }}>
      {rows.map(row => <div className="library-virtual-row library-mosaic-row" key={row.row} style={{ top: row.top, height: virtual.rowHeight, gap: virtual.gap }}>
        <div className="library-mosaic-board">{row.songs.map((song, index) => <div className={`library-mosaic-tile mosaic-slot-${index + 1}`} key={song.id}>{renderTile(song)}</div>)}</div>
      </div>)}
    </div>
  </div>;
}

/** What the page needs from a provider's capabilities (OnlineProviderInfo["capabilities"]). */
type OnlineProviderCapabilitiesView = OnlineProviderInfo["capabilities"];

const formatDuration = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return "--:--";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
};
