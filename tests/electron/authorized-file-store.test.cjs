const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AuthorizedFileStore } = require("../../dist-electron/security/AuthorizedFileStore.js");
const { LocalMediaAccessPolicy } = require("../../dist-electron/security/ElectronSecurity.js");

function withTempDirectory(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-grants-"));
  try { return run(directory); }
  finally {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("explicit file grants survive a restart through the store", () => withTempDirectory(base => {
  const storePath = path.join(base, "authorized-files-v1.json");
  const outside = path.join(base, "outside.flac");
  fs.writeFileSync(outside, "audio");

  const firstPolicy = new LocalMediaAccessPolicy();
  const firstStore = new AuthorizedFileStore(storePath);
  firstStore.load();
  firstPolicy.onFileAuthorized = file => firstStore.record(file);
  firstPolicy.authorizeFile(outside);
  firstStore.flush();

  const restartedPolicy = new LocalMediaAccessPolicy();
  assert.equal(restartedPolicy.isAllowed(outside), false, "grants are not implicit after a restart");
  const restartedStore = new AuthorizedFileStore(storePath);
  restartedStore.load().forEach(file => restartedPolicy.authorizeFile(file));
  assert.equal(restartedPolicy.isAllowed(outside), true);
  assert.equal(restartedPolicy.hasExplicitGrant(outside), true);
}));

test("a missing file is not granted but its persisted grant survives (unplugged drive)", () => withTempDirectory(base => {
  const storePath = path.join(base, "authorized-files-v1.json");
  const kept = path.join(base, "kept.mp3");
  const offline = path.join(base, "offline.mp3");
  fs.writeFileSync(kept, "audio");
  fs.writeFileSync(storePath, JSON.stringify({ version: 1, files: [kept, offline] }));

  const policy = new LocalMediaAccessPolicy();
  const store = new AuthorizedFileStore(storePath);
  const persisted = store.load();
  persisted.forEach(file => policy.authorizeFile(file));
  store.reset(persisted);
  store.flush();
  assert.equal(policy.isAllowed(offline), false);
  assert.deepEqual(new AuthorizedFileStore(storePath).load(), [kept, offline]);

  // The drive comes back: the next launch grants it again.
  fs.writeFileSync(offline, "audio");
  const relaunched = new LocalMediaAccessPolicy();
  new AuthorizedFileStore(storePath).load().forEach(file => relaunched.authorizeFile(file));
  assert.equal(relaunched.isAllowed(offline), true);
}));

test("reset dedupes Windows paths case-insensitively, keeping the newest spelling", () => withTempDirectory(base => {
  const storePath = path.join(base, "authorized-files-v1.json");
  const store = new AuthorizedFileStore(storePath);
  store.reset([path.join(base, "A.mp3"), path.join(base, "b.mp3"), path.join(base, "a.mp3")]);
  assert.deepEqual(store.list(), [path.join(base, "b.mp3"), path.join(base, "a.mp3")]);
}));

test("only new external grants are reported; library files and missing files are not", () => withTempDirectory(base => {
  const library = path.join(base, "library");
  fs.mkdirSync(library);
  const inLibrary = path.join(library, "song.flac");
  const outside = path.join(base, "dropped.wav");
  fs.writeFileSync(inLibrary, "audio");
  fs.writeFileSync(outside, "audio");

  const reported = [];
  const policy = new LocalMediaAccessPolicy();
  policy.registerRoot(library);
  policy.onFileAuthorized = file => reported.push(file);
  policy.authorizeFile(inLibrary);
  policy.authorizeFile(path.join(base, "missing.wav"));
  policy.authorizeFile("relative.wav");
  policy.authorizeFile(outside);
  policy.authorizeFile(outside);
  assert.deepEqual(reported, [outside]);
}));

test("folder protection still blocks a persisted grant", () => withTempDirectory(base => {
  const hidden = path.join(base, "hidden");
  fs.mkdirSync(hidden);
  const file = path.join(hidden, "private.flac");
  fs.writeFileSync(file, "audio");

  const policy = new LocalMediaAccessPolicy();
  policy.authorizeFile(file);
  policy.blocked = candidate => candidate.startsWith(hidden);
  assert.equal(policy.hasExplicitGrant(file), true);
  assert.equal(policy.isAllowed(file), false);
}));

test("the store keeps the most recent grants up to its limit and tolerates damage", () => withTempDirectory(base => {
  const storePath = path.join(base, "authorized-files-v1.json");
  const store = new AuthorizedFileStore(storePath, 3);
  store.load();
  for (const name of ["a", "b", "c", "d"]) store.record(path.join(base, `${name}.mp3`));
  store.record(path.join(base, "b.mp3"));
  store.flush();
  assert.deepEqual(new AuthorizedFileStore(storePath, 3).load(), ["c", "d", "b"].map(name => path.join(base, `${name}.mp3`)));

  fs.writeFileSync(storePath, "{ not json");
  assert.deepEqual(new AuthorizedFileStore(storePath).load(), []);
  fs.writeFileSync(storePath, JSON.stringify({ version: 1, files: ["relative.mp3", 7, path.join(base, "ok.mp3")] }));
  assert.deepEqual(new AuthorizedFileStore(storePath).load(), [path.join(base, "ok.mp3")]);
}));

test("open-files skips paths without a grant instead of failing the whole batch", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../electron/ipc/libraryIpc.ts"), "utf8");
  const start = source.indexOf('ipcMain.handle("library:open-files"'), end = source.indexOf('return { tracks, errors: errors.slice(0, 20), unauthorized, unchanged };');
  assert.ok(start > 0 && end > start);
  const handler = source.slice(start, end);
  assert.doesNotMatch(handler, /未授权的外部音频路径/);
  // Waits for startup root registration instead of reloading the snapshot per call.
  // The check is asynchronous and bounded: a synchronous one froze the window for
  // 23 s restoring a queue on a network drive.
  assert.match(handler, /await libraryRootsReady;[\s\S]{0,200}const checked = await mapLimited\(visiblePaths, OPEN_FILES_CONCURRENCY,\s*async sourcePath => \(await localMediaAccess\?\.isAllowedAsync\(sourcePath\)\) \? null : sourcePath\);/);
  assert.doesNotMatch(handler, /\.isAllowed\(/);
  assert.doesNotMatch(handler, /getSnapshot/);
  // Up to 20,000 paths: existence is checked asynchronously per file, never
  // with a synchronous stat of every path on the main process.
  assert.match(handler, /externalAudioPathCandidates\(requestedPaths\)/);
  assert.doesNotMatch(handler, /externalAudioPaths\(|statSync/);
  assert.match(handler, /const stat = await fs\.promises\.stat\(sourcePath\)\.catch\(\(\) => null\);\s*if \(!stat\?\.isFile\(\)\) return null;/);
  // A file the caller already knows, unchanged, is not parsed again (2.18.21).
  const skip = handler.indexOf("unchanged.push(sourcePath);");
  assert.ok(skip > 0 && skip < handler.indexOf("metadataModule.parseFile("));
  assert.match(handler, /saved\.size === stat\.size && \(saved\.mtimeMs === undefined \|\| saved\.mtimeMs === stat\.mtimeMs\)/);
  assert.match(handler, /file: \{ size: stat\.size, mtimeMs: stat\.mtimeMs \}/);
});

test("open-files' known list is validated and keyed by resolved lower-case path", () => {
  const path = require("node:path");
  const { parseKnownFiles } = require("../../dist-electron/ipc/libraryIpc.js");
  const song = path.resolve("Music", "Song.FLAC");
  const known = parseKnownFiles([{ path: song, size: 10, mtimeMs: 5.5 }, { path: "relative.flac", size: 1 },
    { path: path.resolve("a.flac"), size: -1 }, { path: path.resolve("b.flac"), size: 1.5 }, { path: path.resolve("c.flac"), size: 1, mtimeMs: "x" }, null, 7]);
  assert.deepEqual([...known], [[song.toLocaleLowerCase(), { size: 10, mtimeMs: 5.5 }]]);
  assert.equal(parseKnownFiles(undefined).size, 0);
  assert.equal(parseKnownFiles("nope").size, 0);
});

test("command-line paths keep the synchronous existence check; the candidates skip the disk", t => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { externalAudioPathCandidates, externalAudioPaths } = require("../../dist-electron/externalOpenPaths.js");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "auralis-open-paths-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const existing = path.join(directory, "a.flac");
  fs.writeFileSync(existing, "synthetic");
  fs.mkdirSync(path.join(directory, "folder.flac"));
  const argv = ["--flag", existing, existing.toUpperCase(), path.join(directory, "missing.flac"), path.join(directory, "folder.flac"), path.join(directory, "notes.txt")];
  assert.deepEqual(externalAudioPathCandidates(argv).map(file => file.toLowerCase()),
    [existing, path.join(directory, "missing.flac"), path.join(directory, "folder.flac")].map(file => file.toLowerCase()));
  assert.deepEqual(externalAudioPaths(argv).map(file => file.toLowerCase()), [existing.toLowerCase()]);
});

test("main registers persisted library folders at startup, before the window opens", () => {
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../electron/main.ts"), "utf8");
  assert.match(main, /const libraryRootsReady: Promise<void> = libraryService\.getSnapshot\(\)\s*\.then\(result => \{ \(result\.snapshot\?\.folders \|\| \[\]\)\.forEach\(folder => localMediaAccess\?\.registerRoot\(folder\)\); \}\)/);
  const startup = main.slice(main.indexOf("const libraryRootsReady"));
  assert.ok(startup.indexOf("await Promise.race([libraryRootsReady") < startup.indexOf("\n  createWindow();"));
  assert.match(main, /authorisedAudio, prepareLocalSource, writeLog, libraryRootsReady/);
});
