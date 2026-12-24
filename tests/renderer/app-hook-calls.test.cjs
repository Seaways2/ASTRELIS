// App.tsx only joins the hooks together. Their tests run them on their own
// (helpers/hook-harness.cjs), so how App calls them is checked here.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const hooks = fs.readdirSync(path.join(root, "src/hooks")).map(file => path.parse(file).name);

/** The calls of src/hooks in source order: name, and the object literal passed first. */
function hookCalls(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.JS);
  const calls = [];
  (function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && hooks.includes(node.expression.text))
      calls.push({ name: node.expression.text, options: node.arguments.find(ts.isObjectLiteralExpression) });
    ts.forEachChild(node, visit);
  })(source);
  return calls;
}

test("App calls the playback hooks in the order the bench runs them", () => {
  // Effects run in call order: the source loads before the transport starts it.
  const order = ["useLocalPlayback", "useLocalPlaybackSource", "useLocalTransport", "usePlaybackProgress", "useTransportControls"];
  const names = file => hookCalls(file).map(call => call.name).filter(name => order.includes(name));
  assert.deepEqual(names("src/App.tsx"), order);
  assert.deepEqual(names("tests/renderer/helpers/hook-harness.cjs"), order);
});

test("App hands each hook its own values under their own names", () => {
  const calls = hookCalls("src/App.tsx").filter(call => call.options);
  assert.ok(calls.length >= 12, `${calls.length} calls`);
  // `streamOnlineSource: false` or `onlinePlaybackSession: onlineSession` would compile as well.
  const renamed = calls.flatMap(call => call.options.properties.filter(property => !ts.isShorthandPropertyAssignment(property))
    .map(property => `${call.name} ${property.getText()}`));
  assert.deepEqual(renamed, ["useLocalPlayback playing: state.playing", "useWindowModeKeys videoActiveRef: playback.videoActiveRef"]);
});
