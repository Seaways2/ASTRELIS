const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

// The worker wakes a scene on every message, including each pointer move over
// the canvas. A running scene must keep its clock: the field scenes restarted
// it on every wake, gave that frame no time, and froze while the mouse moved.
const scenes = {
  "src/visualizers/scenes/fieldScene.ts": /function wake\(\) \{\s*if \(resting \|\| performance\.now\(\) - previous > RESTART_AFTER_MS\) previous = due = frames = since = 0;\s*resting = false; paused = 0;\s*\}/,
  "src/visualizers/physical/scene.ts": /const wake = \(\) => \{\s*if \(rest \|\| performance\.now\(\) - last > RESTART_AFTER_MS\) last = due = frames = since = 0;\s*rest = false; paused = 0;\s*\};/,
  "src/visualizers/scenes/liquidMirror.ts": /const wake = \(\) => \{\s*if \(pause>=3 \|\| performance\.now\(\)-last>RESTART_AFTER_MS\) last=due=frames=start=0;\s*pause=0;\s*\};/
};

test("a running scene keeps its clock when a message wakes it", () => {
  for (const [file, wake] of Object.entries(scenes)) {
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, wake, file);
    assert.match(source, /import \{[^}]*RESTART_AFTER_MS[^}]*\} from "\.\.\/framePacing";/, file);
  }
  // The other scenes already restart only after a rest.
  assert.match(fs.readFileSync("src/visualizers/scenes/liquidAurora.ts", "utf8"), /function wake\(\) \{\s*if \(resting\) last = due/);
  assert.match(fs.readFileSync("src/visualizers/visualizerScene.ts", "utf8"), /const wake = \(\) => \{\s*if \(resting\) lastDraw = 0;/);
  // Long enough for a 30 FPS scene and a late frame, short enough for a stop or a hidden window.
  const pacing = fs.readFileSync("src/visualizers/framePacing.ts", "utf8");
  assert.match(pacing, /export const RESTART_AFTER_MS = 250;/);
});
