// 2.18.40: synced lyrics for local tracks come from the .lrc beside the audio
// file, else from its tags; only the main window may ask, only for an allowed file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const lyrics = require("../../dist-electron/library/media/localLyrics.js");

function folder(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-lyrics-test-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function loadIpc() {
  const handlers = new Map();
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } };
    return originalLoad.call(this, request, ...rest);
  };
  try {
    const id = require.resolve("../../dist-electron/ipc/lyricsIpc");
    delete require.cache[id];
    return { ...require(id), handlers };
  } finally { Module._load = originalLoad; }
}

test("lyrics files decode as UTF-8, UTF-16 with a BOM, or GB18030", () => {
  const text = "[00:01.00]你好，世界";
  assert.equal(lyrics.decodeLyricsText(Buffer.from(text, "utf8")), text);
  assert.equal(lyrics.decodeLyricsText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")])), text);
  assert.equal(lyrics.decodeLyricsText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")])), text);
  const be = Buffer.from(text, "utf16le"); be.swap16();
  assert.equal(lyrics.decodeLyricsText(Buffer.concat([Buffer.from([0xfe, 0xff]), be])), text);
  // "你好" in GBK / GB18030.
  assert.equal(lyrics.decodeLyricsText(Buffer.from([0x5b, 0x30, 0x30, 0x3a, 0x30, 0x31, 0x5d, 0xc4, 0xe3, 0xba, 0xc3])), "[00:01]你好");
});

test("embedded lyrics become LRC only when they carry times", () => {
  assert.equal(lyrics.lrcTime(0), "[00:00.00]");
  assert.equal(lyrics.lrcTime(83_456), "[01:23.46]");
  assert.equal(lyrics.embeddedLyricsToLrc([{ timeStampFormat: 2, syncText: [{ text: "one", timestamp: 1000 }, { text: "two\nlines", timestamp: 2500 }] }]),
    "[00:01.00]one\n[00:02.50]two lines");
  // Frame-numbered sync and unsynchronised text are not lyrics to follow.
  assert.equal(lyrics.embeddedLyricsToLrc([{ timeStampFormat: 1, syncText: [{ text: "x", timestamp: 10 }] }]), null);
  assert.equal(lyrics.embeddedLyricsToLrc([{ text: "plain words" }]), null);
  assert.equal(lyrics.embeddedLyricsToLrc([{ text: "[00:03.00]tagged" }]), "[00:03.00]tagged");
  assert.equal(lyrics.embeddedLyricsToLrc(undefined), null);
});

test("the sidecar .lrc wins over tags; tags are read only without a usable sidecar", async t => {
  const directory = folder(t);
  const audio = path.join(directory, "Song.flac");
  fs.writeFileSync(audio, "audio");
  let tagReads = 0;
  const embedded = async () => { tagReads++; return [{ text: "[00:05.00]from tags" }]; };
  assert.deepEqual(await lyrics.readLocalLyrics(audio, embedded), { lrc: "[00:05.00]from tags", source: "embedded" });
  assert.equal(tagReads, 1);
  fs.writeFileSync(path.join(directory, "Song.lrc"), "[ti:Song]\n[00:01.00]from file");
  assert.deepEqual(await lyrics.readLocalLyrics(audio, embedded), { lrc: "[ti:Song]\n[00:01.00]from file", source: "sidecar" });
  assert.equal(tagReads, 1);
  // A sidecar without times (plain text) falls through to the tags.
  fs.writeFileSync(path.join(directory, "Song.lrc"), "just words");
  assert.equal((await lyrics.readLocalLyrics(audio, embedded)).source, "embedded");
  // Too large to be lyrics.
  fs.writeFileSync(path.join(directory, "Song.lrc"), `[00:01.00]${"x".repeat(lyrics.LYRICS_FILE_LIMIT)}`);
  assert.equal((await lyrics.readLocalLyrics(audio, embedded)).source, "embedded");
  // Tags that fail to read are no lyrics, not an error.
  assert.equal(await lyrics.readLocalLyrics(path.join(directory, "Other.flac"), async () => { throw new Error("broken"); }), null);
  assert.deepEqual(lyrics.sidecarLyricsPaths("C:\\Music\\a.b.mp3", "win32"), [path.join("C:\\Music", "a.b.lrc")]);
});

test("library:lyrics answers only the main window, for an allowed audio file", async t => {
  const directory = folder(t);
  const allowed = path.join(directory, "Allowed.mp3");
  fs.writeFileSync(allowed, "audio");
  fs.writeFileSync(path.join(directory, "Allowed.lrc"), "[00:02.00]hello");
  fs.writeFileSync(path.join(directory, "Other.lrc"), "[00:02.00]secret");
  const { registerLyricsIpc, handlers } = loadIpc();
  const sender = {};
  let metadataLoads = 0;
  registerLyricsIpc({
    getMainWindow: () => ({ webContents: sender }),
    getLocalMediaAccess: () => ({ isAllowedAsync: async file => file === allowed }),
    importMusicMetadata: async () => { metadataLoads++; return { parseFile: async () => ({ common: {} }) }; }
  });
  const ask = handlers.get("library:lyrics");
  assert.deepEqual(await ask({ sender }, allowed), { ok: true, lyrics: { lrc: "[00:02.00]hello", source: "sidecar" } });
  assert.equal((await ask({ sender: {} }, allowed)).ok, false);
  assert.equal((await ask({ sender }, path.join(directory, "Other.mp3"))).ok, false);
  assert.equal((await ask({ sender }, path.join(directory, "Allowed.lrc"))).ok, false, "only audio files");
  assert.equal((await ask({ sender }, "relative.mp3")).ok, false);
  assert.equal((await ask({ sender }, 42)).ok, false);
  assert.equal(metadataLoads, 0, "a sidecar needs no tag read");
});

test("the channel is registered in main and exposed by the preload", () => {
  const main = fs.readFileSync(path.resolve(__dirname, "../../electron/main.ts"), "utf8");
  assert.match(main, /registerLyricsIpc\(\{ getMainWindow: \(\) => mainWindow, getLocalMediaAccess: \(\) => localMediaAccess, importMusicMetadata \}\);/);
  const preload = fs.readFileSync(path.resolve(__dirname, "../../electron/preload.ts"), "utf8");
  assert.match(preload, /lyrics: \(filePath: string\) => ipcRenderer\.invoke\("library:lyrics", filePath\),/);
});
