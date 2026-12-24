const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { readPlayerStoreSource } = require("./helpers/playerStoreSource.cjs");

const root = path.resolve(__dirname, "../..");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");
const read = relative => relative === "electron/main.ts" ? readMainProcessSource() : fs.readFileSync(path.join(root, relative), "utf8");

test("Level 3 bridge imports legacy browser state through Main and keeps original keys", async () => {
  const main = read("electron/main.ts");
  const preload = read("electron/preload.ts");
  assert.match(main, /ipcMain\.handle\("library:import-legacy-state"/);
  assert.match(main, /libraryService\.importLegacyState/);
  assert.match(preload, /importLegacyState:[\s\S]*library:import-legacy-state/);
  const original = [["auralis.library.tracks", JSON.stringify([{ id: "old" }])], ["auralis.library.folders", JSON.stringify(["K:\\Music"])]];
  const steps = [];
  const desktop = { library: {
    importLegacyState: async (tracks, folders, meta) => { steps.push({ tracks, folders }); assert.ok(meta.requestId); await null; steps.push("imported"); return { status: "imported", sourceHash: "hash", revision: 4 }; },
    load: async () => { steps.push("load"); return { status: "ok", tracks: [], folders: [], revision: 4 }; }, loadDerivedIndex: async () => null
  } };
  const { store, persisted } = loadPlayerStore({ initialStorage: original, desktop });
  await store.getState().hydrateLibrary();
  assert.deepEqual(steps, [{ tracks: [{ id: "old" }], folders: ["K:\\Music"] }, "imported", "load"], "the library loads once the import is done");
  const marker = JSON.parse(persisted.get("auralis.library.legacy-import.v2"));
  assert.deepEqual([marker.sourceHash, marker.revision], ["hash", 4]);
  for (const [key, value] of original) assert.equal(persisted.get(key), value, key);
  // The marker keeps the next start from importing again.
  steps.length = 0;
  await loadPlayerStore({ initialStorage: [...persisted], desktop }).store.getState().hydrateLibrary();
  assert.deepEqual(steps, ["load"]);
});

test("a lost library index is imported again from the browser state, which is never deleted", async () => {
  const original = [["auralis.library.tracks", JSON.stringify([{ id: "old" }])], ["auralis.library.folders", JSON.stringify(["K:\\Music"])]];
  for (const lost of ["empty", "error"]) for (const status of ["imported", "unchanged"]) {
    const steps = [];
    const { store, persisted } = loadPlayerStore({ initialStorage: [...original, ["auralis.library.legacy-import.v2", "{}"]], desktop: { library: {
      importLegacyState: async tracks => { steps.push(tracks); return { status, sourceHash: "hash", revision: 5 }; },
      load: async () => { steps.push("load"); return { status: steps.length === 1 ? lost : "ok", tracks: [], folders: ["K:\\Music"], revision: 5 }; },
      loadDerivedIndex: async () => null
    } } });
    await store.getState().hydrateLibrary();
    assert.deepEqual(steps, ["load", [{ id: "old" }], "load"], `${lost}, ${status}`);
    assert.deepEqual(store.getState().libraryFolders, ["K:\\Music"]);
    for (const [key, value] of original) assert.equal(persisted.get(key), value, `${key} after ${lost}, ${status}`);
  }
  assert.doesNotMatch(readPlayerStoreSource(),
    /localStorage\.removeItem\((?:LEGACY_LIBRARY_(?:TRACKS|FOLDERS)_KEY|FAVORITES_STORAGE_KEY|["']auralis\.library\.(?:tracks|folders|favorites\.v1)["'])/);
});

test("schema v2 migration is wired before renderer load and exposes every failpoint", () => {
  const main = read("electron/main.ts");
  const service = read("electron/library/LibraryService.ts");
  const migrator = read("electron/library/migration/LibraryMigrator.ts");
  assert.match(main, /new LibraryMigrator/);
  assert.match(service, /this\.migrator \? this\.migrator\.ensureMigrated\(\)/);
  for (const point of [
    "AFTER_LEGACY_READ", "AFTER_TRANSFORM", "AFTER_TMP_WRITE", "AFTER_REVISION_COMMIT",
    "BEFORE_MIGRATION_MARKER", "AFTER_MIGRATION_MARKER", "BEFORE_IPC_ACK"
  ]) assert.match(main + migrator, new RegExp(point));
});
