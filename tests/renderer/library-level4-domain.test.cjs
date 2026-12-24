const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");

const V1 = "auralis.library.favorites.v1", V2 = "auralis.library.favorites.v2";
const mediaId = "a1".repeat(32);

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("renderer Track compatibility surface carries stable domain identity", () => {
  const types = read("src/types/audio.ts");
  assert.match(types, /mediaId\?: string/);
  assert.match(types, /location\?: \{ rootId: string; sourcePath: string; canonicalPath: string \}/);
  assert.match(types, /artists: Array<\{ artistId: string; name: string \}>/);
  assert.match(types, /albumArtist\?: string/);
  assert.match(types, /compilation\?: boolean/);
});

test("favorites migrate from path keys to mediaId keys without deleting the legacy backup", async () => {
  const track = { ...makeTrack("A"), sourcePath: "C:/A.flac", mediaId };
  const v1 = JSON.stringify(["path:c:\\a.flac", "path:c:\\gone.flac", "media:short", `media:${"A1".repeat(32)}`]);
  const { store, exports, persisted } = loadPlayerStore({ initialStorage: [[V1, v1]], desktop: { library: {
    load: async () => ({ status: "ok", tracks: [track], folders: [], revision: 1 }), loadDerivedIndex: async () => null
  } } });
  assert.equal(exports.favoriteTrackKey(track), `media:${mediaId}`);
  assert.deepEqual(store.getState().favoriteTrackKeys, ["path:c:\\a.flac", "path:c:\\gone.flac"], "only whole media ids are keys");
  await store.getState().hydrateLibrary();
  assert.deepEqual(store.getState().favoriteTrackKeys, [`media:${mediaId}`, "path:c:\\gone.flac"]);
  assert.deepEqual(JSON.parse(persisted.get(V2)), [`media:${mediaId}`]);
  assert.equal(persisted.get(V1), v1);
});

test("v2 favorites stay authoritative after an unfavorite and restart", () => {
  const track = { ...makeTrack("A"), mediaId };
  const first = loadPlayerStore({ initialStorage: [[V1, JSON.stringify(["path:c:\\a.flac"])], [V2, JSON.stringify([`media:${mediaId}`])]] });
  assert.deepEqual(first.store.getState().favoriteTrackKeys, [`media:${mediaId}`], "the v1 backup is not merged in");
  first.store.getState().toggleFavoriteTrack(track);
  assert.equal(first.persisted.get(V2), "[]");
  assert.deepEqual(loadPlayerStore({ initialStorage: [...first.persisted] }).store.getState().favoriteTrackKeys, [], "an empty v2 list still wins over v1");
});
