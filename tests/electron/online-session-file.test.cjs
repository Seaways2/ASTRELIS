// A provider's login session is only ever on disk encrypted; without
// protected storage it stays in memory; an unreadable file means "signed out".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EncryptedSessionFile } = require("../../dist-electron/online/EncryptedSessionFile");

const flip = bytes => Buffer.from(bytes.map(byte => byte ^ 0x5a));
const cipher = (available = true) => ({ available: () => available, encrypt: text => flip(Buffer.from(text, "utf8")), decrypt: bytes => flip(bytes).toString("utf8") });
const validate = raw => raw && typeof raw.token === "string" ? { token: raw.token } : null;

function folder(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-online-session-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("saves encrypted, reads back, and never writes the secret in plain text", t => {
  const file = path.join(folder(t), "online-sessions", "qq.bin");
  const session = new EncryptedSessionFile(file, cipher(), validate);
  assert.equal(session.load(), null, "no file: signed out");
  assert.equal(session.save({ token: "secret-token" }), true);
  assert.ok(!fs.readFileSync(file).includes(Buffer.from("secret-token")), "nothing readable on disk");
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  const stored = JSON.parse(cipher().decrypt(fs.readFileSync(file)));
  assert.equal(stored.v, 1);
  assert.deepEqual(stored.data, { token: "secret-token" });
  assert.equal(typeof stored.updatedAt, "number");
  assert.deepEqual(new EncryptedSessionFile(file, cipher(), validate).load(), { token: "secret-token" });
  session.clear();
  assert.equal(fs.existsSync(file), false);
});

test("without protected storage nothing is written", t => {
  const file = path.join(folder(t), "kugou.bin");
  const session = new EncryptedSessionFile(file, cipher(false), validate);
  assert.equal(session.save({ token: "secret-token" }), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
});

test("a file another account encrypted, a damaged file or an unexpected shape reads as signed out", t => {
  const directory = folder(t);
  const file = path.join(directory, "qq.bin");
  new EncryptedSessionFile(file, cipher(), validate).save({ token: "secret-token" });
  assert.equal(new EncryptedSessionFile(file, { ...cipher(), decrypt: () => { throw new Error("DPAPI"); } }, validate).load(), null);
  fs.writeFileSync(file, Buffer.from("not encrypted json"));
  assert.equal(new EncryptedSessionFile(file, cipher(), validate).load(), null);
  fs.writeFileSync(file, cipher().encrypt(JSON.stringify({ v: 2, data: { token: "x" } })));
  assert.equal(new EncryptedSessionFile(file, cipher(), validate).load(), null, "unknown version");
  fs.writeFileSync(file, cipher().encrypt(JSON.stringify({ v: 1, data: { cookie: 1 } })));
  assert.equal(new EncryptedSessionFile(file, cipher(), validate).load(), null, "the validator decides");
});

test("a temporary file left by an interrupted write is removed on load", t => {
  const file = path.join(folder(t), "qq.bin");
  fs.writeFileSync(`${file}.tmp`, cipher().encrypt(JSON.stringify({ v: 1, data: { token: "half" } })));
  assert.equal(new EncryptedSessionFile(file, cipher(), validate).load(), null);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  const source = fs.readFileSync(path.join(__dirname, "../../electron/online/EncryptedSessionFile.ts"), "utf8");
  assert.doesNotMatch(source, /writeFileSync\([^,]*,\s*JSON\.stringify/, "the session is never written in plain text");
});
