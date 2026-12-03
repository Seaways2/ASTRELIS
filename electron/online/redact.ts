/**
 * Upstream errors from the unofficial music APIs can echo request URLs (with
 * signed query strings), Cookie headers or whole response bodies. Every line
 * about an online source passes through here before it reaches the log file.
 */

// Session cookies and tokens of the supported (and planned) platforms.
const CREDENTIAL_NAMES = [
  "MUSIC_U", "MUSIC_A", "MUSIC_R_U", "__csrf", "NMTID", "__remember_me",
  "qqmusic_key", "qm_keyst", "psrf_qqaccess_token", "psrf_qqrefresh_token", "wxrefresh_token", "musickey", "uin",
  "token", "vip_token", "dfid", "t1", "KUGOU_API_TOKEN",
  "SAPISID", "__Secure-1PSID", "__Secure-3PSID", "__Secure-1PAPISID", "__Secure-3PAPISID", "SID", "HSID", "SSID", "APISID", "LOGIN_INFO"
];
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
const namedCredential = new RegExp(`(^|[\\s;,&?{"'(])(${CREDENTIAL_NAMES.map(escapeRegExp).join("|")})(["']?\\s*[=:]\\s*["']?)[^;,&\\s"'})]+`, "gi");

export function redactOnlineCredentials(text: string): string {
  return String(text)
    // Query strings carry CDN signatures and, in some libraries, cookies.
    .replace(/\b((?:https?|wss?):\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, "$1?…")
    // Whole header values.
    .replace(/\b(cookie|set-cookie|authorization|x-goog-authuser)(["']?\s*[:=]\s*["']?)[^\r\n"']*/gi, "$1$2[redacted]")
    .replace(namedCredential, "$1$2$3[redacted]");
}
