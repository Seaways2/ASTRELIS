const { readAppSource } = require("./helpers/appSource.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
<<<<<<< HEAD
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
=======
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");
>>>>>>> origin/main

const root = path.resolve(__dirname, "../..");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");
const read = relative => relative === "electron/main.ts" ? readMainProcessSource() : fs.readFileSync(path.join(root, relative), "utf8");

test("the titlebar uses the approved combined theme-colored ASTRELIS lockup", () => {
  const app = readAppSource();
  const styles = readGlobalStyles();
  assert.doesNotMatch(app, /function AstrelisEmblem\(\)/);
  assert.doesNotMatch(app, /function AstrelisWordmark\(\)/);
  assert.match(app, /className="brand-lockup" role="img" aria-label="ASTRELIS"/);
  assert.doesNotMatch(styles, /brand-localized/);
  assert.doesNotMatch(app, /アストレリス|星 律|brand-ornament|astrelis-icon\.png/);
  assert.match(styles, /astrelis-lockup-mask\.png/);
  assert.match(styles, /\.brand-lockup\s*\{[^}]*color:\s*var\(--accent\)/s);
  assert.match(styles, /\.brand-lockup\s*\{[^}]*background:\s*currentColor/s);
  assert.match(styles, /\.brand-lockup\s*\{[^}]*filter:[^}]*var\(--glow-strength\)/s);
  assert.match(styles, /\.titlebar \.now-status\s*\{\s*border-left:\s*0;/);
});

test("the lockup mask keeps its 1511x216 frame so the 230x33 titlebar box does not stretch it (2.18.51 glowing-note emblem)", () => {
  const png = fs.readFileSync(path.join(root, "src/assets/astrelis-lockup-mask.png"));
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(png.readUInt32BE(16), 1511);
  assert.equal(png.readUInt32BE(20), 216);
  assert.equal(png[25], 6, "the mask needs an alpha channel");
});

test("product-facing metadata is renamed while legacy identity keys remain compatible", () => {
  const appPackage = JSON.parse(read("package.json"));
  const html = read("index.html");
  const main = read("electron/main.ts");
  assert.equal(appPackage.name, "astrelis");
  assert.equal(appPackage.productName, "ASTRELIS");
  assert.equal(appPackage.build.productName, "ASTRELIS");
  assert.equal(appPackage.build.nsis.shortcutName, "ASTRELIS");
  assert.match(html, /ASTRELIS \/ アストレリス \/ 星律/);
  assert.match(main, /tray\.setToolTip\(displayName\(\)\)/);
  assert.doesNotMatch(main, /setToolTip\("Auralis/);
  assert.equal(appPackage.build.appId, "com.auralis.player", "the app identity must stay stable for upgrades");
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.ui.settings", JSON.stringify({ colorMode: "light" })]] }).store.getState().uiSettings.colorMode, "light",
    "the established profile must remain readable after the rename");
});

test("current user-facing renderer copy no longer names the old product", () => {
  for (const relative of ["src/App.tsx", "src/i18n/index.ts", "src/components/OnlineBrowser.tsx", "src/components/VstRack.tsx", "index.html"]) {
    assert.doesNotMatch(read(relative), /\bAuralis\b|AURALIS-COMPATIBLE/, relative);
  }
});

test("a fresh profile starts with the Monochrome accent without replacing saved preferences", () => {
  assert.equal(loadPlayerStore().store.getState().accent, "#d7dde2");
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.accent", "#ff8800"]] }).store.getState().accent, "#ff8800");
});
