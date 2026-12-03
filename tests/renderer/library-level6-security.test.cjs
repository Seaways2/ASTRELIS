const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");
const read = relative => relative === "electron/main.ts" ? readMainProcessSource() : fs.readFileSync(path.join(root, relative), "utf8");

test("Main Window blocks renderer navigation and validates external URLs", () => {
  const main = read("electron/main.ts");
  assert.match(main, /webContents\.setWindowOpenHandler/);
  assert.match(main, /webContents\.on\("will-navigate"/);
  assert.match(main, /safeExternalUrl\(url\)/);
  assert.match(main, /sameOriginNavigation\(url, devUrl\)/);
});

test("local media protocol requires an authorization policy grant", () => {
  const main = read("electron/main.ts");
  const security = read("electron/security/ElectronSecurity.ts");
  assert.match(main, /protocol\.handle\("auralis-media"/);
  // Asynchronous, as are the existence check and the stat: every cover and audio
  // request passes here, and a network drive answers in 20–150 ms.
  assert.match(main, /!\(await localMediaAccess\?\.isAllowedAsync\(filePath\)\)/);
  assert.match(main, /const stat = await fs\.promises\.stat\(filePath\)\.catch\(\(\) => null\);/);
  // Only the auralis-media handler: the online stream handler has its own method check.
  const start = main.indexOf('protocol.handle("auralis-media", async request =>');
  const handler = main.slice(start, main.indexOf("const onlineStream = createOnlineStreamHandler(", start));
  assert.ok(start >= 0 && handler.length > 200, "the media handler is asynchronous");
  assert.doesNotMatch(handler, /existsSync|statSync|\.isAllowed\(|auralis-online|auralis-netease/);
  assert.match(handler, /\(request\.method !== "GET" && request\.method !== "HEAD"\)/);
  assert.match(security, /fs\.realpathSync\.native/);
  assert.match(security, /path\.relative/);
});

test("embedded online audio bridge stays restricted to YouTube Music", () => {
  const main = read("electron/main.ts");
  const preload = read("electron/online-preload.ts");
  assert.match(preload, /TRUSTED_ONLINE_ORIGIN = "https:\/\/music\.youtube\.com"/);
  assert.match(preload, /isTrustedOnlinePage\(\)/);
  assert.match(main, /trustedOnlineIpcSender/);
  assert.match(main, /senderFrame\.url/);
  assert.match(main, /frames > 16384/);
});

test("embedded NetEase API runs no local HTTP server and keeps cookies out of request URLs", () => {
  const api = read("electron/neteaseApi.ts");
  const cookie = read("electron/neteaseCookie.ts");
  // N09: the package's Express server (no auth, reflected CORS, uploads, proxy=) is never started.
  assert.doesNotMatch(api, /serveNcmApi|\.listen\(|createServer|fetch\(/);
  assert.match(api, /normalizeNeteaseCookieHeader\(cookie\)/);
  assert.match(api, /cookie: includeCookie && apiCookie \? neteaseCookieObject\(apiCookie\) : \{\}/);
  assert.match(cookie, /replace\(\/;\\s\*\/g, "; "\)/);
  assert.doesNotMatch(api, /cookie=\$\{encodeURIComponent\(apiCookie\)\}/);
});

test("online sources run no local HTTP server and keep cookies out of URLs", () => {
  const folder = path.join(root, "electron/online");
  const files = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts")) files.push(full);
    }
  };
  walk(folder);
  assert.ok(files.length >= 8, "electron/online/** is scanned");
  for (const file of [...files, path.join(root, "electron/ipc/onlineSourceIpc.ts")]) {
    const source = fs.readFileSync(file, "utf8");
    const name = path.relative(root, file);
    assert.doesNotMatch(source, /serveNcmApi|startService|createServer|\.listen\(/, `${name} starts no server`);
    assert.doesNotMatch(source, /cookie=\$\{/i, `${name} puts no cookie into a URL`);
    // Upstream API packages load on first use, never while the main process starts.
    assert.doesNotMatch(source, /^(?:const|let|var) .*= require\(/m, `${name} has no top-level require`);
    // The YouTube stream source's ESM packages too: only types are imported statically, the code through importEsm.
    assert.doesNotMatch(source, /^import (?!type )[^;]*from "(?:youtubei\.js|bgutils-js|googlevideo)/m, `${name} imports no YouTube package statically`);
  }
  // The stream address has a provider and an id, nothing else.
  const protocol = fs.readFileSync(path.join(folder, "streamProtocol.ts"), "utf8");
  assert.match(protocol, /createOnlineStreamUrl = \(provider: string, id: string\) => `\$\{ONLINE_STREAM_SCHEME\}:\/\/\$\{provider\}\/\$\{encodeURIComponent\(id\)\}`/);
  assert.match(protocol, /parsed\.search \|\| parsed\.hash/);
});

test("library IPC payloads cross runtime validators before services", () => {
  const main = read("electron/main.ts");
  for (const validator of ["parseCommandMeta", "parseAbsolutePath", "parsePathList", "parseRescanRequest", "parseLegacyMutation"])
    assert.match(main, new RegExp(`${validator}\\(`));
  assert.match(main, /library:authorize-dropped-file/);
  assert.match(main, /event\.sender !== mainWindow\?\.webContents/);
});

test("preload exposes command-oriented library methods but not legacy raw write or scan", () => {
  const preload = read("electron/preload.ts");
  const libraryBlock = preload.match(/library: \{[\s\S]*?\r?\n  \},\r?\n  nativeAudio:/);
  assert.ok(libraryBlock);
  assert.match(libraryBlock[0], /load:/);
  assert.match(libraryBlock[0], /chooseFolder:/);
  assert.match(libraryBlock[0], /rescan:/);
  assert.doesNotMatch(libraryBlock[0], /\bsave:/);
  assert.doesNotMatch(libraryBlock[0], /\bscan:/);
  assert.match(preload, /ipcRenderer\.send\("library:authorize-dropped-file"/);
});
