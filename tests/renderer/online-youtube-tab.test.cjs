// YouTube Music is one tab for two sources: the stream source and the
// embedded web player, which also hosts the Google sign-in.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const tabs = {};
Function("exports", ts.transpileModule(read("src/utils/onlineTabs.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(tabs);

const info = (id, enabled, playback = "stream") => ({ id, enabled, capabilities: { playback } });

test("the two YouTube sources are one tab, on when either is", () => {
  const list = (web, stream) => [info("netease", true), info("youtube", web, "embedded-web"), info("youtube-stream", stream), info("kugou", false)];
  assert.deepEqual(tabs.onlineTabsOf(list(true, false)).map(tab => [tab.id, tab.enabled, tab.stream]),
    [["youtube", true, false], ["netease", true, true], ["kugou", false, true]]);
  // 2.18.44: YouTube Music is the first tab (user); the others keep their order.
  assert.deepEqual(tabs.onlineTabsOf([info("netease", true), info("qq", false), info("youtube", true, "embedded-web"), info("youtube-stream", true), info("kugou", false)]).map(tab => tab.id),
    ["youtube", "netease", "qq", "kugou"]);
  assert.deepEqual(tabs.onlineTabsOf(list(false, true)).find(tab => tab.id === "youtube"), { id: "youtube", enabled: true, stream: true });
  assert.deepEqual(tabs.onlineTabsOf(list(false, false)).find(tab => tab.id === "youtube"), { id: "youtube", enabled: false, stream: false });
  // Without the web source registered the stream source keeps its own tab.
  assert.deepEqual(tabs.onlineTabsOf([info("youtube-stream", true)]), [{ id: "youtube-stream", enabled: true, stream: true }]);
  assert.equal(tabs.consentFor("youtube"), "youtube-stream", "a switched-off tab asks about the stream");
  assert.equal(tabs.consentFor("kugou"), "kugou");
});

test("the tab's mode: remembered, and the old web tab keeps the web player", () => {
  assert.equal(tabs.youtubeWebModeFrom("web", null), true);
  assert.equal(tabs.youtubeWebModeFrom("stream", "youtube"), false, "a stored mode wins");
  assert.equal(tabs.youtubeWebModeFrom(null, "youtube"), true, "the old YouTube web tab was open");
  assert.equal(tabs.youtubeWebModeFrom(null, "youtube-stream"), false);
  assert.equal(tabs.youtubeWebModeFrom("junk", null), false);
  // The store opens with it, writes the migrated value once and remembers a change.
  const modeKey = "auralis.online.youtubeMode";
  const { store, persisted } = loadPlayerStore({ initialStorage: [["auralis.online.provider", "youtube"]] });
  assert.equal(store.getState().youtubeWebMode, true);
  assert.equal(persisted.get(modeKey), "web");
  store.getState().setYoutubeWebMode(false);
  assert.equal(persisted.get(modeKey), "stream");
  assert.equal(loadPlayerStore({ initialStorage: [...persisted] }).store.getState().youtubeWebMode, false);
  store.getState().setYoutubeWebMode(true);
  assert.equal(persisted.get(modeKey), "web");
});

test("a tab that is on closes another source's consent dialog; the highlight follows the dialog", () => {
  const page = read("src/components/OnlineBrowser.tsx");
  // Clicking YouTube (already the current tab) under QQ's consent dialog did nothing before 2.18.35.
  assert.match(page, /const pickTab = [\s\S]*?if \(!item\.enabled\) \{ setConsent\(consentFor\(item\.id\)\); return; \}\s*setConsent\(null\);\s*setProvider\(item\.id\);/);
  assert.match(page, /onClick=\{\(\) => pickTab\(item\)\}/);
  assert.match(page, /const shownTab = consent \? \(consent === "youtube-stream" \? "youtube" : consent\) : provider;/);
  assert.match(page, /aria-selected=\{shownTab === item\.id\}/);
});

test("the tab: stream page with a sign-in overlay, web player only in web mode or with the stream off", () => {
  const page = read("src/components/OnlineBrowser.tsx");
  assert.match(page, /if \(!streamOn \|\| webMode\) \{[\s\S]*?return <YouTubeSurface modeAction=\{action\} \/>;/);
  assert.match(page, /<StreamSourceSurface key="youtube-stream" provider="youtube-stream"/);
  assert.match(page, /\{signingIn && <YouTubeSignIn /);
  // The overlay closes only when the stream source agrees it is signed in, and the view goes with it.
  const signIn = page.slice(page.indexOf("function YouTubeSignIn"), page.indexOf("function useEmbeddedBrowserView"));
  assert.match(signIn, /useEmbeddedBrowserView\(surfaceRef, "login", setState\)/);
  assert.match(signIn, /onSignedIn\([\s\S]*?if \(checking \|\| !sources\) return;[\s\S]*?account\("youtube-stream"\)[\s\S]*?if \(active && result\.ok && result\.account\.loggedIn\) onDone\(\);/);
  assert.match(signIn, /return \(\) => \{ active = false; off\?\.\(\); \};/, "no confirmation after the overlay is gone");
  assert.match(signIn, /useEffect\(\(\) => \(\) => window\.desktop\?\.browser\.destroy\(\), \[\]\);/, "leaving halfway closes the sign-in view");
  assert.match(page, /const endSignIn = useCallback\(\(\) => \{[\s\S]*?browser\.destroy\(\);/);
  // Back to the stream (or the stream turned on from web mode): the web player closes at once.
  assert.match(page, /const toStream = \(\) => \{[\s\S]*?window\.desktop\?\.browser\.destroy\(\);\s*setWebMode\(false\);/);
  assert.match(page, /if \(id === "youtube-stream"\) \{ window\.desktop\?\.browser\.destroy\(\); setYoutubeWebMode\(false\); \}/);
  // With the stream off the tab is the web player, so the mode (and the player bar) says web.
  assert.match(page, /useEffect\(\(\) => \{ if \(!streamOn && !webMode\) setWebMode\(true\); \}, \[streamOn, webMode, setWebMode\]\);/);
  // The player bar only takes web controls while the web page plays or the tab is in web mode.
  const app = readAppSource();
  assert.match(app, /state\.youtubeWebMode/);
});
