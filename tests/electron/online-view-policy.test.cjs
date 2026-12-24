// S02: the YouTube Music view's session denies permissions by default and
// keeps its top-level pages on YouTube and Google sign-in.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { onlineViewHarness, bounds } = require("../helpers/onlineViewHarness.cjs");
const {
  ExternalOpenThrottle, applyOnlineSessionPolicy, onlineNavigationAllowed, onlinePermissionChecked, onlinePermissionGranted
} = require("../../dist-electron/security/OnlineViewPolicy");

test("navigation stays on YouTube and Google sign-in, over https only", () => {
  for (const url of [
    "https://music.youtube.com/watch?v=x", "https://www.youtube.com/", "https://consent.youtube.com/m",
    "https://accounts.google.com/ServiceLogin", "https://youtu.be/abc", "https://youtube.com/"
  ]) assert.equal(onlineNavigationAllowed(url), true, url);
  for (const url of [
    "http://music.youtube.com/", "https://evil.example/", "https://youtube.com.evil.example/", "https://notyoutube.com/",
    "https://user:pw@music.youtube.com/", "search-ms:query=x", "file:///C:/Windows/", "javascript:alert(1)", "not a url"
  ]) assert.equal(onlineNavigationAllowed(url), false, url);
});

test("permission requests: playback needs only; capture, notifications, external protocols never", () => {
  const yt = "https://music.youtube.com/watch?v=x";
  for (const permission of ["fullscreen", "mediaKeySystem", "clipboard-sanitized-write"])
    assert.equal(onlinePermissionGranted(permission, yt), true, permission);
  for (const permission of ["media", "geolocation", "notifications", "clipboard-read", "openExternal", "midiSysex",
    "midi", "display-capture", "idle-detection", "pointerLock", "keyboardLock", "window-management", "fileSystem", "unknown"])
    assert.equal(onlinePermissionGranted(permission, yt), false, permission);
  assert.equal(onlinePermissionGranted("fullscreen", "https://evil.example/"), false);
  assert.equal(onlinePermissionGranted("fullscreen", undefined), false);
});

test("permission checks keep output-device matching working on every YouTube page the view shows, and only there", () => {
  // applyOnlineOutputSelection matches outputs by enumerateDevices() labels.
  assert.equal(onlinePermissionChecked("media", "https://music.youtube.com/"), true);
  assert.equal(onlinePermissionChecked("speaker-selection", "https://music.youtube.com"), true);
  // The view may stay on www.youtube.com (address bar, links from YouTube Music); its output choice must apply there too.
  assert.equal(onlinePermissionChecked("media", "https://www.youtube.com/"), true);
  assert.equal(onlinePermissionChecked("speaker-selection", "https://www.youtube.com"), true);
  assert.equal(onlinePermissionChecked("media", "https://youtube.com"), true);
  for (const origin of ["https://www.youtube.com", "https://music.youtube.com"])
    assert.equal(onlinePermissionChecked("media", origin), onlineNavigationAllowed(`${origin}/`), "checks follow the navigation allow-list");
  // Not sign-in pages, plain http, look-alike hosts or other sites.
  assert.equal(onlinePermissionChecked("media", "https://accounts.google.com"), false);
  assert.equal(onlinePermissionChecked("media", "http://www.youtube.com"), false);
  assert.equal(onlinePermissionChecked("media", "https://youtube.com.evil.example"), false);
  assert.equal(onlinePermissionChecked("media", "https://notyoutube.com"), false);
  assert.equal(onlinePermissionChecked("speaker-selection", undefined), false);
  assert.equal(onlinePermissionChecked("media", "https://evil.example/"), false);
  assert.equal(onlinePermissionChecked("notifications", "https://music.youtube.com/"), false);
  assert.equal(onlinePermissionChecked("fullscreen", "https://music.youtube.com/"), true);
});

test("the handlers are installed once per session and answer through the policy", () => {
  const calls = {};
  const session = {
    setPermissionRequestHandler: handler => { calls.request = handler; },
    setPermissionCheckHandler: handler => { calls.check = handler; },
    setDevicePermissionHandler: handler => { calls.device = handler; }
  };
  applyOnlineSessionPolicy(session);
  const first = calls.request;
  applyOnlineSessionPolicy(session);
  assert.equal(calls.request, first);
  const answers = [];
  calls.request({}, "media", granted => answers.push(granted), { requestingUrl: "https://music.youtube.com/" });
  calls.request({}, "openExternal", granted => answers.push(granted), { requestingUrl: "https://music.youtube.com/", externalURL: "search-ms:x" });
  calls.request({}, "fullscreen", granted => answers.push(granted), { requestingUrl: "https://music.youtube.com/" });
  assert.deepEqual(answers, [false, false, true]);
  assert.equal(calls.check(null, "media", "https://music.youtube.com/", {}), true);
  assert.equal(calls.check(null, "geolocation", "https://music.youtube.com/", {}), false);
  assert.equal(calls.device({}), false);
});

test("pages cannot open system-browser tabs in a loop", () => {
  let now = 0;
  const throttle = new ExternalOpenThrottle(1500, () => now);
  assert.equal(throttle.allow(), true);
  now = 200; assert.equal(throttle.allow(), false);
  now = 1499; assert.equal(throttle.allow(), false);
  now = 1500; assert.equal(throttle.allow(), true);
});

// The view's own wiring of this policy is exercised in online-view.test.cjs.

/** The real address bar: browser:navigate against an open view, whose page and system browser are fakes. */
function loadAddressBar({ youtubeEnabled = true } = {}) {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  const [{ webContents }] = h.views;
  webContents.loaded.length = 0;
  h.state.enabled = youtubeEnabled;
  assert.equal(h.listeners.has("browser:navigate"), false, "the address bar is told where the address went");
  return { target: h.view.onlineAddressTarget, loaded: webContents.loaded, external: h.opened, navigate: input => h.invoke("browser:navigate", input) };
}

test("address-bar entries: domains open, words search YouTube Music, http becomes https", () => {
  const { target } = loadAddressBar();
  assert.equal(target("music.youtube.com"), "https://music.youtube.com/");
  assert.equal(target("  https://www.youtube.com/watch?v=x "), "https://www.youtube.com/watch?v=x");
  assert.equal(target("http://music.youtube.com"), "https://music.youtube.com/", "http is upgraded");
  assert.equal(target("HTTP://Example.com/a"), "https://example.com/a");
  assert.equal(target("music.youtube.com/search?q=lofi hip hop"), "https://music.youtube.com/search?q=lofi%20hip%20hop");
  // Words are a search, not a host.
  assert.equal(target("lofi"), "https://music.youtube.com/search?q=lofi");
  assert.equal(target("lofi hip hop"), "https://music.youtube.com/search?q=lofi%20hip%20hop");
  assert.equal(target("3.14"), "https://music.youtube.com/search?q=3.14");
  assert.equal(target("search-ms:query=x"), "https://music.youtube.com/search?q=search-ms%3Aquery%3Dx");
  // A typed scheme is taken at its word.
  for (const invalid of ["https://lofi/", "https://lofi hip hop", "ftp://example.com/", "file:///C:/Windows/", "javascript://x.com", ""])
    assert.equal(target(invalid), undefined, invalid);
});

test("the address bar never hands a made-up host to the system browser", async () => {
  const bar = loadAddressBar();
  assert.deepEqual(await bar.navigate("lofi"), { ok: true });
  assert.deepEqual(await bar.navigate("lofi hip hop"), { ok: true });
  assert.deepEqual(await bar.navigate("http://music.youtube.com"), { ok: true });
  assert.deepEqual(bar.loaded, [
    "https://music.youtube.com/search?q=lofi", "https://music.youtube.com/search?q=lofi%20hip%20hop", "https://music.youtube.com/"
  ]);
  assert.deepEqual(await bar.navigate("https://lofi/"), { ok: false, error: "ONLINE_ADDRESS_INVALID" });
  assert.deepEqual(await bar.navigate("https://user:pw@example.com/"), { ok: false, error: "ONLINE_ADDRESS_INVALID" });
  assert.deepEqual(bar.external, []);
  assert.deepEqual(await bar.navigate("example.com"), { ok: true, external: "opened" });
  assert.deepEqual(await bar.navigate("example.org"), { ok: true, external: "throttled" });
  assert.deepEqual(bar.external, ["https://example.com/"]);
  assert.deepEqual(await bar.navigate("   "), { ok: false, error: "ONLINE_VIEW_UNAVAILABLE" });
  assert.deepEqual(await bar.navigate(42), { ok: false, error: "UNTRUSTED_SENDER" });
});

test("a switched-off YouTube Music source is enforced in main, not only by the renderer's tabs", async () => {
  const off = loadAddressBar({ youtubeEnabled: false });
  assert.deepEqual(await off.navigate("lofi"), { ok: false, error: "DISABLED" });
  assert.deepEqual(off.loaded, []);
  const main = fs.readFileSync(path.resolve(__dirname, "../../electron/main.ts"), "utf8");
  // One YouTube Music tab: either source on lets the view open (the stream source signs in through it).
  const sources = fs.readFileSync(path.resolve(__dirname, "../../electron/onlineSources.ts"), "utf8");
  assert.match(sources, /youtubeEnabled: \(\) => onlineRegistry\.isEnabled\("youtube"\) \|\| onlineRegistry\.isEnabled\("youtube-stream"\),/);
  assert.match(main, /const \{ onlineRegistry, onlineStreamCache, youtubeEnabled \} = onlineSources;/);
  // Both switched off: the view is closed too, not only refused next time.
  assert.match(main, /onEnabledChanged: \(\) => \{ if \(!youtubeEnabled\(\)\) online\.destroy\(\); \}/);
  assert.match(main, /registerOnlineViewIpc\(\{ getMainWindow: \(\) => mainWindow, online, youtubeEnabled,/);
  const online = fs.readFileSync(path.resolve(__dirname, "../../src/components/OnlineBrowser.tsx"), "utf8");
  assert.match(online, /provider === "youtube" && tab\?\.enabled \? <YouTubeMusicTab /, "the page mounts only once the list says it is on");
  assert.match(online, /if \(!streamOn \|\| webMode\) \{[\s\S]*?return <YouTubeSurface modeAction=\{action\} \/>;/, "the web player when the stream source is off or chosen");
});

test("the page closes the sign-in view only once the stream source agrees", () => {
  // Muting, the reports it drops and what counts as signed in: online-view.test.cjs.
  assert.equal(onlineNavigationAllowed("https://accounts.google.com/ServiceLogin"), true);
  const online = fs.readFileSync(path.resolve(__dirname, "../../src/components/OnlineBrowser.tsx"), "utf8");
  assert.match(online, /browser\.onSignedIn\(\(\) => \{[\s\S]*?sources\.account\("youtube-stream"\)\.then\(result => \{\s*if \(active && result\.ok && result\.account\.loggedIn\) onDone\(\);/);
  assert.match(online, /const show = \(bounds: BrowserBounds\) => mode === "login" \? browser\.showLogin\(bounds\) : browser\.show\(bounds\);/);
});

test("the address bar says when a site opened in the system browser, in three languages", () => {
  const read = relative => fs.readFileSync(path.resolve(__dirname, "../..", relative), "utf8");
  assert.match(read("electron/preload.ts"), /navigate: \(url: string\) => ipcRenderer\.invoke\("browser:navigate", url\)/);
  assert.match(read("electron/onlineView.ts"), /function openOnlineLinkExternally\(url: string\): "opened" \| "throttled" \| "refused"/);
  const online = read("src/components/OnlineBrowser.tsx");
  const hints = online.slice(online.indexOf("const addressHints"), online.indexOf("const addressHintText"));
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    const block = hints.slice(hints.indexOf(`"${language}": {`));
    for (const key of ["external", "throttled", "invalid"]) assert.match(block, new RegExp(`${key}: "[^"]+"`), `${language} ${key}`);
  }
  assert.match(online, /setAddressHint\(result\.external === "opened" \? "external" : "throttled"\)/);
  assert.match(online, /addressHint \? addressHintText\(resolvedLanguage, addressHint\) :/);
  assert.match(online, /onSubmit=\{event => \{ event\.preventDefault\(\); void navigate\(\); \}\}/);
});
