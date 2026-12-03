import { useEffect, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";

import { useI18n } from "../i18n";

/** How often a shown QR code asks main whether it was scanned (unchanged from the NetEase page). */
export const LOGIN_POLL_MS = 1800;

type QrMethod = Exclude<OnlineLoginMethod, "embedded-web">;
type Status = "generating" | "waiting" | "scanned" | "confirmed" | "expired" | "failed" | "error";

/** Which app the user should scan with, per provider and login method. */
const scanKey = (provider: OnlineProviderId, method: QrMethod) =>
  method === "qr-wechat" ? "source.login.scanWith.wechat"
    : method === "qr-qq" ? "source.login.scanWith.qq"
      : `source.login.scanWith.${provider === "qq" ? "qqmusic" : provider}`;

interface OnlineLoginDialogProps {
  provider: OnlineProviderId;
  /** The provider's QR login methods; a switch is shown when there are several. */
  methods: readonly OnlineLoginMethod[];
  onClose(): void;
  onLoggedIn(account: OnlineAccount): void;
}

/**
 * QR sign-in for any stream source. Main keeps the platform's QR key and
 * returns an opaque ticket; this dialog only shows the code, polls the
 * ticket, offers a fresh code once it expires and cancels the ticket when it
 * closes, so no abandoned login keeps running in main.
 */
export function OnlineLoginDialog({ provider, methods, onClose, onLoggedIn }: OnlineLoginDialogProps) {
  const { t, appName } = useI18n();
  const qrMethods = methods.filter((method): method is QrMethod => method !== "embedded-web");
  const [method, setMethod] = useState<QrMethod>(qrMethods[0] ?? "qr");
  const [qr, setQr] = useState<{ ticket: string; image: string; url: string; expiresAt?: number } | null>(null);
  const [status, setStatus] = useState<Status>("generating");
  const [error, setError] = useState<OnlineErrorCode | "">("");
  const [attempt, setAttempt] = useState(0);
  const ticketRef = useRef("");
  const loggedInRef = useRef(onLoggedIn);
  loggedInRef.current = onLoggedIn;
  const name = t(`source.${provider}`);
  // A source can word an error its own way (QQ's device limit is not a verification).
  const errorText = (code: OnlineErrorCode) => {
    const specific = `source.error.${code}.${provider}`;
    const text = t(specific);
    return text === specific ? t(`source.error.${code}`) : text;
  };

  useEffect(() => {
    const sources = window.desktop?.onlineSources;
    if (!sources) return;
    let cancelled = false;
    setQr(null); setStatus("generating"); setError("");
    void sources.startLogin(provider, method).then(result => {
      if (cancelled) { if (result.ok) void sources.cancelLogin(result.ticket); return; }
      if (!result.ok) { setStatus("error"); setError(result.error); return; }
      ticketRef.current = result.ticket;
      setQr({ ticket: result.ticket, image: result.qrImage || "", url: result.qrUrl || "", expiresAt: result.expiresAt });
      setStatus("waiting");
    }, () => { if (!cancelled) { setStatus("error"); setError("NETWORK"); } });
    return () => {
      cancelled = true;
      // Closing the dialog or asking for a new code ends this login in main too.
      if (ticketRef.current) void sources.cancelLogin(ticketRef.current);
      ticketRef.current = "";
    };
  }, [provider, method, attempt]);

  useEffect(() => {
    const sources = window.desktop?.onlineSources;
    if (!qr || !sources) return;
    let stopped = false, busy = false, closeTimer = 0;
    const finish = (next: Status) => {
      stopped = true;
      window.clearInterval(timer);
      // Main has already forgotten a finished ticket.
      ticketRef.current = "";
      setStatus(next);
    };
    const poll = async () => {
      if (stopped || busy) return;
      if (qr.expiresAt && Date.now() >= qr.expiresAt) { finish("expired"); return; }
      busy = true;
      const result = await sources.pollLogin(qr.ticket).catch(() => null);
      busy = false;
      if (stopped) return;
      if (!result) { setError("NETWORK"); return; }
      if (!result.ok) { setError(result.error); return; }
      // A failed login may say why (a device limit, too many attempts). Only
      // those reasons are shown: NetEase and Kugou also report "UPSTREAM",
      // whose generic text ("may need a sign-in…") makes no sense here.
      setError(result.state === "failed" && (result.message === "DEVICE_VERIFY" || result.message === "RATE_LIMITED") ? result.message : "");
      if (result.state === "waiting" || result.state === "scanned") { setStatus(result.state); return; }
      finish(result.state);
      if (result.state === "confirmed") {
        const account = result.account ?? { loggedIn: true, userId: "", nickname: "", avatarUrl: "" };
        closeTimer = window.setTimeout(() => loggedInRef.current(account), 900);
      }
    };
    const timer = window.setInterval(() => void poll(), LOGIN_POLL_MS);
    void poll();
    return () => { stopped = true; window.clearInterval(timer); window.clearTimeout(closeTimer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one poll loop per QR ticket; the rest of qr does not change while it runs
  }, [qr?.ticket]);

  const message = status === "generating" ? t("source.login.generating")
    : status === "waiting" ? t(scanKey(provider, method))
      : status === "error" ? errorText(error || "UPSTREAM")
        : t(`source.login.${status}`);
  const retry = status === "expired" || status === "failed" || status === "error";
  return <div className="netease-login-qr stream-login-dialog" role="dialog" aria-label={t("source.login.title", { name })}>
    <button className="netease-qr-close" title={t("source.close")} aria-label={t("source.close")} onClick={onClose}>×</button>
    {qrMethods.length > 1 && <div className="stream-login-methods" role="tablist">
      {qrMethods.map(item => <button key={item} role="tab" aria-selected={item === method} className={item === method ? "active" : ""} onClick={() => setMethod(item)}>{t(`source.login.method.${item}`)}</button>)}
    </div>}
    <div className={`netease-qr-image ${retry ? "stale" : ""}`}>
      {qr?.image ? <img src={qr.image} alt={t("source.login.qrAlt", { name })} />
        : qr?.url ? <a href={qr.url}>{t("source.login.openQr")}</a>
          : <LoaderCircle className="spinning" />}
    </div>
    <span>{t("source.login.secure", { brand: t(`source.brand.${provider}`) })}</span>
    <h2>{t("source.login.scanTitle", { name })}</h2>
    <p role="status" aria-live="polite">{message}{error && status !== "error" ? ` · ${errorText(error)}` : ""}</p>
    <small>{t("source.login.noPassword", { app: appName })}</small>
    {retry && <button className="stream-login-refresh" onClick={() => setAttempt(value => value + 1)}><RefreshCw />{t("source.login.refresh")}</button>}
  </div>;
}
