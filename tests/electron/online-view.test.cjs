// The embedded YouTube Music view run against a fake Electron: how it is
// locked down, who may drive it, signing in and out, and what a new page gets.
const test = require("node:test");
const assert = require("node:assert/strict");
const { onlineViewHarness, bounds, settle } = require("../helpers/onlineViewHarness.cjs");

const HOME = "https://music.youtube.com/";
const stranger = { sender: {}, senderFrame: {} };

test("the view is sandboxed, in its own partition, under the online session policy", () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  const [view] = h.views, { preload, ...preferences } = view.options.webPreferences;
  assert.deepEqual(preferences, {
    partition: "persist:auralis-online", nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, backgroundThrottling: false
  });
  assert.equal(preload, require.resolve("../../dist-electron/online-preload.js"), "the preload is found from the module's folder");
  assert.deepEqual([...h.partitions], ["persist:auralis-online"], "the cookies asked for are this view's");
  const answers = [];
  h.partition.onRequest({}, "media", granted => answers.push(granted), { requestingUrl: HOME });
  h.partition.onRequest({}, "fullscreen", granted => answers.push(granted), { requestingUrl: HOME });
  assert.deepEqual(answers, [false, true]);
  assert.deepEqual(view.webContents.loaded, [HOME]);
  assert.deepEqual([view.visible, view.bounds], [true, bounds]);
  h.emit("browser:show", bounds);
  assert.equal(h.views.length, 1, "one view, shown again");
});

test("the page stays on YouTube; other sites go to the system browser, one per interval, and refusals do not flood the log", () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  const contents = h.views[0].webContents;
  const navigate = (event, url, ...rest) => { let prevented = false; contents.emit(event, { preventDefault() { prevented = true; } }, url, ...rest); return prevented; };
  assert.equal(navigate("will-navigate", "https://www.youtube.com/watch?v=x"), false);
  assert.equal(navigate("will-redirect", "https://accounts.google.com/ServiceLogin", false, true), false);
  assert.equal(navigate("will-redirect", "https://ads.example/", false, false), false, "a frame inside the page is not the page");
  assert.deepEqual(h.opened, []);
  assert.equal(navigate("will-navigate", "https://evil.example/a"), true);
  assert.equal(navigate("will-redirect", "https://evil.example/b", false, true), true);
  assert.deepEqual(contents.windowOpen({ url: "https://evil.example/c" }), { action: "deny" });
  for (let i = 0; i < 50; i++) navigate("will-navigate", `https://evil.example/${i}?token=1`);
  assert.deepEqual(h.opened, ["https://evil.example/a"], "every way out shares the throttle");
  assert.deepEqual(h.log.filter(line => line.startsWith("SECURITY")), ["SECURITY Online view external open throttled: https://evil.example"]);
  assert.equal(navigate("will-navigate", "search-ms:query=x"), true, "refused, and never handed on");
  assert.equal(h.online.openLinkExternally("file:///C:/Windows/"), "refused");
  assert.equal(h.online.openLinkExternally("https://evil.example/d"), "throttled");
  assert.equal(h.opened.length, 1);
});

test("a view opened to sign in is muted, starts at Google and logs origins only", async () => {
  const h = onlineViewHarness();
  h.emit("browser:show-login", bounds);
  const contents = h.views[0].webContents;
  assert.equal(contents.muted, true);
  assert.match(contents.loaded[0], /^https:\/\/accounts\.google\.com\/ServiceLogin\?service=youtube/);
  contents.url = "https://accounts.google.com/signin?Email=someone";
  contents.emit("did-finish-load");
  assert.match(h.log.at(-1), /; url=https:\/\/accounts\.google\.com$/);
  // Back to the web player: audible, on the player's page, and logged in full.
  h.emit("browser:show", bounds);
  assert.equal(contents.muted, false);
  assert.equal(contents.loaded.at(-1), HOME);
  contents.emit("did-finish-load");
  assert.match(h.log.at(-1), /; url=https:\/\/music\.youtube\.com\/$/);
});

test("switching an open web player to sign-in pauses and mutes it and clears its report", () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  const contents = h.views[0].webContents;
  assert.equal(contents.muted, false);
  h.sent.length = 0;
  h.emit("browser:show-login", bounds);
  assert.equal(h.views.length, 1);
  assert.equal(contents.muted, true);
  assert.match(contents.scripts.at(-1), /media\.pause\(\)/);
  assert.deepEqual(h.sent[0], ["browser:media", null]);
  assert.match(contents.loaded.at(-1), /^https:\/\/accounts\.google\.com\//);
});

test("signed in means back on YouTube Music with the cookie there, and only for a sign-in view", async () => {
  const h = onlineViewHarness();
  h.emit("browser:show-login", bounds);
  const contents = h.views[0].webContents;
  const arrive = async (url, signedIn) => { h.state.signedIn = signedIn; h.sent.length = 0; contents.url = url; contents.emit("did-navigate"); await settle(); return h.channels().includes("browser:signed-in"); };
  assert.equal(await arrive("https://accounts.google.com/CheckCookie", true), false, "the cookie is set halfway through the redirects");
  assert.equal(await arrive(HOME, false), false);
  assert.equal(await arrive(HOME, true), true);
  assert.deepEqual(h.cookieQueries.at(-1), { domain: "youtube.com", name: "SAPISID" });
  assert.equal(await h.view.youtubeSignedIn(), true, "a boolean, never the cookie");
  h.emit("browser:show", bounds);
  assert.equal(await arrive(HOME, true), false, "the web player signs nobody in");
});

test("one watcher reports the sign-in cookie changing, whatever else happens to the view", async () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds); h.emit("browser:destroy"); h.emit("browser:show-login", bounds);
  assert.equal(h.cookies.listenerCount("changed"), 1);
  h.sent.length = 0;
  for (const cookie of [{ name: "SID", domain: ".youtube.com" }, { name: "SAPISID", domain: ".notyoutube.com" }, { name: "SAPISID" }]) h.cookies.emit("changed", {}, cookie);
  assert.deepEqual(h.sent, []);
  h.cookies.emit("changed", {}, { name: "SAPISID", domain: ".youtube.com" });
  assert.deepEqual(h.channels(), ["browser:account-changed"]);
});

test("closing the view clears the player bar; signing out clears the whole session as well", async () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  const contents = h.views[0].webContents;
  h.sent.length = 0;
  h.emit("browser:destroy");
  assert.equal(h.children.size, 0);
  assert.equal(contents.destroyed, true);
  assert.equal(h.online.current(), null);
  assert.deepEqual(h.sent, [["browser:media", null], ["browser:analysis-reset"]]);
  h.emit("browser:show", bounds);
  await h.online.signOut();
  assert.equal(h.online.current(), null);
  assert.equal(h.state.cleared, 1);
  assert.equal(h.cookies.listenerCount("changed"), 1);
});

test("only the app page opens the sign-in, closes the view, sets the analysis or uses the address bar", () => {
  const h = onlineViewHarness();
  h.listeners.get("browser:show-login")(stranger, bounds);
  assert.equal(h.views.length, 0);
  h.emit("browser:show", bounds);
  h.listeners.get("browser:destroy")(stranger);
  assert.ok(h.online.current());
  const contents = h.views[0].webContents;
  h.listeners.get("browser:analysis-config")(stranger, { fftSize: 4096 });
  assert.deepEqual(contents.sent, []);
  h.emit("browser:analysis-config", { enabled: true, fftSize: 777, sampleRate: 1 });
  assert.deepEqual(contents.sent, [["online:analysis-config", { enabled: true, fftSize: 2048, sampleRate: 48000 }]], "with safe values only");
  assert.deepEqual(h.handles.get("browser:navigate")(stranger, "lofi"), { ok: false, error: "UNTRUSTED_SENDER" });
  assert.equal(contents.loaded.length, 1);
});

test("the player hears only the embedded page, on YouTube Music, while it is the web player", () => {
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  h.sent.length = 0;
  const media = { title: "Song", currentTime: -3, duration: Infinity, playing: 1, artwork: 5 };
  const bytes = size => new Uint8Array(size);
  const frame = { sampleRate: 48000, fftSize: 2048, frequency: bytes(1024), left: bytes(4096), right: bytes(4096) };
  const report = event => {
    h.listeners.get("online:media-state")(event, media); h.listeners.get("online:play-intent")(event);
    h.listeners.get("online:analysis-frame")(event, frame); h.listeners.get("online:analysis-reset")(event);
  };
  report(h.app);
  report({ sender: {}, senderFrame: { url: "https://music.youtube.com/" } });
  report(h.embedded("https://accounts.google.com/"));
  report({ ...h.embedded(), senderFrame: null });
  assert.deepEqual(h.sent, []);
  report(h.embedded());
  assert.deepEqual(h.channels(), ["browser:media", "browser:play-intent", "browser:analysis", "browser:analysis-reset"]);
  assert.deepEqual(h.sent[0][1], { title: "Song", trackId: "", artist: "", album: "YouTube Music", artwork: "", playing: true, currentTime: 0, duration: 0 });
  h.sent.length = 0;
  h.listeners.get("online:analysis-frame")(h.embedded(), { ...frame, left: bytes(8) });
  assert.deepEqual(h.sent, [], "a frame of the wrong size is dropped");
  h.emit("browser:show-login", bounds);
  h.sent.length = 0;
  report(h.embedded());
  assert.deepEqual(h.sent, [], "a sign-in view plays nothing here");
});

test("with both YouTube sources off nothing opens, loads or reloads", () => {
  const h = onlineViewHarness({ enabled: false });
  h.emit("browser:show", bounds); h.emit("browser:show-login", bounds);
  assert.equal(h.views.length, 0);
  h.state.enabled = true; h.emit("browser:show", bounds); h.state.enabled = false;
  const [view] = h.views;
  for (const channel of ["browser:show", "browser:show-login"]) {
    view.visible = true;
    h.emit(channel, bounds);
    assert.equal(view.visible, false, channel);
  }
  h.emit("browser:home"); h.emit("browser:reload");
  assert.deepEqual([view.webContents.loaded.length, view.webContents.reloads], [1, 0]);
  h.state.enabled = true;
  h.emit("browser:home"); h.emit("browser:reload");
  assert.deepEqual([view.webContents.loaded.length, view.webContents.reloads], [2, 1]);
});

test("a new page starts with the volume, output, analysis settings and zoom chosen before", async () => {
  const h = onlineViewHarness();
  h.emit("browser:volume", 2, 1);
  assert.deepEqual(await h.invoke("browser:set-output", "Speakers", false), { ok: true, deferred: true });
  h.emit("browser:analysis-config", { enabled: false, fftSize: 4096, sampleRate: 44100 });
  h.state.zoom = 1.5;
  h.emit("browser:show", { x: 10, y: 20, width: 4000, height: 300 });
  const [view] = h.views, contents = view.webContents;
  assert.equal(contents.zoom, 1.5);
  assert.deepEqual(view.bounds, { x: 15, y: 30, width: 985, height: 450 }, "page pixels become window DIP, kept inside the window");
  contents.answer = code => code.includes("enumerateDevices") ? [{ deviceId: "abc", label: "Speakers" }] : code.includes("abc") ? { ok: true } : undefined;
  contents.emit("did-finish-load"); await settle();
  assert.ok(contents.scripts.some(code => code.includes("value: 100, muted: true")));
  assert.deepEqual(contents.sent, [["online:analysis-config", { enabled: false, fftSize: 4096, sampleRate: 44100 }]]);
  assert.deepEqual(await h.invoke("browser:get-output"), { label: "Speakers", deviceId: "abc" });
  h.online.setZoomFactor(1.25);
  assert.equal(contents.zoom, 1.25);
  contents.destroyed = true;
  h.online.setZoomFactor(2);
  assert.equal(contents.zoom, 1.25, "a destroyed page is left alone");
});

test("search and media actions need a live page; only a pause reaches it", async () => {
  const h = onlineViewHarness();
  assert.equal(h.online.openSearch("lofi"), false);
  assert.deepEqual(await h.invoke("browser:media-action", "pause"), { ok: true });
  assert.equal((await h.invoke("browser:media-action", "play")).ok, false);
  h.emit("browser:show", bounds);
  const contents = h.views[0].webContents;
  assert.equal(h.online.openSearch("lofi hip hop"), true);
  assert.equal(contents.loaded.at(-1), "https://music.youtube.com/search?q=lofi%20hip%20hop");
  contents.answer = () => ({ ok: true, playing: false });
  assert.equal((await h.invoke("browser:media-action", "next")).ok, false);
  assert.equal(contents.scripts.length, 0);
  assert.deepEqual(await h.invoke("browser:media-action", "pause"), { ok: true, playing: false });
  assert.match(contents.scripts[0], /const action = "pause";/);
  assert.doesNotThrow(() => new Function(`return ${contents.scripts[0].trim()}`), "the page gets a script that parses");
});

test("while the window resizes the view hides, then asks the page once for its new place", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = onlineViewHarness();
  h.emit("browser:show", bounds);
  h.sent.length = 0;
  h.online.scheduleBoundsResync(); h.online.scheduleBoundsResync();
  assert.equal(h.views[0].visible, false);
  t.mock.timers.tick(89);
  assert.deepEqual(h.sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.sent, [["browser:sync-bounds"]]);
});
