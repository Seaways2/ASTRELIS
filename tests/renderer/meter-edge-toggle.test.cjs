const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const preference = { exports: {} };
Function("exports", ts.transpileModule(read("src/utils/metersShown.ts"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText)(preference.exports);
const { METERS_SHOWN_KEY, readMetersShown, writeMetersShown } = preference.exports;

test("the sidebar no longer has a fold-meters button; a triangle on the meters' edge folds them", () => {
  const app = readAppSource();
  assert.doesNotMatch(app, /className="meter-toggle"/);
  assert.match(app, /className=\{`meter-edge-toggle \$\{showMeters \? "expanded" : "collapsed"\}`\}/);
  assert.match(app, /aria-label=\{t\(showMeters \? "layout\.hideMeters" : "layout\.showMeters"\)\}/);
});

// 2.18.60 (user): the toggle's in and out were hard to follow (Now Playing had no toggle,
// other pages forgot the choice, and a narrow window or crowded mode names folded the
// meters by themselves). Now one remembered choice holds on every page, size and zoom.
test("the meters follow one remembered choice, the same on every page, size and zoom", () => {
  const app = readAppSource();
  assert.match(app, /const \[showMeters, setShowMeters\] = useState\(\(\) => readMetersShown\(window\.localStorage\)\);/);
  assert.match(app, /useEffect\(\(\) => \{ writeMetersShown\(window\.localStorage, showMeters\); \}, \[showMeters\]\);/);
  assert.match(app, /onClick=\{\(\) => setShowMeters\(shown => !shown\)\}><i aria-hidden="true" \/><\/button>\}/);
  // On every page, Now Playing included; only the fullscreen views (immersive, OBS) leave it out.
  assert.match(app, /\{!immersiveMode && !state\.obsMode && <button type="button"\s*className=\{`meter-edge-toggle/);
  assert.match(app, /<div className=\{`workspace \$\{showMeters \? "" : "workspace-focus"\}`\}/);
  assert.match(app, /\{showMeters && <MeterPanel /);
  // Nothing folds them by itself any more.
  assert.doesNotMatch(app, /metersCrowded|metersForced|metersExpanded|useMeterCrowding|metersShownFor/);
  assert.ok(!fs.existsSync(path.join(root, "src/utils/meterCrowding.ts")));
  assert.ok(!fs.existsSync(path.join(root, "src/app/useMeterCrowding.ts")));
  // Fullscreen views hide the meters themselves.
  const css = readGlobalStyles();
  assert.match(css, /\.immersive-mode \.sidebar,\s*\.immersive-mode \.meters,/);
  assert.match(css, /\.obs-mode \.meters,/);
  assert.match(css, /\.compact-mode \.workspace \{ display: none; \}/);
});

test("the choice is stored as 1 / 0, shown by default and when storage fails", () => {
  const store = new Map();
  const storage = { getItem: key => store.has(key) ? store.get(key) : null, setItem: (key, value) => store.set(key, value) };
  assert.equal(METERS_SHOWN_KEY, "astrelis.layout.metersShown");
  assert.equal(readMetersShown(storage), true, "nothing saved yet");
  writeMetersShown(storage, false);
  assert.equal(store.get(METERS_SHOWN_KEY), "0");
  assert.equal(readMetersShown(storage), false);
  writeMetersShown(storage, true);
  assert.equal(readMetersShown(storage), true);
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readMetersShown(broken), true);
  assert.doesNotThrow(() => writeMetersShown(broken, false));
  assert.equal(readMetersShown(undefined), true);
});

test("with the meters shown a narrow window takes the sidebar names; with them folded the names stay to 1000px", () => {
  const css = readGlobalStyles();
  const block = css.match(/@media \(max-width: 1250px\) \{([\s\S]*?)\n\}/);
  assert.ok(block, "1250px block");
  assert.match(block[1], /\.workspace\.workspace-focus \{ grid-template-columns: 184px minmax\(0, 1fr\); \}/);
  assert.match(block[1], /\.workspace:not\(\.workspace-focus\) > \.sidebar nav span \{ font-size: 0; \}/);
  assert.doesNotMatch(block[1], /^\s*\.sidebar nav span/m);
  const narrow = css.slice(block.index + block[0].length).match(/@media \(max-width: 1000px\) \{([\s\S]*?)\n\}/);
  assert.ok(narrow, "1000px block right after");
  assert.match(narrow[1], /\.workspace\.workspace-focus \{ grid-template-columns: 66px minmax\(0, 1fr\); \}/);
  assert.match(narrow[1], /^\s*\.sidebar nav span \{ font-size: 0; \}/m);
});

test("the triangle appears only near the edge and points the way the meters move", () => {
  const css = readGlobalStyles();
  assert.match(css, /\.workspace \{ position: relative;/);
  // A 28 x 220 px strip: wide enough to find by moving toward the edge.
  assert.match(css, /\.meter-edge-toggle \{[^}]*position: absolute;[^}]*grid-row: 1;[^}]*width: 28px;\s*height: 220px;[^}]*opacity: 0;/);
  assert.match(css, /\.meter-edge-toggle\.expanded \{ grid-column: 3; left: -14px; \}/);
  assert.match(css, /\.meter-edge-toggle\.collapsed \{ grid-column: 2; right: 0; place-items: center end; padding-right: 7px; \}/);
  assert.match(css, /\.workspace:has\(> \.meters:hover\) > \.meter-edge-toggle,\s*\.meter-edge-toggle:hover,\s*\.meter-edge-toggle:focus-visible \{ opacity: 1; \}/);
  assert.match(css, /clip-path: polygon\(0 0, 100% 50%, 0 100%\)/, "points right to fold away");
  assert.match(css, /\.meter-edge-toggle\.collapsed i \{ clip-path: polygon\(100% 0, 0 50%, 100% 100%\); \}/, "points left to bring back");
  assert.doesNotMatch(css + read("src/styles/rounded.css"), /\.meter-toggle\b/);
});
