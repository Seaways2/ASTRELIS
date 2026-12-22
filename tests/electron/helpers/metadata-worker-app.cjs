// Electron entry for metadata-process.test.cjs: no window, only the tag reader.
const path = require("node:path");
const { app, utilityProcess } = require("electron");
const { MetadataProcess } = require("../../../dist-electron/library/media/MetadataProcess");

const { metadataEnvironment } = require("../../../dist-electron/library/media/metadataProtocol");

const [file, directory] = process.argv.slice(-2);
app.setPath("userData", path.join(directory, "profile"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const reader = new MetadataProcess({
    spawn: () => utilityProcess.fork(path.join(__dirname, "../../../dist-electron/library/media/metadataWorker.js"), [], { env: metadataEnvironment() }),
    log: message => console.error(message)
  });
  const { common, format } = await reader.parseFile(file, { duration: true });
  const missing = await reader.parseFile(path.join(directory, "missing.wav")).catch(error => `${error.code} ${error.message}`);
  console.log(`RESULT ${JSON.stringify({ title: common.title, duration: format.duration, missing })}`);
  reader.dispose();
}).catch(error => console.error(error)).finally(() => app.quit());
