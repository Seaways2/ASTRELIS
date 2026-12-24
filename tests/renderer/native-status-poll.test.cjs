const assert = require("node:assert/strict");
const test = require("node:test");
const { createPlayback } = require("./helpers/hook-harness.cjs");

const flac = id => ({ id, name: id, format: "FLAC", url: `auralis-media://local/${id}.flac`, sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac` });

test("a rejected native status request releases the poll instead of stopping it for the rest of the track", async () => {
  let answers;
  const player = createPlayback({ tracks: [flac("A")], state: { playing: true }, props: { nativePlayback: true, analysisNeeded: true },
    reply: command => command.type === "status" ? answers() : { ok: true } });
  await player.settle();
  const statusCount = () => player.commands().filter(type => type === "status").length;
  // One request at a time.
  let finish;
  answers = () => new Promise(resolve => { finish = resolve; });
  void player.window.run("interval"); void player.window.run("interval");
  assert.equal(statusCount(), 1, "a pending request holds the next tick back");
  finish({ ok: true, position: 1, duration: 200 });
  await player.settle();
  answers = () => Promise.reject(new Error("IPC gone"));
  await player.window.run("interval");
  await player.settle();
  assert.equal(statusCount(), 2);
  // A rejection is not a failed status: it must not mark the native backend unavailable.
  assert.deepEqual(player.of("unavailable"), []);
  assert.deepEqual(player.notices, []);
  assert.equal(player.s().playing, true);
  answers = () => ({ ok: true, position: 12, duration: 200 });
  await player.window.run("interval");
  assert.equal(statusCount(), 3, "the next tick asks again");
  assert.equal(player.analysis.at(-1).position, 12);
});
