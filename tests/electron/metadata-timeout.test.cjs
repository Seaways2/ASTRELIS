const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, getEventListeners } = require("node:events");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { MetadataProcess } = require("../../dist-electron/library/media/MetadataProcess");
const { METADATA_HEARTBEAT_MS, METADATA_MAX_ABANDONED, METADATA_MAX_RUNNING } = require("../../dist-electron/library/media/metadataProtocol");

const settled = promises => Promise.allSettled(promises);
const names = (prefix, count) => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

/**
 * Processes that keep saying they are alive. By file name: "stuck" never answers
 * and never delivers data, "slow" delivers data and answers after 20 heartbeats,
 * "endless" delivers data for ever, "crash" ends the process when told to.
 */
function harness(options = {}) {
  const children = [], logged = [];
  const reader = new MetadataProcess({
    log: message => logged.push(message), heartbeatMs: 10, idleMs: 30, stallMs: 80,
    spawn: () => {
      const child = Object.assign(new EventEmitter(), { read: [], ids: new Map(), alive: true });
      let beats = 0;
      const answer = filePath => child.emit("message", { id: child.ids.get(filePath), tags: { common: { title: filePath }, format: {} } });
      const beat = setInterval(() => {
        beats++;
        const progressed = child.read.filter(file => /^(slow|endless)/.test(file)).map(file => child.ids.get(file));
        child.emit("message", { alive: true, progressed });
        if (beats === 20) child.read.filter(file => file.startsWith("slow")).forEach(answer);
      }, 10);
      child.answer = answer;
      child.kill = () => { child.alive = false; clearInterval(beat); };
      child.postMessage = ({ id, filePath }) => {
        child.read.push(filePath);
        child.ids.set(filePath, id);
        if (!/^(stuck|slow|endless)/.test(filePath)) setImmediate(() => { if (child.alive) answer(filePath); });
      };
      children.push(child);
      return child;
    },
    ...options
  });
  return { reader, children, logged };
}

test("a file that never answers while the process is well is given up on, with the reason", async t => {
  const { reader, children, logged } = harness();
  t.after(() => reader.dispose());
  await assert.rejects(reader.parseFile("stuck\\stuck.flac"), error => {
    assert.equal(error.code, "METADATA_TIMEOUT");
    assert.match(error.message, /no data arrived for 0\.08 s/);
    return true;
  });
  assert.match(logged.join("\n"), /gave up on "stuck\.flac"/);
  // What the stuck read holds is freed: nothing else needed this process.
  assert.equal(children[0].alive, false);
  assert.equal((await reader.parseFile("later")).common.title, "later");
  assert.equal(children.length, 2);
});

test("one stuck file among many holds up and interrupts none of the others", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const files = [...names("a", 30), "stuck", ...names("b", 30)];
  const results = await settled(files.map(file => reader.parseFile(file)));
  assert.deepEqual(results.map((result, index) => result.status === "rejected" ? files[index] : null).filter(Boolean), ["stuck"]);
  assert.deepEqual(children.flatMap(child => child.read).sort(), [...files].sort(), "every file was read exactly once");
});

test("a large file that keeps delivering data may take longer than the limit without data", async t => {
  const { reader } = harness();
  t.after(() => reader.dispose());
  assert.equal((await reader.parseFile("slow")).common.title, "slow");
});

test("a file that is read for ever ends at the overall limit", async t => {
  const { reader } = harness({ fileLimitMs: 200 });
  t.after(() => reader.dispose());
  await assert.rejects(reader.parseFile("endless"), error => error.code === "METADATA_TIMEOUT" && /not finished after 0\.2 s/.test(error.message));
});

test("time in the queue does not count, and stuck files never pile up in one process", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const files = [...names("stuck", METADATA_MAX_RUNNING * 3), "good"];
  const results = await settled(files.map(file => reader.parseFile(file)));
  assert.ok(results.slice(0, -1).every(result => result.reason?.code === "METADATA_TIMEOUT"));
  assert.equal(results.at(-1).value.common.title, "good", "it waited three times the limit before it was started");
  for (const child of children) assert.ok(child.read.length <= METADATA_MAX_RUNNING + METADATA_MAX_ABANDONED, `${child.read.length} files in one process`);
});

test("after a few stuck files the process is replaced once the slow one beside them is done", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const stuck = names("stuck", METADATA_MAX_ABANDONED).map(file => reader.parseFile(file));
  const slow = reader.parseFile("slow");
  await settled(stuck);
  const queued = reader.parseFile("queued");
  assert.equal((await slow).common.title, "slow");
  assert.equal((await queued).common.title, "queued");
  assert.deepEqual(children.map(child => child.read.includes("queued")), [false, true]);
  assert.equal(children[0].read.filter(file => file === "slow").length, 1, "it was not started again");
});

test("an answer that comes after the file was given up on is ignored", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const stuck = reader.parseFile("stuck"), slow = reader.parseFile("slow");
  await assert.rejects(stuck, { code: "METADATA_TIMEOUT" });
  children[0].answer("stuck");
  children[0].answer("stuck");
  assert.equal((await slow).common.title, "slow");
  await assert.rejects(stuck, { code: "METADATA_TIMEOUT" });
  children[0].answer("stuck");
  assert.equal((await reader.parseFile("later")).common.title, "later");
});

test("a crash beside a file that was given up on is not blamed on the only one still read", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  const stuck = reader.parseFile("stuck"), slow = reader.parseFile("slow");
  await assert.rejects(stuck, { code: "METADATA_TIMEOUT" });
  children[0].alive = false;
  children[0].kill();
  children[0].emit("exit", 1);
  assert.equal((await slow).common.title, "slow");
  assert.equal(children.length, 2);
});

test("after the computer slept, no file is given up on for the time it slept", async t => {
  let slept = 0;
  const { reader } = harness({ now: () => Date.now() + slept, stallMs: 800 });
  t.after(() => reader.dispose());
  let ended = 0;
  const waits = names("stuck", 8).map(file => reader.parseFile(file).catch(error => { ended++; return error.code; }));
  // Each sleep comes well before the limit; the time awake adds up to more than it (a 10 ms timer takes about 16 ms on Windows).
  for (let night = 0; night < 4; night++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    slept += 8 * 3600_000;
  }
  assert.equal(ended, 0);
  assert.deepEqual(new Set(await Promise.all(waits)), new Set(["METADATA_TIMEOUT"]), "without another sleep they do end");
});

test("cancelling ends the caller's waits at once, queued ones too, and nobody else's", async t => {
  const { reader, children } = harness({ stallMs: 60_000 });
  t.after(() => reader.dispose());
  const controller = new AbortController();
  const slow = reader.parseFile("slow");
  const cancelled = names("stuck", 30).map(file => reader.parseFile(file, undefined, controller.signal));
  controller.abort();
  assert.ok((await settled(cancelled)).every(result => result.reason?.code === "METADATA_CANCELLED"));
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(children[0].read.length, METADATA_MAX_RUNNING, "no queued file was started by the cancelling");
  assert.equal((await slow).common.title, "slow");
  await assert.rejects(reader.parseFile("one", undefined, controller.signal), { code: "METADATA_CANCELLED" });
  assert.equal((await reader.parseFile("two")).common.title, "two");
});

test("many rounds of reading and cancelling leave nothing behind", async t => {
  const { reader, children } = harness();
  t.after(() => reader.dispose());
  for (let round = 0; round < 100; round++) {
    const controller = new AbortController();
    const reads = ["one", "two", ...names("stuck", 20)].map(file => reader.parseFile(file, undefined, controller.signal));
    await Promise.all(reads.slice(0, 2));
    controller.abort();
    await settled(reads);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  }
  assert.deepEqual([reader.running.size, reader.waiting.length, reader.abandoned.size], [0, 0, 0]);
  assert.equal(children.filter(child => child.alive).length, 0);
});

test("the worker reports which files delivered data, reading as parseFile does", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-progress-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "large.flac");
  writeFlac(file, 0);
  const posted = [], port = Object.assign(new EventEmitter(), { postMessage: message => { posted.push(message); port.emit("posted"); } });
  t.mock.timers.enable({ apis: ["setInterval"] });
  process.parentPort = port;
  t.after(() => { delete process.parentPort; });
  require("../../dist-electron/library/media/metadataWorker");
  const reply = () => new Promise(resolve => port.once("posted", resolve));
  let answered = reply();
  port.emit("message", { data: { id: 7, filePath: file, options: { duration: true } } });
  await answered;
  t.mock.timers.tick(METADATA_HEARTBEAT_MS);
  t.mock.timers.tick(METADATA_HEARTBEAT_MS);
  answered = reply();
  port.emit("message", { data: { id: 8, filePath: path.join(directory, "missing.flac") } });
  await answered;
  t.mock.timers.tick(METADATA_HEARTBEAT_MS);
  assert.deepEqual(posted.filter(message => message.alive).map(message => message.progressed), [[7], [], []]);
  const { parseFile } = await import("music-metadata");
  const { common, format } = await parseFile(file, { duration: true });
  assert.deepEqual(posted[0].tags, { common, format });
  assert.equal(posted.find(message => message.id === 8).error.code, "ENOENT");
});

/** Ten minutes of 24-bit 192 kHz FLAC by its header, with an artist and title, and audio data of the given size. */
function writeFlac(file, dataBytes) {
  const block = (type, last, body) => { const head = Buffer.alloc(4); head.writeUInt32BE(body.length); head[0] = type | (last ? 0x80 : 0); return Buffer.concat([head, body]); };
  const info = Buffer.alloc(34);
  info.writeUInt16BE(4096, 0); info.writeUInt16BE(4096, 2);
  // 20 bits sample rate, 3 bits channels - 1, 5 bits sample size - 1, 36 bits samples.
  info.writeBigUInt64BE((192000n << 44n) | (1n << 41n) | (23n << 36n) | BigInt(192000 * 600), 10);
  const text = value => { const body = Buffer.from(value), size = Buffer.alloc(4); size.writeUInt32LE(body.length); return Buffer.concat([size, body]); };
  const count = Buffer.alloc(4); count.writeUInt32LE(2);
  fs.writeFileSync(file, Buffer.concat([Buffer.from("fLaC"), block(0, false, info),
    block(4, true, Buffer.concat([text("test"), count, text("TITLE=Large"), text("ARTIST=Tester")]))]));
  if (dataBytes) fs.truncateSync(file, dataBytes);
}

test("Electron's utility process: silent storage times out alone, and the app still quits", { timeout: 90_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-stall-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const large = path.join(directory, "large.flac");
  writeFlac(large, 700 * 1024 * 1024);
  // Opening these works and reading never returns, as on a share that is gone.
  // There are more of them than Node has file threads by default.
  const pipes = names(`\\\\.\\pipe\\astrelis-${process.pid}-`, 6).map(name => `${name}.flac`), sockets = new Set();
  for (const pipe of pipes) {
    const server = net.createServer(socket => { sockets.add(socket); socket.on("error", () => {}); });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(pipe, resolve); });
    t.after(() => server.close());
  }
  t.after(() => sockets.forEach(socket => socket.destroy()));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [path.join(__dirname, "helpers/metadata-stall-app.cjs"), directory, large, ...pipes],
    { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { child.kill(); });
  let output = "", errors = "";
  child.stdout.on("data", part => { output += part; });
  child.stderr.on("data", part => { errors += part; });
  const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
  const line = output.split(/\r?\n/).find(item => item.startsWith("RESULT "));
  assert.ok(line, output + errors);
  const result = JSON.parse(line.slice(7));
  assert.equal(result.large.title, "Large");
  assert.equal(result.large.duration, 600);
  assert.ok(result.large.ms < 5000, `the large file took ${result.large.ms} ms beside the silent ones`);
  assert.deepEqual(result.silent, pipes.map(() => "METADATA_TIMEOUT"));
  assert.equal(result.after, "Large");
  assert.equal(result.cancelled, "METADATA_CANCELLED");
  assert.ok(result.cancelMs < 1000);
  assert.equal(code, 0, "it quit by itself with a read still open");
  assert.ok(result.pids.length >= 3);
  const running = () => result.pids.filter(pid => { try { process.kill(pid, 0); return true; } catch { return false; } });
  for (let wait = 0; running().length && wait < 50; wait++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(running(), [], "no tag reader is left");
});
