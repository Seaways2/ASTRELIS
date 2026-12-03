import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Cloud, Home, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";

import { useI18n } from "../i18n";
import { browserBoundsAroundOverlay, type OverlayRect } from "../utils/browserOverlayBounds";
import { StreamSourceSurface } from "./StreamSourceSurface";

const initialState: BrowserState = {
  url: "https://music.youtube.com/",
  title: "YouTube Music",
  loading: true,
  canGoBack: false,
  canGoForward: false
};

// What main answers for an address-bar entry (global.d.ts still types
// navigate() as returning nothing).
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
const SOURCE_RISK_TEXT: ReadonlySet<OnlineProviderId> = new Set(["youtube-stream", "kugou"]);

// The last source shown; any provider id may be stored, the list decides whether it is offered.
const PROVIDER_STORAGE_KEY = "auralis.online.provider";
const storedProvider = localStorage.getItem(PROVIDER_STORAGE_KEY);
const onlineUiMemory: { provider: OnlineProviderId; providers: OnlineProviderInfo[] | null } = {
  provider: storedProvider === "netease" || storedProvider === "youtube-stream" || storedProvider === "qq" || storedProvider === "kugou" ? storedProvider : "youtube",
  providers: null
};

/**
 * One tab per source the main process registers (source:list), in its
 * order. YouTube Music is an embedded page; every other source (the YouTube
 * Music stream source included) is a stream source the player plays itself.
 * A switched-off source asks for consent before it is turned on.
 */
export function OnlineBrowser() {
  const { t } = useI18n();
  const [provider, setProviderState] = useState<OnlineProviderId>(onlineUiMemory.provider);
  const [providers, setProviders] = useState<OnlineProviderInfo[] | null>(onlineUiMemory.providers);
  const [consent, setConsent] = useState<OnlineProviderId | null>(null);
  const [consentError, setConsentError] = useState("");
  const setProvider = (next: OnlineProviderId) => {
    onlineUiMemory.provider = next;
    localStorage.setItem(PROVIDER_STORAGE_KEY, next);
    setProviderState(next);
  };
  useEffect(() => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    let active = true;
    void sources.list().then(result => {
      if (!active || !result.ok) return;
      onlineUiMemory.providers = result.providers;
      setProviders(result.providers);
      // A remembered source that is gone or off falls back to the first one that is on.
      const current = result.providers.find(item => item.id === onlineUiMemory.provider);
      if (!current?.enabled) {
        const fallback = result.providers.find(item => item.enabled);
        if (fallback) setProvider(fallback.id);
        // Every source is off: ask about the remembered one instead of an endless spinner.
        else if (result.providers.length) setConsent((current ?? result.providers[0]).id);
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
    setProvider(id);
  };
  const info = providers?.find(item => item.id === provider);
  // Nothing mounts until the list says the source is on: YouTubeSurface's
  // first browser.show would otherwise create and load the embedded page of a
  // switched-off source (main refuses that too).
  const surface = provider === "youtube" && info?.enabled ? <YouTubeSurface />
    : info?.enabled && info.capabilities.playback === "stream" ? <StreamSourceSurface key={provider} provider={provider} capabilities={info.capabilities} />
      : <div className="online-provider-content netease-provider netease-login-gate"><LoaderCircle className="spinning" /></div>;
  return <div className="online-browser online-multi workspace-online">
    <div className="online-provider-tabs" role="tablist">
      {(providers ?? []).map(item => <button key={item.id} role="tab" aria-selected={provider === item.id}
        className={`${provider === item.id ? "active" : ""} ${item.enabled ? "" : "disabled"}`}
        title={item.enabled ? undefined : t("source.disabled")}
        onClick={() => item.enabled ? setProvider(item.id) : setConsent(item.id)}>
        {item.id === "youtube" || item.id === "youtube-stream" ? <span>YT</span> : <Cloud />}{t(`source.${item.id}`)}{item.capabilities.playback === "stream" && <i>ALPHA</i>}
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

function YouTubeSurface() {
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
  useEffect(() => {
    const surface = surfaceRef.current;
    const browser = window.desktop?.browser;
    if (!surface || !browser) return;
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
          if (visibleBounds) browser.show(visibleBounds);
          else browser.hide();
        });
      });
    };
    const handleNativeOverlay = (event: Event) => {
      const detail = (event as CustomEvent<boolean | { open: boolean; bounds?: OverlayRect }>).detail;
      if (typeof detail === "boolean") {
        overlayBounds = null;
        if (detail) browser.hide();
        else browser.show(bounds());
        return;
      }
      overlayBounds = detail.open && detail.bounds ? detail.bounds : null;
      const visibleBounds = overlayBounds ? browserBoundsAroundOverlay(bounds(), overlayBounds) : bounds();
      if (visibleBounds) browser.show(visibleBounds);
      else browser.hide();
    };
    const observer = new ResizeObserver(updateBounds);
    observer.observe(surface);
    browser.show(bounds());
    const removeStateListener = browser.onState(next => {
      setState(next);
      if (next.url) setAddress(next.url);
    });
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
  }, []);


  return <div className="online-provider-content youtube-provider">
    <div className="browser-toolbar">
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
    </div>
    <div className="browser-surface" ref={surfaceRef}><div><LoaderCircle className="spinning" /><span>{t("online.initializing")}</span></div></div>
  </div>;
}
