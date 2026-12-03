/**
 * Upstream errors from the unofficial music APIs can echo request URLs (with
 * signed query strings), Cookie headers or whole response bodies. Every line
 * about an online source passes through here before it reaches the log file.
 */

// Session cookies and tokens of the supported (and planned) platforms.
const CREDENTIAL_NAMES = [
  "MUSIC_U", "MUSIC_A", "MUSIC_R_U", "__csrf", "NMTID", "__remember_me",
  "qqmusic_key", "qm_keyst", "psrf_qqaccess_token", "psrf_qqrefresh_token", "wxrefresh_token", "musickey", "uin",
  // QQ Music through @yakult-green-tea/qq-music-api: the sealed session token
  // (cookie name and header), the secret it is sealed with, the QR key.
  "qqmusic_session", "x-qq-session", "QQ_SESSION_SECRET", "secret", "unikey",
  "token", "vip_token", "dfid", "t1", "KUGOU_API_TOKEN",
  // Kugou's device ids (KuGouMusicApi's cookie object), a fingerprint of this install.
  "KUGOU_API_GUID", "KUGOU_API_MID", "KUGOU_API_DEV", "KUGOU_API_MAC", "KUGOU_API_WEBGL",
  "SAPISID", "__Secure-1PSID", "__Secure-3PSID", "__Secure-1PAPISID", "__Secure-3PAPISID", "SID", "HSID", "SSID", "APISID", "LOGIN_INFO",
  // The rest of the youtube.com cookies the stream source's Cookie header may
  // carry (network.ts YOUTUBE_ACCOUNT_COOKIE), and PoTokens, which youtubei.js
  // can print outside a URL (po_token in a request body, pot as a parameter).
  "SIDCC", "VISITOR_INFO1_LIVE", "VISITOR_PRIVACY_METADATA", "YSC", "pot", "po_token", "poToken"
];
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
// Every __Secure-* / __Host-* cookie (__Secure-1PSIDTS, __Secure-3PSIDCC, ...) is a session secret.
const credentialName = `${CREDENTIAL_NAMES.map(escapeRegExp).join("|")}|__(?:Secure|Host)-[A-Za-z0-9_-]+`;
const namedCredential = new RegExp(`(^|[\\s;,&?{"'(])(${credentialName})(["']?\\s*[=:]\\s*["']?)[^;,&\\s"'})]+`, "gi");

export function redactOnlineCredentials(text: string): string {
  return String(text)
    // Query strings carry CDN signatures and, in some libraries, cookies.
    .replace(/\b((?:https?|wss?):\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, "$1?…")
    // Whole header values.
    .replace(/\b(cookie|set-cookie|authorization|x-goog-authuser)(["']?\s*[:=]\s*["']?)[^\r\n"']*/gi, "$1$2[redacted]")
    .replace(namedCredential, "$1$2$3[redacted]")
    // A sealed QQ Music token or QR key on its own ("qq1.<purpose>.<kid>.<iv>.<ciphertext>").
    .replace(/\bqq1\.[a-z]\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "qq1.[redacted]");
}
