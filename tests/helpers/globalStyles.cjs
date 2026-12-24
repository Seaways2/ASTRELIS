// src/styles/global.css is a list of the parts it was cut into. Source-text
// tests read them as the one sheet the browser gets, in the same order.
const fs = require("node:fs");
const path = require("node:path");

const styles = path.resolve(__dirname, "../../src/styles");

function readGlobalStyles() {
  return fs.readFileSync(path.join(styles, "global.css"), "utf8")
    .replace(/^@import "\.\/(global\/[a-z-]+\.css)";.*$/gm, (_line, file) => fs.readFileSync(path.join(styles, file), "utf8"));
}

module.exports = { readGlobalStyles };
