const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  LocalMediaAccessPolicy,
  pathIsContained,
  safeExternalUrl,
  sameOriginNavigation
} = require("../../dist-electron/security/ElectronSecurity.js");
const {
  parseAbsolutePath,
  parseCommandMeta,
  parseLegacyMutation,
  parsePathList,
  parseRescanRequest
} = require("../../dist-electron/library/validation/LibraryIpcValidator.js");

function withTempDirectory(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "auralis-security-"));
  try { return run(directory); }
  finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test("local media policy accepts registered roots and rejects siblings or traversal", () => withTempDirectory(base => {
  const root = path.join(base, "Music");
  const sibling = path.join(base, "Music-Evil");
  fs.mkdirSync(root);
  fs.mkdirSync(sibling);
  const inside = path.join(root, "album", "song.flac");
  const outside = path.join(sibling, "secret.flac");
  fs.mkdirSync(path.dirname(inside));
  fs.writeFileSync(inside, "audio");
  fs.writeFileSync(outside, "secret");

  const policy = new LocalMediaAccessPolicy();
  policy.registerRoot(root);
  assert.equal(policy.isRegisteredRoot(root), true);
  assert.equal(policy.isRegisteredRoot(sibling), false);
  assert.equal(policy.isAllowed(inside), true);
  assert.equal(policy.isAllowed(outside), false);
  assert.equal(pathIsContained(path.join(root, "..", "Music-Evil", "secret.flac"), root), false);
}));

test("local media policy supports app cache directories and explicit file grants", () => withTempDirectory(base => {
  const cache = path.join(base, "cache");
  const dropped = path.join(base, "dropped.wav");
  const denied = path.join(base, "denied.wav");
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, "cover.jpg"), "image");
  fs.writeFileSync(dropped, "audio");
  fs.writeFileSync(denied, "audio");

  const policy = new LocalMediaAccessPolicy();
  policy.registerApplicationDirectory(cache);
  policy.authorizeFile(dropped);
  assert.equal(policy.isAllowed(path.join(cache, "cover.jpg")), true);
  assert.equal(policy.isAllowed(dropped), true);
  assert.equal(policy.isAllowed(denied), false);
}));

test("a check resolves only the requested path, once; the async check never blocks", async () => {
  // 7–11 synchronous real-path lookups per path froze the window for 23 s
  // restoring a queue on a network drive (2.18.16).
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "auralis-security-"));
  const realpathSync = fs.realpathSync.native;
  const realpath = fs.promises.realpath;
  try {
    const roots = ["A", "B", "C", "D"].map(name => path.join(base, name));
    [...roots, path.join(base, "cache")].forEach(directory => fs.mkdirSync(directory));
    const song = path.join(roots[3], "song.flac");
    fs.writeFileSync(song, "audio");
    const policy = new LocalMediaAccessPolicy();
    roots.forEach(root => policy.registerRoot(root));
    policy.registerApplicationDirectory(path.join(base, "cache"));
    let syncLookups = 0, asyncLookups = 0;
    fs.realpathSync.native = (...args) => { syncLookups++; return realpathSync(...args); };
    fs.promises.realpath = (...args) => { asyncLookups++; return realpath(...args); };
    assert.equal(policy.isAllowed(song), true);
    assert.equal(syncLookups, 1, "the registered folders are not resolved again");
    syncLookups = 0;
    assert.equal(await policy.isAllowedAsync(song), true);
    assert.equal(await policy.isAllowedAsync(path.join(base, "elsewhere.flac")), false);
    assert.equal(await policy.isAllowedAsync(path.join(roots[0], "..", "outside.flac")), false);
    assert.equal(await policy.isAllowedAsync("relative.flac"), false);
    assert.equal(syncLookups, 0, "the async check does no synchronous disk access");
    assert.equal(asyncLookups, 3);
    // Batches (cover and film matching, up to 1000 tracks) check every path without blocking.
    assert.equal(await policy.allAllowedAsync([song, song, song]), true);
    assert.equal(await policy.allAllowedAsync([song, path.join(base, "elsewhere.flac"), song]), false);
    assert.equal(await policy.allAllowedAsync([]), true);
    assert.equal(syncLookups, 0);
    policy.blocked = file => file === song;
    assert.equal(await policy.isAllowedAsync(song), false, "hidden folders stay hidden");
  } finally {
    fs.realpathSync.native = realpathSync;
    fs.promises.realpath = realpath;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("a library folder that was offline when registered is accepted once it can be resolved", async () => withTempDirectoryAsync(async base => {
  // A network drive connecting after start-up: the folder is kept as typed and
  // tried again (at most every few seconds) until its real path can be read.
  const root = path.join(base, "NAS");
  const policy = new LocalMediaAccessPolicy();
  policy.registerRoot(root);
  fs.mkdirSync(root);
  const song = path.join(root, "song.flac");
  fs.writeFileSync(song, "audio");
  assert.equal(await policy.isAllowedAsync(song), true);
  assert.equal(policy.isAllowed(song), true);
  // Symbolic links out of a folder are still refused: containment is on real paths.
  const outside = path.join(base, "secret.flac");
  fs.writeFileSync(outside, "secret");
  try { fs.symlinkSync(outside, path.join(root, "link.flac")); }
  catch { return; /* creating symbolic links needs developer mode on Windows */ }
  assert.equal(await policy.isAllowedAsync(path.join(root, "link.flac")), false);
}));

async function withTempDirectoryAsync(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "auralis-security-"));
  try { return await run(directory); }
  finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test("external URL and navigation validation reject executable or credentialed URLs", () => {
  assert.equal(safeExternalUrl("https://example.com/music?q=1"), true);
  assert.equal(safeExternalUrl("http://localhost:41739"), true);
  for (const value of [
    "javascript:alert(1)",
    "file:///C:/Windows/win.ini",
    "data:text/html,pwned",
    "https://user:pass@example.com/"
  ]) assert.equal(safeExternalUrl(value), false);
  assert.equal(sameOriginNavigation("http://localhost:41739/library", "http://localhost:41739"), true);
  assert.equal(sameOriginNavigation("http://localhost.evil:41739/", "http://localhost:41739"), false);
});

test("library IPC validators enforce command metadata and absolute bounded paths", () => withTempDirectory(base => {
  assert.deepEqual(parseCommandMeta({ requestId: "request-1", expectedRevision: 3 }), {
    requestId: "request-1", expectedRevision: 3
  });
  assert.equal(parseAbsolutePath(base), path.resolve(base));
  assert.deepEqual(parsePathList([base]), [path.resolve(base)]);
  assert.deepEqual(parseRescanRequest({ folders: [base], meta: { requestId: "scan-1" } }).folders, [path.resolve(base)]);
  assert.throws(() => parseCommandMeta({ requestId: "" }), /requestId/);
  assert.throws(() => parseCommandMeta({ requestId: "x", expectedRevision: -1 }), /expectedRevision/);
  assert.throws(() => parseAbsolutePath("relative/music"), /invalid/);
  assert.throws(() => parsePathList(new Array(10001).fill(base)), /invalid/);
}));

test("legacy mutation validation rejects malformed tracks and normalizes folder paths", () => withTempDirectory(base => {
  const track = {
    id: "track-1", name: "Song", artist: "Artist", album: "Album",
    url: "auralis-media://local/song", format: "FLAC", size: 10
  };
  const parsed = parseLegacyMutation({ tracks: [track], folders: [base], meta: { requestId: "legacy-1" } });
  assert.deepEqual(parsed.folders, [path.resolve(base)]);
  assert.throws(() => parseLegacyMutation({ tracks: [{}], folders: [base], meta: { requestId: "bad" } }), /invalid legacy Track/);
  assert.throws(() => parseLegacyMutation({ tracks: [track], folders: ["relative"], meta: { requestId: "bad-path" } }), /invalid/);
}));
