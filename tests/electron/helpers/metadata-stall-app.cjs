// Electron entry for metadata-timeout.test.cjs: the tag reader against files that never answer.
const path = require("node:path");
const { app, utilityProcess } = require("electron");
const { MetadataProcess } = require("../../../dist-electron/library/media/MetadataProcess");
const { metadataEnvironment } = require("../../../dist-electron/library/media/metadataProtocol");

const entry = process.argv.findIndex(value => value.endsWith("metadata-stall-app.cjs"));
const [directory, large, ...silent] = process.argv.slice(entry + 1);
app.setPath("userData", path.join(directory, "profile"));
app.disableHardwareAcceleration();
const pids = [];
const reader = new MetadataProcess({
  stallMs: 10_000,
  spawn: () => {
    const child = utilityProcess.fork(path.join(__dirname, "../../../dist-electron/library/media/metadataWorker.js"), [], { env: metadataEnvironment() });
    child.on("spawn", () => pids.push(child.pid));
    return child;
  },
  log: message => console.error(message)
});
// As in main.ts.
app.on("will-quit", () => reader.dispose());
const code = promise => promise.then(() => "read", error => error.code);
app.whenReady().then(async () => {
  const waits = silent.map(file => code(reader.parseFile(file, { duration: true })));
  await new Promise(resolve => setTimeout(resolve, 1500));
  const started = Date.now();
  const { common, format } = await reader.parseFile(large, { duration: true });
  const result = { large: { title: common.title, duration: format.duration, ms: Date.now() - started }, silent: await Promise.all(waits) };
  const controller = new AbortController();
  const cancelled = code(reader.parseFile(silent[0], undefined, controller.signal));
  result.after = (await reader.parseFile(large)).common.title;
  const cancelledAt = Date.now();
  controller.abort();
  result.cancelled = await cancelled;
  result.cancelMs = Date.now() - cancelledAt;
  // Still open when the app quits.
  void code(reader.parseFile(silent[1]));
  await reader.parseFile(large);
  console.log(`RESULT ${JSON.stringify({ ...result, pids })}`);
}).catch(error => console.error(error)).finally(() => app.quit());
