const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");
const { readPlayerStoreSource } = require("./helpers/playerStoreSource.cjs");

const root = path.resolve(__dirname, "../..");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");
const read = relative => relative === "electron/main.ts" ? readMainProcessSource() : fs.readFileSync(path.join(root, relative), "utf8");

test("Main is the only library writer and all writes enter LibraryService", () => {
  const main = read("electron/main.ts");
  const service = read("electron/library/LibraryService.ts");
  assert.match(main, /new LibraryService\(/);
  assert.match(main, /new JsonLibraryRepository\(/);
  assert.match(main, /libraryService\.commitLegacySnapshot/);
  assert.match(service, /private writeTail: Promise<void> = Promise\.resolve\(\)/);
  assert.match(service, /this\.writeTail\.then\(operation, operation\)/);
  assert.doesNotMatch(main, /music-library\.json\.tmp/);
  assert.doesNotMatch(main, /fs\.promises\.rm\(libraryIndexPath\(\)/);
});

test("Level 1 await guarantees remain while Level 2 uses Main-side scan commands", async () => {
  const store = readPlayerStoreSource();
  const preload = read("electron/preload.ts");
  assert.doesNotMatch(store, /window\.desktop\.library\.save/);
  assert.doesNotMatch(store, /void window\.desktop\?\.library\.save/);
  // Both commands name the revision they start from, wait for Main and take over
  // the revision it committed; after a conflict the library is loaded again.
  for (const command of ["importLibraryFolder", "rescanLibrary"]) {
    const calls = [];
    let answer;
    const result = (status, revision) => ({ mutation: { status, error: { message: "changed elsewhere" } }, revision,
      scan: { roots: [], failures: [], tracks: [] }, folders: ["K:\\Music"], tracks: [makeTrack(`r${revision}`)] });
    const send = (folders, meta) => { calls.push({ folders, meta }); return new Promise(resolve => { answer = resolve; }); };
    const h = loadPlayerStore({ desktop: { library: { onScanProgress: () => () => {}, chooseFolder: meta => send(null, meta), rescan: send,
      load: async () => ({ status: "ok", tracks: [makeTrack("reloaded")], folders: ["K:\\Music"], revision: 9 }), loadDerivedIndex: async () => null } } });
    const s = () => h.store.getState();
    h.store.setState({ libraryRevision: 7, libraryFolders: ["K:\\Music"] });
    let running = s()[command]();
    assert.equal(calls[0].meta.expectedRevision, 7, command);
    assert.ok(calls[0].meta.requestId, command);
    if (command === "rescanLibrary") assert.deepEqual(calls[0].folders, ["K:\\Music"]);
    assert.deepEqual([s().libraryScanning, s().libraryRevision], [true, 7], `${command} waits for Main`);
    answer(result("committed", 8));
    await running;
    assert.deepEqual([s().libraryScanning, s().libraryRevision, s().libraryTracks[0].id, s().libraryError], [false, 8, "r8", ""], command);
    running = s()[command]();
    assert.equal(calls[1].meta.expectedRevision, 8, command);
    assert.notEqual(calls[1].meta.requestId, calls[0].meta.requestId, command);
    answer(result("conflict", 8));
    await running;
    assert.deepEqual([s().libraryScanning, s().libraryRevision, s().libraryTracks[0].id, s().libraryError], [false, 9, "reloaded", "changed elsewhere"], command);
  }
  assert.match(preload, /requestId: string; expectedRevision\?: number/);
  assert.match(preload, /ipcRenderer\.invoke\("library:rescan"/);
});

test("Repository uses immutable checksummed revisions and unique temporary files", () => {
  const repository = read("electron/library/repository/JsonLibraryRepository.ts");
  const validator = read("electron/library/validation/LibraryValidator.ts");
  assert.match(repository, /revisionsDirectory/);
  assert.match(repository, /String\(revision\)\.padStart\(10, "0"\) \+ "\.json"/);
  assert.match(repository, /finalPath \+ "\.tmp\." \+ crypto\.randomUUID\(\)/);
  assert.match(repository, /handle\.sync\(\)/);
  assert.match(repository, /readRevision\(nextRevision\)/);
  assert.match(repository, /retentionCount = Math\.max\(3/);
  assert.match(validator, /createHash\("sha256"\)/);
  assert.match(validator, /revision checksum does not match/);
});
