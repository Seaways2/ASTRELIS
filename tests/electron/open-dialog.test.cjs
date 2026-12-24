const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Outside Electron, its module is only the path of the program.
let profile, answer, asked;
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
  app: { getPath: () => profile },
  dialog: { showOpenDialog: async (_window, options) => { asked.push(options); return answer; } }
} };
const { openDialog } = require("../../dist-electron/openDialog");

function setup(t) {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-open-dialog-"));
  asked = [];
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const music = path.join(profile, "Music", "Album");
  fs.mkdirSync(music, { recursive: true });
  return music;
}
const pick = (...filePaths) => { answer = { canceled: false, filePaths }; };

test("the next dialog starts where the last file was picked", async t => {
  const music = setup(t);
  pick(path.join(music, "1.flac"));
  assert.deepEqual(await openDialog({}, { title: "a", properties: ["openFile"] }), answer);
  assert.equal(asked[0].defaultPath, undefined, "nothing picked yet");
  await openDialog({}, { title: "b" });
  assert.equal(asked[1].defaultPath, music);
  assert.equal(asked[1].title, "b");
});

test("after a folder it starts beside that folder", async t => {
  const music = setup(t);
  pick(music);
  await openDialog({}, { properties: ["openDirectory"] });
  await openDialog({}, {});
  assert.equal(asked[1].defaultPath, path.dirname(music));
});

test("a cancelled dialog and a caller's own path change nothing", async t => {
  const music = setup(t);
  pick(path.join(music, "1.flac"));
  await openDialog({}, {});
  answer = { canceled: true, filePaths: [] };
  await openDialog({}, { defaultPath: profile });
  assert.equal(asked[1].defaultPath, profile);
  await openDialog({}, {});
  assert.equal(asked[2].defaultPath, music);
});

test("a network folder that does not answer does not hold the dialog back", { timeout: 5000 }, async t => {
  const music = setup(t);
  pick(path.join(music, "1.flac"));
  await openDialog({}, {});
  t.mock.method(fs.promises, "stat", () => new Promise(() => {}));
  await openDialog({}, {});
  assert.equal(asked.length, 2);
  assert.equal(asked[1].defaultPath, undefined);
});

test("a folder that is gone is not proposed", async t => {
  const music = setup(t);
  pick(path.join(music, "1.flac"));
  await openDialog({}, {});
  fs.rmSync(music, { recursive: true });
  await openDialog({}, {});
  assert.equal(asked[1].defaultPath, undefined);
});

test("a profile that cannot be written does not lose the pick", async t => {
  setup(t);
  const real = profile;
  profile = path.join(real, "missing");
  pick("C:\\a\\b.png");
  assert.equal((await openDialog({}, {})).filePaths[0], "C:\\a\\b.png");
  profile = real;
});

test("every open dialog of the main process says where it starts", () => {
  const folder = path.resolve(__dirname, "../../electron");
  let calls = 0;
  for (const file of fs.readdirSync(folder, { recursive: true }).map(String).filter(name => name.endsWith(".ts")))
    for (const [, options] of fs.readFileSync(path.join(folder, file), "utf8").matchAll(/dialog\.showOpenDialog\(([\s\S]*?\})\)/g)) {
      calls += 1;
      assert.match(options, /defaultPath:/, `${file}: use openDialog()`);
    }
  assert.ok(calls >= 2);
});
