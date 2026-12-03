/**
 * How a source's page treats sign-in. A source whose only login is
 * "embedded-web" (the YouTube stream source reads the embedded YouTube Music
 * tab's session) has no login gate, QR dialog or sign-out of its own, and its
 * "sign in first" points at that tab instead.
 */

/** True when the source can sign in from its own page (QR and the like). */
export const hasOwnLogin = (methods: readonly string[]) => methods.some(method => method !== "embedded-web");

/** The message key for an error code; each embedded-login source names its tab in source.embeddedLoginHint.<provider>. */
export const onlineErrorKey = (code: string, provider: string, ownLogin: boolean) =>
  code === "LOGIN_REQUIRED" && !ownLogin ? `source.embeddedLoginHint.${provider}` : `source.error.${code}`;
