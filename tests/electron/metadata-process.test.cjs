const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MetadataProcess } = require("../../dist-electron/library/media/MetadataProcess");

const tick = () => new Promise(resolve => setImmediate(resolve));

/** A reader whose processes answer by file name: "bad" ends the process, "hang" never answers. */
function harness(options = {}) {
  const children = [];
  const reader = new MetadataProcess({
    log: () => {}, heartbeatMs: 10, idleMs: 30,
    spawn: () => {
      const child = new EventEmitter();
      Object.assign(child, { read: [], killed: false, kill() { this.killed = true; this.emit("exit", 0); } });
      child.postMessage = ({ id, filePath }) => {
        child.read.push(filePath);
        setImmediate(() => {
          if (child.killed || child.dead) return;
          if (filePath === "bad") { child.dead = true; child.emit("exit", 1); }
          else if (filePath === "broken") child.emit("message", { id, error: { name: "ParseError", message: "no tags", code: "EBAD" } });
          else if (!filePath.startsWith("hang")) child.emit("message", { id, tags: { common: { title: filePath }, format: {} } });
        });
      };
      children.push(child);
      return child;
    },
    ...options
  });
  return { reader, children };
}

test("files are read in one process and errors keep their name and code", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const [one, broken, two] = await Promise.allSettled(["one", "broken", "two"].map(file => reader.parseFile(file)));
  assert.equal(one.value.common.title, "one");
  assert.equal(two.value.common.title, "two");
  assert.equal(broken.reason.name, "ParseError");
  assert.equal(broken.reason.code, "EBAD");
  assert.equal(children.length, 1);
});

test("a file that ends the process fails alone; those beside it are still read", async t => {
  const { reader } = harness();
  t.after(() => reader.dispose());
  const results = await Promise.allSettled(["bad", "one", "two", "three"].map(file => reader.parseFile(file)));
  assert.deepEqual(results.map(item => item.status), ["rejected", "fulfilled", "fulfilled", "fulfilled"]);
  assert.equal(results[0].reason.code, "METADATA_CRASHED");
  assert.equal((await reader.parseFile("later")).common.title, "later");
});

test("a file that hangs fails alone, even when another one was started first", async t => {
  // The timer waited for here does not keep Node running, and in Node 22 the test runner does not either.
  const hold = setInterval(() => {}, 1000);
  t.after(() => clearInterval(hold));
  // One stuck file blocks the whole process, so nothing is answered while it is in it.
  const { reader } = harness({ spawn: () => {
    const child = new EventEmitter();
    let stuck = false;
    child.kill = () => { child.gone = true; };
    child.postMessage = ({ id, filePath }) => {
      if (filePath === "hang") stuck = true;
      setImmediate(() => { if (!stuck && !child.gone) child.emit("message", { id, tags: { common: { title: filePath }, format: {} } }); });
    };
    return child;
  } });
  t.after(() => reader.dispose());
  const results = await Promise.allSettled(["one", "hang", "two"].map(file => reader.parseFile(file)));
  assert.deepEqual(results.map(item => item.status), ["fulfilled", "rejected", "fulfilled"]);
  assert.equal(results[1].reason.code, "METADATA_CRASHED");
});

test("a slow file is waited for as long as the process answers, and holds up nothing", async t => {
  const child = new EventEmitter();
  let beat;
  child.kill = () => clearInterval(beat);
  child.postMessage = ({ id, filePath }) => {
    beat ??= setInterval(() => child.emit("message", { alive: true }), 10);
    setTimeout(() => child.emit("message", { id, tags: { common: { title: filePath }, format: {} } }), filePath === "slow" ? 300 : 0);
  };
  const { reader } = harness({ spawn: () => child });
  t.after(() => reader.dispose());
  const done = [];
  const slow = reader.parseFile("slow").then(tags => { done.push(tags.common.title); });
  await reader.parseFile("quick").then(tags => { done.push(tags.common.title); });
  await slow;
  assert.deepEqual(done, ["quick", "slow"]);
});

test("a fatal error report is logged and does not reach the app", async t => {
  const logged = [], child = new EventEmitter();
  child.kill = () => {};
  child.postMessage = () => setImmediate(() => { child.emit("error", "FatalError"); child.emit("exit", 1); });
  const { reader } = harness({ spawn: () => child, log: message => logged.push(message) });
  t.after(() => reader.dispose());
  await assert.rejects(reader.parseFile("one"), { code: "METADATA_CRASHED" });
  assert.match(logged[0], /FatalError/);
});

test("the process closes when idle and starts again on demand", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  await reader.parseFile("one");
  // The idle timer does not keep the program running, so this wait does.
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(children[0].killed, true);
  assert.equal((await reader.parseFile("two")).common.title, "two");
  assert.equal(children.length, 2);
});

test("stopping rejects what is in progress and everything after", async () => {
  const { reader, children } = harness();
  const pending = reader.parseFile("hang");
  await tick();
  reader.dispose();
  await assert.rejects(pending, { code: "METADATA_STOPPED" });
  await assert.rejects(reader.parseFile("one"), { code: "METADATA_STOPPED" });
  assert.equal(children[0].killed, true);
});

test("the real worker reads tags inside Electron's utility process", { timeout: 60_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-tags-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  // One second of 8 kHz mono silence with an INFO title.
  const data = Buffer.alloc(16000), title = Buffer.from("Tone\0\0");
  const chunk = (id, body) => { const head = Buffer.alloc(8); head.write(id, 0, "latin1"); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body]); };
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0); format.writeUInt16LE(1, 2); format.writeUInt32LE(8000, 4);
  format.writeUInt32LE(16000, 8); format.writeUInt16LE(2, 12); format.writeUInt16LE(16, 14);
  const file = path.join(directory, "tone.wav");
  fs.writeFileSync(file, chunk("RIFF", Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", format),
    chunk("LIST", Buffer.concat([Buffer.from("INFO"), chunk("INAM", title)])), chunk("data", data)])));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [path.join(__dirname, "helpers/metadata-worker-app.cjs"), file, directory],
    { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stdout.on("data", part => { output += part; });
  child.stderr.on("data", part => { errors += part; });
  await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
  const line = output.split(/\r?\n/).find(item => item.startsWith("RESULT "));
  assert.ok(line, output + errors);
  const result = JSON.parse(line.slice(7));
  assert.equal(result.title, "Tone");
  assert.equal(Math.round(result.duration), 1);
  assert.match(result.missing, /ENOENT/);
});
