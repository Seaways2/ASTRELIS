const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, getEventListeners } = require("node:events");
const path = require("node:path");
const { LibraryScanner } = require("../../dist-electron/library/scanner/LibraryScanner");
const { ScanWaits } = require("../../dist-electron/library/scanner/ScanWaits");
const { LibraryReconciler } = require("../../dist-electron/library/reconcile/LibraryReconciler");
const { MetadataProcess } = require("../../dist-electron/library/media/MetadataProcess");
const { VideoLibraryProbe } = require("../../dist-electron/library/media/VideoLibraryProbe");

const musicRoot = "K:\\Music";
const never = () => new Promise(() => {});
const dirent = (name, kind = "file") => ({ name, isDirectory: () => kind === "directory", isFile: () => kind === "file" });
const directoryStat = { isDirectory: () => true, size: 0 };
const fileStat = { isDirectory: () => false, size: 1234, mtimeMs: 1 };
const tags = title => ({ common: { title, artist: "Artist", album: "Album", track: {}, disk: {} }, format: { container: "FLAC", duration: 10 } });
const base = track => path.win32.basename(track.sourcePath || track.path);

/** A scanner whose own waits end after 60 ms; `files` may be a list or a readdir function. */
function scannerFor(files, { parseFile, stat, ...options } = {}) {
  return new LibraryScanner({
    artworkDirectory: "C:\\Auralis\\artwork", mediaUrl: filePath => "media:" + filePath, audioExtensions: new Set([".flac"]),
    metadataLoader: async () => ({ parseFile: parseFile || (async filePath => tags(path.win32.basename(filePath))) }),
    fileFingerprint: async filePath => "fingerprint of " + filePath, storageStallMs: 60, waitTickMs: 10,
    fileSystem: {
      stat: async filePath => stat?.(filePath) ?? (filePath === musicRoot ? directoryStat : fileStat),
      readdir: typeof files === "function" ? files : async () => files.map(file => dirent(file)),
      async mkdir() {}, async writeFile() {}, existsSync: () => false
    },
    ...options
  });
}

/** The tag reader itself, with processes that stay well: files named "stuck" never answer. */
function tagReader(t) {
  const reader = new MetadataProcess({
    log: () => {}, heartbeatMs: 10, stallMs: 60, idleMs: 20,
    spawn: () => {
      const child = new EventEmitter(), beat = setInterval(() => child.emit("message", { alive: true }), 10);
      child.kill = () => clearInterval(beat);
      child.postMessage = ({ id, filePath }) => {
        if (!filePath.includes("stuck")) setImmediate(() => child.emit("message", { id, tags: tags(path.win32.basename(filePath)) }));
      };
      return child;
    }
  });
  t.after(() => reader.dispose());
  return { metadataLoader: async () => reader };
}

const libraryOf = scan => new LibraryReconciler().reconcile({ tracks: [], folders: [musicRoot] }, scan, [musicRoot]).snapshot;
const rescan = (library, scan) => new LibraryReconciler().reconcile(library, scan, [musicRoot]);

test("a stuck file ends as a failure; the others are scanned and its track stays as it was", async t => {
  const files = ["a.flac", "b.flac", "stuck.flac", ...Array.from({ length: 30 }, (_, index) => `c${index}.flac`)];
  const library = libraryOf(await scannerFor(files).scanRoots([musicRoot]));
  assert.equal(library.tracks.length, 33);
  const fingerprinted = [];
  const scan = await scannerFor(files, { ...tagReader(t), fileFingerprint: async filePath => { fingerprinted.push(base({ path: filePath })); return "fingerprint of " + filePath; } })
    .scanRoots([musicRoot]);
  assert.equal(scan.tracks.length, 32);
  assert.equal(scan.roots[0].status, "partial", "a file nothing is known about must never authorise deletion");
  assert.deepEqual(scan.failures.map(item => [item.stage, base(item), item.code]), [["metadata", "stuck.flac", "METADATA_TIMEOUT"]]);
  assert.match(scan.failures[0].message, /no data arrived/);
  assert.ok(!fingerprinted.includes("stuck.flac"), "it is not read again for its fingerprint");
  const result = rescan(library, scan);
  assert.deepEqual([result.removed, result.added], [[], []]);
  const stuck = list => list.find(track => track.sourcePath.endsWith("stuck.flac"));
  assert.deepEqual(stuck(result.snapshot.tracks), stuck(library.tracks));
});

for (const [name, stage, options] of [
  ["stat", "stat", { stat: filePath => filePath.endsWith("stuck.flac") ? never() : undefined }],
  ["fingerprint", "stat", { fileFingerprint: filePath => filePath.endsWith("stuck.flac") ? never() : Promise.resolve("f") }]
]) test(`a ${name} that never returns ends as a failure too`, async () => {
  const scan = await scannerFor(["a.flac", "stuck.flac", "z.flac"], options).scanRoots([musicRoot]);
  assert.deepEqual(scan.tracks.map(base), ["a.flac", "z.flac"]);
  assert.deepEqual(scan.failures.map(item => [item.stage, base(item), item.code]), [[stage, "stuck.flac", "SCAN_TIMEOUT"]]);
  assert.equal(scan.roots[0].status, "partial");
});

test("a folder that never lists is skipped, the ones beside it are scanned", async () => {
  const readdir = directory => directory === musicRoot ? Promise.resolve([dirent("stuck", "directory"), dirent("good", "directory")])
    : directory.endsWith("stuck") ? never() : Promise.resolve([dirent("a.flac")]);
  const scan = await scannerFor(readdir, { stat: filePath => filePath.endsWith(".flac") ? fileStat : directoryStat }).scanRoots([musicRoot]);
  assert.deepEqual(scan.tracks.map(base), ["a.flac"]);
  assert.deepEqual(scan.roots[0].unreadableDirectories, ["K:\\Music\\stuck"]);
  assert.equal(scan.roots[0].status, "partial");
});

test("storage that goes away during the scan ends it instead of timing out file by file", async t => {
  const files = Array.from({ length: 2000 }, (_, index) => `${String(index).padStart(4, "0")}.flac`);
  const library = libraryOf(await scannerFor(files).scanRoots([musicRoot]));
  let gone = false, asked = 0;
  const scan = await scannerFor(files, {
    stat: filePath => { if (gone) { asked++; return never(); } if (filePath.endsWith("0100.flac")) gone = true; return undefined; }
  }).scanRoots([musicRoot]);
  assert.equal(scan.roots[0].status, "partial");
  assert.ok(asked < 60, `${asked} more operations were started on storage that had stopped answering`);
  assert.ok(scan.failures.some(item => item.stage === "root" && item.code === "SCAN_TIMEOUT"));
  const result = rescan(library, scan);
  assert.deepEqual(result.removed, []);
  assert.equal(result.snapshot.tracks.length, 2000);
});

test("many damaged files on storage that answers do not end the scan", async t => {
  const files = Array.from({ length: 60 }, (_, index) => index < 24 ? `a-stuck${index}.flac` : `b${index}.flac`);
  const scan = await scannerFor(files, tagReader(t)).scanRoots([musicRoot]);
  assert.equal(scan.tracks.length, 36);
  assert.equal(scan.failures.filter(item => item.code === "METADATA_TIMEOUT").length, 24);
  assert.ok(!scan.failures.some(item => item.stage === "root"));
});

const stuckEverywhere = {
  "the root": { stat: never },
  "a folder": { files: never },
  "a file's stat": { stat: filePath => filePath === musicRoot ? undefined : never() },
  "a file's tags": { parseFile: never },
  "a file's fingerprint": { fileFingerprint: never },
  "a video": { probeVideo: never, videoExtensions: new Set([".flac"]) }
};
for (const [place, { files = ["a.flac", "b.flac"], ...options }] of Object.entries(stuckEverywhere))
  test(`cancelling ends the scan at once while it waits for ${place}`, async () => {
    const controller = new AbortController();
    const scanning = scannerFor(files, { ...options, storageStallMs: 60_000 }).scanRoots([musicRoot], undefined, controller.signal);
    await new Promise(resolve => setTimeout(resolve, 30));
    const cancelledAt = Date.now();
    controller.abort();
    const scan = await scanning;
    assert.ok(Date.now() - cancelledAt < 1000);
    assert.equal(scan.roots[0].status, "cancelled");
    assert.deepEqual(scan.failures, [], "cancelling is not a failure of the files");
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    const library = libraryOf(await scannerFor(["a.flac", "b.flac"]).scanRoots([musicRoot]));
    assert.deepEqual(rescan(library, scan).removed, []);
  });

test("scanning and cancelling again and again leaves no timer, listener or process", async t => {
  const reader = tagReader(t), timers = () => process.getActiveResourcesInfo().filter(name => name === "Timeout").length;
  const scan = async cancel => {
    const controller = new AbortController();
    const scanning = scannerFor(["a.flac", "stuck.flac", "z.flac"], reader).scanRoots([musicRoot], progress => { if (cancel && progress.completed === 2) controller.abort(); }, controller.signal);
    assert.equal((await scanning).roots[0].status, cancel ? "cancelled" : "partial");
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  };
  const before = timers();
  for (let round = 0; round < 100; round++) await scan(round % 10 !== 0);
  assert.ok(timers() <= before, `${timers()} timers, ${before} before`);
});

test("the app quitting ends a scan without blaming the files it had not read", async t => {
  const { metadataLoader } = tagReader(t), reader = await metadataLoader();
  const scanning = scannerFor(["a.flac", "stuck.flac", "z.flac"], { metadataLoader }).scanRoots([musicRoot]);
  setTimeout(() => reader.dispose(), 30);
  const scan = await scanning;
  assert.equal(scan.roots[0].status, "cancelled");
  assert.deepEqual(scan.failures, []);
});

test("the time the computer sleeps is not counted against the storage", async t => {
  let slept = 0;
  const waits = new ScanWaits(undefined, 800, 10, () => Date.now() + slept);
  t.after(() => waits.close());
  let answer, ended = false;
  const waiting = waits.run(new Promise(resolve => { answer = resolve; })).finally(() => { ended = true; });
  for (let night = 0; night < 4; night++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    slept += 8 * 3600_000;
  }
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(ended, false);
  answer("back");
  assert.equal(await waiting, "back");
});

test("an operation that fails after the scan stopped waiting for it is ignored", async t => {
  const waits = new ScanWaits(undefined, 30, 10);
  t.after(() => waits.close());
  let fail;
  await assert.rejects(waits.run(new Promise((_, reject) => { fail = reject; })), { code: "SCAN_TIMEOUT" });
  fail(new Error("late"));
  await new Promise(resolve => setImmediate(resolve));
});

test("videos still in the queue are not read after the scan was cancelled", async () => {
  const probe = new VideoLibraryProbe("ffmpeg", "unused", file => file), read = [], controller = new AbortController();
  let finish;
  probe.read = file => { read.push(file); return new Promise(resolve => { finish = () => resolve({}); }); };
  const first = probe.probe("one", false, controller.signal), second = probe.probe("two", false, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  finish();
  await first;
  await assert.rejects(second, { name: "AbortError" });
  assert.deepEqual(read, ["one"]);
});
