// playerStore.ts was split into src/stores/player/*; source-text tests about the
// whole store (what must appear nowhere in it, say) read the store file and
// every module of that folder together. The folder is listed rather than named
// file by file, so a new module cannot escape those checks.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../..");
const playerStoreModules = [
  "src/stores/playerStore.ts",
  ...fs.readdirSync(path.join(root, "src/stores/player")).filter(name => name.endsWith(".ts")).sort().map(name => `src/stores/player/${name}`)
];

function readPlayerStoreSource() {
  return playerStoreModules.map(file => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n")).join("\n");
}

module.exports = { playerStoreModules, readPlayerStoreSource };
