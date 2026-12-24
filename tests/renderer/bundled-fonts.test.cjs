// 2.18.40: the interface fonts are bundled instead of loaded from Google Fonts
// at every start (offline, the mono labels fell back to a serif face).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("no stylesheet loads fonts from the network", () => {
  const styles = fs.readdirSync(path.join(root, "src/styles")).filter(name => name.endsWith(".css"));
  for (const name of styles) assert.doesNotMatch(read(`src/styles/${name}`), /fonts\.googleapis|fonts\.gstatic/, name);
  assert.match(readGlobalStyles(), /^@import "\.\/fonts\.css";/);
});

test("the bundled weights cover every weight the interface asks for", () => {
  const fonts = read("src/styles/fonts.css");
  for (const weight of [400, 500, 600, 700]) for (const subset of ["latin", "latin-ext"]) assert.ok(fonts.includes(`@import "@fontsource/inter/${subset}-${weight}.css";`), `Inter ${subset} ${weight}`);
  for (const weight of [400, 500, 600]) for (const subset of ["latin", "latin-ext"]) assert.ok(fonts.includes(`@import "@fontsource/jetbrains-mono/${subset}-${weight}.css";`), `JetBrains Mono ${subset} ${weight}`);
  for (const file of fonts.match(/@fontsource\/[^"]+\.css/g)) assert.ok(fs.existsSync(path.join(root, "node_modules", file)), file);
});

test("the font licences ship with the installer", () => {
  const pkg = JSON.parse(read("package.json"));
  const resources = pkg.build.extraResources.map(item => `${item.from} -> ${item.to}`);
  assert.ok(resources.includes("node_modules/@fontsource/inter/LICENSE -> licenses/fonts/Inter-OFL.txt"));
  assert.ok(resources.includes("node_modules/@fontsource/jetbrains-mono/LICENSE -> licenses/fonts/JetBrainsMono-OFL.txt"));
  assert.match(read("THIRD-PARTY-NOTICES.md"), /## Inter and JetBrains Mono fonts/);
});
