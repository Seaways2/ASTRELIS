import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Cloud, Globe, Home, LoaderCircle, LogIn, Radio, RefreshCw, ShieldCheck, X } from "lucide-react";

import { useI18n } from "../i18n";
import { usePlayerStore } from "../stores/playerStore";
import { browserBoundsAroundOverlay, type OverlayRect } from "../utils/browserOverlayBounds";
import { consentFor, onlineTabsOf as tabsOf } from "../utils/onlineTabs";
import { StreamSourceSurface } from "./StreamSourceSurface";

const initialState: BrowserState = {
  url: "https://music.youtube.com/",
  title: "YouTube Music",
  loading: true,
  canGoBack: false,
  canGoForward: false
};

// What main answers for an address-bar entry.
type NavigateResult = { ok: boolean; external?: "opened" | "throttled"; error?: string };
type AddressHint = "external" | "throttled" | "invalid";
// Only YouTube and Google sign-in open in the view; main hands other sites
// to the system browser, and the address bar says so for a few seconds.
// Words that are not an address search YouTube Music.
const addressHints: Record<"zh-CN" | "en-US" | "ja-JP", Record<AddressHint, string>> = {
  "zh-CN": {
    external: "该网址已在系统浏览器中打开：这里只显示 YouTube 页面",
    throttled: "打开得太频繁了，请稍后再试",
    invalid: "这不是有效的网址"
  },
  "en-US": {
    external: "Opened in your system browser: this view only shows YouTube pages",
    throttled: "Too many links at once; try again in a moment",
    invalid: "This is not a valid web address"
  },
  "ja-JP": {
    external: "システムのブラウザーで開きました（ここでは YouTube のページのみ表示します）",
    throttled: "短時間に開きすぎています。少し待ってからもう一度お試しください",
    invalid: "有効な Web アドレスではありません"
  }
};
const addressHintText = (language: string, hint: AddressHint) =>
  (addressHints[language as keyof typeof addressHints] ?? addressHints["en-US"])[hint];

// Sources whose consent dialog names their own risks (source.enableRisk.<id>); the rest use the shared text.
const SOURCE_RISK_TEXT: ReadonlySet<OnlineProviderId> = new Set(["youtube-stream", "qq", "kugou"]);

// The last tab shown ("youtube" is the YouTube Music tab, whichever mode).
const PROVIDER_STORAGE_KEY = "auralis.online.provider";
const ONLINE_TAB_EVENT = "auralis:online-tab";
const storedProvider = localStorage.getItem(PROVIDER_STORAGE_KEY);
const onlineUiMemory: { provider: OnlineProviderId; providers: OnlineProviderInfo[] | null } = {
  provider: storedProvider === "netease" || storedProvider === "qq" || storedProvider === "kugou" ? storedProvider : "youtube",
  providers: null
};
// The player bar's "open YouTube" asks for the YouTube Music tab (it may be asked before this page mounts).
window.addEventListener(ONLINE_TAB_EVENT, event => {
  if ((event as CustomEvent<unknown>).detail === "youtube") onlineUiMemory.provider = "youtube";
});

/**
 * One tab per source the main process registers (source:list), in its order,
 * the two YouTube sources as one. A switched-off source asks for consent
 * before it is turned on.
 */
export function OnlineBrowser() {
  const { t } = useI18n();
  const [provider, setProviderState] = useState<OnlineProviderId>(onlineUiMemory.provider);
  const [providers, setProviders] = useState<OnlineProviderInfo[] | null>(onlineUiMemory.providers);
  const [consent, setConsent] = useState<OnlineProviderId | null>(null);
  const [consentError, setConsentError] = useState("");
  const setYoutubeWebMode = usePlayerStore(state => state.setYoutubeWebMode);
  const setProvider = (next: OnlineProviderId) => {
    onlineUiMemory.provider = next;
    localStorage.setItem(PROVIDER_STORAGE_KEY, next);
    setProviderState(next);
  };
  useEffect(() => {
    const show = (event: Event) => { if ((event as CustomEvent<unknown>).detail === "youtube") setProvider("youtube"); };
    window.addEventListener(ONLINE_TAB_EVENT, show);
    return () => window.removeEventListener(ONLINE_TAB_EVENT, show);
  }, []);
  useEffect(() => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    let active = true;
    void sources.list().then(result => {
      if (!active || !result.ok) return;
      onlineUiMemory.providers = result.providers;
      setProviders(result.providers);
      // A remembered tab that is gone or off falls back to the first one that is on.
      const tabs = tabsOf(result.providers);
      const current = tabs.find(item => item.id === onlineUiMemory.provider);
      if (!current?.enabled) {
        const fallback = tabs.find(item => item.enabled);
        if (fallback) setProvider(fallback.id);
        // Every source is off: ask about the remembered one instead of an endless spinner.
        else if (tabs.length) setConsent(consentFor((current ?? tabs[0]).id));
      }
    }, () => undefined);
    return () => { active = false; };
  }, []);
  const enable = async (id: OnlineProviderId) => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    setConsentError("");
    const result = await sources.setEnabled(id, true);
    if (!result.ok) { setConsentError(t(`source.error.${result.error}`)); return; }
    const next = (providers ?? []).map(item => item.id === id ? { ...item, enabled: true } : item);
    onlineUiMemory.providers = next;
    setProviders(next);
    setConsent(null);
    // Turning the stream source on is choosing it: the YouTube tab opens in stream
    // mode, and the web player (if it was open) closes and stops.
    if (id === "youtube-stream") { window.desktop?.browser.destroy(); setYoutubeWebMode(false); }
    setProvider(id === "youtube-stream" ? "youtube" : id);
  };
  // A tab that is on closes an open consent dialog (for another source) and shows that tab.
  const pickTab = (item: { id: OnlineProviderId; enabled: boolean }) => {
    setConsentError("");
    if (!item.enabled) { setConsent(consentFor(item.id)); return; }
    setConsent(null);
    setProvider(item.id);
  };
  const tabs = tabsOf(providers ?? []);
  const tab = tabs.find(item => item.id === provider);
  // The highlighted tab is the one on screen: the source a consent dialog asks about, else the current tab.
  const shownTab = consent ? (consent === "youtube-stream" ? "youtube" : consent) : provider;
  const info = providers?.find(item => item.id === provider);
  // Nothing mounts until the list says the source is on: the YouTube tab's
  // first browser.show would otherwise create and load the embedded page of
  // switched-off sources (main refuses that too).
  const surface = provider === "youtube" && tab?.enabled ? <YouTubeMusicTab providers={providers ?? []} onTryStream={() => setConsent("youtube-stream")} />
    : info?.enabled && info.capabilities.playback === "stream" ? <StreamSourceSurface key={provider} provider={provider} capabilities={info.capabilities} />
      : <div className="online-provider-content netease-provider netease-login-gate"><LoaderCircle className="spinning" /></div>;
  return <div className="online-browser online-multi workspace-online">
    <div className="online-provider-tabs" role="tablist">
      {tabs.map(item => <button key={item.id} role="tab" aria-selected={shownTab === item.id}
        className={`${shownTab === item.id ? "active" : ""} ${item.enabled ? "" : "disabled"}`}
        title={item.enabled ? undefined : t("source.disabled")}
        onClick={() => pickTab(item)}>
        {item.id === "youtube" ? <span>YT</span> : <Cloud />}{t(`source.${item.id}`)}{item.stream && <i>ALPHA</i>}
      </button>)}
    </div>
    {consent ? <div className="online-provider-content netease-provider netease-login-gate">
      <div className="netease-login-entry stream-source-consent" role="dialog" aria-label={t("source.enableTitle", { name: t(`source.${consent}`) })}>
        <div className="netease-login-mark"><ShieldCheck /></div>
        <span>{t("source.unofficialBadge")}</span>
        <h2>{t("source.enableTitle", { name: t(`source.${consent}`) })}</h2>
        <p>{t(SOURCE_RISK_TEXT.has(consent) ? `source.enableRisk.${consent}` : "source.enableRisk", { name: t(`source.${consent}`) })}</p>
        <button onClick={() => void enable(consent)}>{t("source.enableConfirm")}</button>
        <button className="stream-source-consent-cancel" onClick={() => { setConsent(null); setConsentError(""); }}>{t("source.enableCancel")}</button>
        {consentError && <div className="netease-error"><span>{consentError}</span></div>}
      </div>
    </div> : surface}
  </div>;
}

/**
 * The YouTube Music tab. With the stream source on it is that source's page
 * (search, my playlists, the app's own player); "Sign in to Google" shows
 * the embedded browser over it for the sign-in only. The web player stays
 * one click away for what the stream cannot do (videos, radio, Premium).
 * With the stream source off the tab is the web player, with a way to try
 * the stream.
 */
function YouTubeMusicTab({ providers, onTryStream }: { providers: OnlineProviderInfo[]; onTryStream: () => void }) {
  const { t } = useI18n();
  const webMode = usePlayerStore(state => state.youtubeWebMode);
  const setWebMode = usePlayerStore(state => state.setYoutubeWebMode);
  const stream = providers.find(item => item.id === "youtube-stream");
  const streamOn = Boolean(stream?.enabled);
  const [signingIn, setSigningIn] = useState(false);
  const [accountVersion, setAccountVersion] = useState(0);
  const signingInRef = useRef(false);
  signingInRef.current = signingIn;
  // The cookie came or went (a sign-out, or YouTube ended the sign-in): the page reads the account again.
  // Not halfway through a sign-in: the cookie is set before Google's redirects are done.
  useEffect(() => window.desktop?.browser.onAccountChanged(() => {
    if (!signingInRef.current) setAccountVersion(value => value + 1);
  }), []);
  const endSignIn = useCallback(() => {
    // The view goes: an open YouTube page keeps rotating the cookies the stream source sends.
    window.desktop?.browser.destroy();
    setSigningIn(false);
    setAccountVersion(value => value + 1);
  }, []);
  const toWeb = () => { setSigningIn(false); setWebMode(true); };
  const toStream = () => {
    // The web player closes (and stops) at once; the stream source plays from here on.
    window.desktop?.browser.destroy();
    setWebMode(false);
  };
  // With the stream source off the tab is the web player, and the player bar
  // must follow it: the mode says so (turning the stream on sets it back).
  useEffect(() => { if (!streamOn && !webMode) setWebMode(true); }, [streamOn, webMode, setWebMode]);

  if (!streamOn || webMode) {
    const action = streamOn
      ? <button className="youtube-mode-switch" onClick={toStream}><Radio />{t("source.youtube.streamMode")}</button>
      : <button className="youtube-mode-switch" onClick={onTryStream}><Radio />{t("source.youtube.tryStream")}</button>;
    return <YouTubeSurface modeAction={action} />;
  }
  // Signed in, the sign-in button steps aside (sign out first to change account).
  const actions = (signedIn: boolean) => <>
    {!signingIn && !signedIn && <button onClick={() => setSigningIn(true)}><LogIn />{t("source.youtube.signIn")}</button>}
    <button className="youtube-mode-switch" title={t("source.youtube.webModeHint")} onClick={toWeb}><Globe />{t("source.youtube.webMode")}</button>
  </>;
  return <div className="youtube-music-tab">
    <StreamSourceSurface key="youtube-stream" provider="youtube-stream" capabilities={stream!.capabilities}
      embeddedActions={actions} embeddedSignOut accountVersion={accountVersion} />
    {signingIn && <YouTubeSignIn onDone={endSignIn} onClose={endSignIn} />}
  </div>;
}

/**
 * Google sign-in in the embedded view, laid over the stream page. Main mutes
 * the view and drops its playback reports while it is open for this. It
 * closes when main says the page is back on music.youtube.com with the
 * sign-in cookie and the stream source agrees that it is signed in.
 */
function YouTubeSignIn({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<BrowserState>(initialState);
  useEmbeddedBrowserView(surfaceRef, "login", setState);
  // Closed in any way (done, Close, web mode, or leaving the page halfway): the
  // sign-in view goes, so no hidden YouTube page stays open rotating the cookies.
  useEffect(() => () => window.desktop?.browser.destroy(), []);
  useEffect(() => {
    // Main may report the sign-in more than once; one check at a time, and none after the overlay is gone.
    let active = true;
    let checking = false;
    const off = window.desktop?.browser.onSignedIn(() => {
      const sources = window.desktop?.onlineSources;
      if (checking || !sources) return;
      checking = true;
      void sources.account("youtube-stream").then(result => {
        if (active && result.ok && result.account.loggedIn) onDone();
      }, () => undefined).finally(() => { checking = false; });
    });
    return () => { active = false; off?.(); };
  }, [onDone]);
  return <div className="youtube-sign-in" role="dialog" aria-label={t("source.youtube.signInTitle")}>
    <div className="browser-toolbar youtube-sign-in-bar">
      <div className="browser-nav">
        <button disabled={!state.canGoBack} onClick={() => window.desktop?.browser.back()} title={t("online.back")}><ArrowLeft /></button>
        <button onClick={() => window.desktop?.browser.reload()} title={t("common.refresh")}><RefreshCw className={state.loading ? "spinning" : ""} /></button>
      </div>
      <div className="youtube-sign-in-title"><ShieldCheck /><b>{t("source.youtube.signInTitle")}</b><span>{t("source.youtube.signInHelp")}</span></div>
      <button className="youtube-sign-in-close" onClick={onClose}><X />{t("source.youtube.close")}</button>
    </div>
    <div className="browser-surface" ref={surfaceRef}><div><LoaderCircle className="spinning" /><span>{t("online.initializing")}</span></div></div>
  </div>;
}

/**
 * Keeps the embedded view on top of `surfaceRef`: shown on mount (for the
 * web player or for sign-in), following resizes and the channel-strip
 * overlay, hidden on unmount.
 */
function useEmbeddedBrowserView(surfaceRef: RefObject<HTMLDivElement | null>, mode: "web" | "login", onState: (state: BrowserState) => void) {
  const stateListener = useRef(onState);
  stateListener.current = onState;
  useEffect(() => {
    const surface = surfaceRef.current;
    const browser = window.desktop?.browser;
    if (!surface || !browser) return;
    const show = (bounds: BrowserBounds) => mode === "login" ? browser.showLogin(bounds) : browser.show(bounds);
    let overlayBounds: OverlayRect | null = null;
    const bounds = () => {
      const rect = surface.getBoundingClientRect();
      return {
        x: Math.round(rect.left), y: Math.round(rect.top),
        width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height))
      };
    };
    let frame = 0;
    let secondFrame = 0;
    const updateBounds = () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(secondFrame);
      frame = requestAnimationFrame(() => {
        // A second frame is intentional: CSS grid/media-query layout can settle
        // one frame after BrowserWindow's resize event on mixed-DPI displays.
        secondFrame = requestAnimationFrame(() => {
          const visibleBounds = overlayBounds ? browserBoundsAroundOverlay(bounds(), overlayBounds) : bounds();
          if (visibleBounds) show(visibleBounds);
          else browser.hide();
        });
      });
    };
    const handleNativeOverlay = (event: Event) => {
      const detail = (event as CustomEvent<boolean | { open: boolean; bounds?: OverlayRect }>).detail;
      if (typeof detail === "boolean") {
        overlayBounds = null;
        if (detail) browser.hide();
        else show(bounds());
        return;
      }
      overlayBounds = detail.open && detail.bounds ? detail.bounds : null;
      const visibleBounds = overlayBounds ? browserBoundsAroundOverlay(bounds(), overlayBounds) : bounds();
      if (visibleBounds) show(visibleBounds);
      else browser.hide();
    };
    const observer = new ResizeObserver(updateBounds);
    observer.observe(surface);
    show(bounds());
    const removeStateListener = browser.onState(next => stateListener.current(next));
    const removeBoundsSyncListener = browser.onBoundsSync(updateBounds);
    window.addEventListener("resize", updateBounds);
    document.addEventListener("transitionend", updateBounds);
    window.addEventListener("auralis:native-overlay-block", handleNativeOverlay);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(secondFrame);
      removeStateListener();
      removeBoundsSyncListener();
      window.removeEventListener("resize", updateBounds);
      document.removeEventListener("transitionend", updateBounds);
      window.removeEventListener("auralis:native-overlay-block", handleNativeOverlay);
      browser.hide();
    };
  }, [surfaceRef, mode]);
}

function YouTubeSurface({ modeAction }: { modeAction?: ReactNode }) {
  const { t, resolvedLanguage } = useI18n();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState(initialState);
  const [address, setAddress] = useState(initialState.url);
  const [addressHint, setAddressHint] = useState<AddressHint | null>(null);
  useEffect(() => {
    if (!addressHint) return;
    const timer = window.setTimeout(() => setAddressHint(null), 4500);
    return () => window.clearTimeout(timer);
  }, [addressHint]);
  const navigate = async () => {
    const browser = window.desktop?.browser;
    if (!browser || !address.trim()) return;
    setAddressHint(null);
    const result: NavigateResult | undefined = await Promise.resolve(browser.navigate(address)).catch(() => undefined);
    if (!result) return;
    if (!result.ok) { if (result.error === "ONLINE_ADDRESS_INVALID") setAddressHint("invalid"); return; }
    if (!result.external) return;
    // The view stays where it was, so the address bar shows that page again.
    setAddress(state.url);
    setAddressHint(result.external === "opened" ? "external" : "throttled");
  };
  useEmbeddedBrowserView(surfaceRef, "web", next => {
    setState(next);
    if (next.url) setAddress(next.url);
  });

  return <div className="online-provider-content youtube-provider">
    <div className={`browser-toolbar ${modeAction ? "with-mode" : ""}`}>
      <div className="browser-nav">
        <button disabled={!state.canGoBack} onClick={() => window.desktop?.browser.back()} title={t("online.back")}><ArrowLeft /></button>
        <button disabled={!state.canGoForward} onClick={() => window.desktop?.browser.forward()} title={t("online.forward")}><ArrowRight /></button>
        <button onClick={() => window.desktop?.browser.reload()} title={t("common.refresh")}><RefreshCw className={state.loading ? "spinning" : ""} /></button>
        <button onClick={() => window.desktop?.browser.home()} title={t("online.home")}><Home /></button>
      </div>
      <form onSubmit={event => { event.preventDefault(); void navigate(); }}>
        <ShieldCheck /><input aria-label={t("online.address")} value={address} onChange={event => setAddress(event.target.value)} />
      </form>
      <span className="loopback-status active" role="status" aria-live="polite">{addressHint ? addressHintText(resolvedLanguage, addressHint) : t("online.youtubeStatus")}</span>
      {modeAction}
    </div>
    <div className="browser-surface" ref={surfaceRef}><div><LoaderCircle className="spinning" /><span>{t("online.initializing")}</span></div></div>
  </div>;
}
