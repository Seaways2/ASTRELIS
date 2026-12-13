const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../../src/App.tsx"), "utf8");

test("a rejected native status request releases the poll instead of stopping it for the rest of the track", () => {
  const start = app.indexOf("statusPending = true;");
  assert.ok(start > 0, "the native status poll is still guarded by statusPending");
  const body = app.slice(start, app.indexOf("if (!statusStillCurrent()) return;", start));
  assert.match(body, /try \{\s*status = await window\.desktop\?\.nativeAudio\.command\(\{ type: "status"/);
  assert.match(body, /\} catch \(error\) \{[\s\S]*?return;\s*\} finally \{\s*statusPending = false;\s*\}/);
  // A rejection is not a failed status: it must not mark the native backend unavailable.
  assert.doesNotMatch(body, /markNativeUnavailable/);
});
