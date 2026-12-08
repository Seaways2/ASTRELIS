// 2.19.4: Settings -> Default player (src/components/DefaultPlayerSettings.tsx).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const source = read("src/components/DefaultPlayerSettings.tsx");

const load = () => {
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, { module, exports: module.exports, require: () => ({}) });
  return module.exports;
};

test("the status line: unregistered, not default, partly default, default", () => {
  const { associationLevel } = load();
  assert.equal(associationLevel({ registered: false, total: 17, default: 17, choice: null }), "unregistered");
  assert.equal(associationLevel({ registered: true, total: 17, default: 0, choice: true }), "none");
  assert.equal(associationLevel({ registered: true, total: 17, default: 5, choice: true }), "partial");
  assert.equal(associationLevel({ registered: true, total: 17, default: 17, choice: true }), "all");
  assert.equal(associationLevel({ registered: true, total: 0, default: 0, choice: true }), "none");
});

test("the card sits last in the settings grid and refreshes when the window gets focus back", () => {
  const settings = read("src/components/SystemSettings.tsx");
  assert.match(settings, /<CacheSettings \/>\r?\n\s*<DefaultPlayerSettings \/>\r?\n\s*<\/div>/);
  assert.match(source, /window\.addEventListener\("focus", onFocus\)/);
  assert.match(source, /window\.removeEventListener\("focus", onFocus\)/);
  // One action at a time; buttons are disabled while one runs or where it cannot work (source build).
  assert.match(source, /if \(!api \|\| workingRef\.current\) return;/);
  assert.match(source, /const busy = !available \|\| working !== null;/);
  // Every status key exists in all three languages.
  const messages = read("src/i18n/systemSettings.ts");
  // A focus mid-action (back from Windows Settings) is not lost; a failed status read is not "Checking…" forever.
  assert.match(source, /if \(workingRef\.current\) \{ refreshPending\.current = true; return; \}/);
  assert.match(source, /if \(refreshPending\.current && mounted\.current\) \{ refreshPending\.current = false; void refresh\(\); \}/);
  assert.match(source, /if \(!result\.state\) setStatusFailed\(true\);/);
  assert.match(source, /!state \? t\(statusFailed \? "settings\.association\.unknown" : "settings\.association\.checking"\)/);
  for (const key of ["all", "partial", "none", "unregistered", "checking", "unknown", "recheck", "working", "set", "remove", "installedOnly", "failed", "note", "audio", "video", "audioHint", "videoHint"]) {
    assert.equal(messages.split(`"settings.association.${key}":`).length - 1, 3, key);
  }
});
