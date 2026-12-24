// Face-aware crop for the mosaics (src/utils/faceFraming.ts). The face boxes
// below are what Windows.Media.FaceAnalysis (native-window/
// face_detect.cpp) found on real 600 px NetEase covers on 2026-12-05.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const framing = {};
const compiled = ts.transpileModule(read("src/utils/faceFraming.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
Function("exports", "require", compiled)(framing, name => {
  if (name === "react") return { useEffect() {}, useRef: value => ({ current: value }), useState: value => [typeof value === "function" ? value() : value, () => undefined] };
  throw new Error(`unexpected import ${name}`);
});

const face = (x0, x1, y0, y1, side = 600) => ({ boundingBox: { x: x0 / 100 * side, y: y0 / 100 * side, width: (x1 - x0) / 100 * side, height: (y1 - y0) / 100 * side } });
// The window the box shows on one axis, from the object-position percentage.
const shown = (position, visible) => { const start = position / 100 * (1 - visible); return [start, start + visible]; };

test("faces worth keeping: no tiny crowd faces, a union of the big ones, the biggest kept apart", () => {
  assert.equal(framing.faceFramingFrom([], 600, 600), null);
  assert.equal(framing.faceFramingFrom([face(10, 12, 10, 12)], 600, 600), null, "a 2% face is crowd or background");
  const two = framing.faceFramingFrom([face(20, 40, 10, 30), face(60, 75, 15, 30), face(90, 95, 80, 85)], 600, 600);
  assert.deepEqual(Object.fromEntries(Object.entries(two.all).map(([key, value]) => [key, Math.round(value * 100)])), { left: 20, top: 10, right: 75, bottom: 30 });
  assert.equal(Math.round(two.main.left * 100), 20);
  assert.equal(framing.faceFramingFrom([face(0, 10, 0, 10)], 0, 600), null);
});

test("a square cover in a wide tile keeps the whole head (the cases from the user's screenshots)", () => {
  // With an Orchid (Yanni, profile), Clean (Taylor Swift), Roar (Katy Perry), 光年之外: faces near the top.
  for (const [x0, x1, y0, y1] of [[37, 53, 13, 38], [41, 56, 13, 31], [35, 58, 10, 44], [42, 60, 8, 35]]) {
    for (const boxRatio of [2, 1.6, 1.25]) {
      const visible = 1 / boxRatio;
      const position = framing.faceObjectPosition(framing.faceFramingFrom([face(x0, x1, y0, y1)], 600, 600), 1, boxRatio);
      const [top, bottom] = shown(position.y, visible);
      assert.equal(position.x, 50, "nothing is cropped sideways");
      assert.ok(top <= y0 / 100 && bottom >= y1 / 100, `face ${y0}-${y1}% in window ${top.toFixed(2)}-${bottom.toFixed(2)} (tile ${boxRatio}:1)`);
      // The centred crop it replaces cut the top of these heads off.
      if (boxRatio === 2) assert.ok(shown(50, visible)[0] > y0 / 100);
    }
  }
});

test("a face lower down (年少有为, 45-64%) is not pushed to the top", () => {
  const position = framing.faceObjectPosition(framing.faceFramingFrom([face(41, 53, 45, 64)], 600, 600), 1, 2);
  const [top, bottom] = shown(position.y, .5);
  assert.ok(top <= .45 && bottom >= .64, `${top}-${bottom}`);
});

test("a face too tall for the tile keeps its top (forehead and eyes), not the chin", () => {
  // One And Only (Adele): a close-up filling 11-73% of the cover.
  const position = framing.faceObjectPosition(framing.faceFramingFrom([face(29, 78, 11, 73)], 600, 600), 1, 2);
  const [top, bottom] = shown(position.y, .5);
  assert.ok(top <= .11 && top >= .05, `${top}`);
  assert.ok(bottom < .73);
});

test("two faces that do not fit together: the biggest one wins", () => {
  const position = framing.faceObjectPosition(framing.faceFramingFrom([face(10, 30, 5, 25), face(60, 85, 60, 85)], 600, 600), 1, 2.5);
  const [top, bottom] = shown(position.y, .4);
  assert.ok(top <= .6 && bottom >= .85, `the bigger, lower face: ${top}-${bottom}`);
});

test("a wide video frame in a square tile is moved sideways to the face; uncropped covers are left alone", () => {
  const position = framing.faceObjectPosition(framing.faceFramingFrom([face(70, 80, 20, 40, 1000)], 1000, 1000), 16 / 9, 1);
  const visible = 9 / 16;
  const [left, right] = shown(position.x, visible);
  assert.ok(left <= .7 && right >= .8, `${left}-${right}`);
  assert.equal(position.y, 50);
  assert.equal(framing.faceObjectPosition(framing.faceFramingFrom([face(37, 53, 13, 38)], 600, 600), 1, 1), null, "a square cover in a square tile");
  assert.equal(framing.faceObjectPosition(framing.faceFramingFrom([face(37, 53, 13, 38)], 600, 600), 0, 1), null);
});

test("two faces that fit without their margins are both kept (the margins give way)", () => {
  // Review finding: the hair/chin padding was added before the fit check, so the second face was cut.
  const both = framing.faceFramingFrom([face(20, 40, 30, 50, 1000), face(45, 64, 30, 50, 1000)], 1000, 1000);
  const position = framing.faceObjectPosition(both, 1, .5);
  const [left, right] = shown(position.x, .5);
  assert.ok(left <= .2 && right >= .64, `${left}-${right}`);
  // A single face that fits is never trimmed by the forehead fallback.
  for (const visible of [.3, .4, .5]) {
    const one = framing.faceObjectPosition(framing.faceFramingFrom([face(40, 60, 2, 2 + visible * 100 - 1)], 600, 600), 1, 1 / visible);
    const [top, bottom] = shown(one.y, visible);
    assert.ok(top <= .02 + 1e-9 && bottom >= (2 + visible * 100 - 1) / 100 - 1e-9, `${visible}: ${top}-${bottom}`);
  }
});

test("the queue: each tile reads its own image, unreadable tiles retry, a replaced cover is not cached", async () => {
  // A fake player: idle slots are timers, the canvas remembers what was drawn, and Windows
  // finds that bitmap's faces in the reduced picture.
  let detections = 0, drawn, answer = faces => faces;
  globalThis.window = { setTimeout: (callback, ms) => setTimeout(callback, ms), desktop: { async detectFaces(gray, width, height) {
    detections++;
    assert.equal(gray.length, width * height);
    assert.ok(Math.max(width, height) <= 640, `${width}x${height}`);
    return answer(drawn.faces.map(({ boundingBox: box }) => ({ x: box.x * width / drawn.width, y: box.y * height / drawn.height, width: box.width * width / drawn.width, height: box.height * height / drawn.height })));
  } } };
  globalThis.OffscreenCanvas = class { getContext() { return {
    drawImage: bitmap => { drawn = bitmap; }, getImageData: (_x, _y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4) })
  }; } };
  const bitmap = faces => ({ width: 600, height: 600, faces, close() { this.closed = true; } });
  const gone = async () => { throw new framing.FaceImageNotReady(); };
  // Waits for the queue's answers instead of a fixed time: with Windows' default ~15.6 ms timer
  // a setTimeout(0) can take 15 ms, so three retries did not fit in a fixed 30 ms.
  const settle = async done => { for (const start = Date.now(); !done() && Date.now() - start < 3000;) await new Promise(resolve => setTimeout(resolve, 5)); };

  // Tile A asked first and left (its <img> is gone); tile B, same cover, still waits.
  const results = [];
  const withdrawA = framing.requestFaceFraming("shared", gone, value => results.push(["A", value]));
  const shared = bitmap([face(40, 55, 10, 35)]);
  framing.requestFaceFraming("shared", async () => shared, value => results.push(["B", value]));
  withdrawA();
  await settle(() => results.length > 0);
  assert.deepEqual(results.map(([who, value]) => [who, value === null ? null : Math.round(value.main.top * 100)]), [["B", 10]]);
  assert.equal(shared.closed, true, "the bitmap is closed");
  assert.equal(framing.knownFaceFraming("shared").main.top, .1);

  // Nobody's image is ready: tried a few times, then null for the tiles and nothing cached.
  let reads = 0;
  const late = [];
  framing.requestFaceFraming("late", async () => { reads++; throw new framing.FaceImageNotReady(); }, value => late.push(value));
  await settle(() => late.length > 0);
  assert.equal(reads, 3);
  assert.deepEqual(late, [null]);
  assert.equal(framing.knownFaceFraming("late"), undefined, "asked again on the next mount");

  // The cover was replaced (thumbnail refresh) while its job waited: no stale result is kept.
  const before = detections, stale = [];
  framing.requestFaceFraming("replaced", async () => bitmap([face(10, 30, 10, 30)]), value => stale.push(value));
  framing.forgetFaceFraming("replaced");
  const fresh = [];
  framing.requestFaceFraming("replaced", async () => bitmap([face(60, 80, 50, 70)]), value => fresh.push(value));
  await settle(() => fresh.length > 0 && stale.length > 0);
  assert.deepEqual(stale, [null]);
  assert.equal(Math.round(fresh[0].main.left * 100), 60);
  assert.equal(Math.round(framing.knownFaceFraming("replaced").main.left * 100), 60);
  assert.equal(detections - before, 1, "the stale job never ran the detector");

  // A cover that will not load (no CORS, 404) is remembered as faceless for this run.
  const broken = [];
  framing.requestFaceFraming("broken", async () => { throw new Error("decode failed"); }, value => broken.push(value));
  await settle(() => broken.length > 0);
  assert.deepEqual(broken, [null]);
  assert.equal(framing.knownFaceFraming("broken"), null);

  // A large cover is read reduced; its faces come back at the cover's own size.
  const large = [];
  framing.requestFaceFraming("large", async () => ({ width: 3000, height: 1500, faces: [{ boundingBox: { x: 300, y: 150, width: 600, height: 600 } }], close() {} }), value => large.push(value));
  await settle(() => large.length > 0);
  assert.deepEqual(Object.values(large[0].main).map(value => Math.round(value * 1000)), [100, 100, 300, 500]);

  // One failure is that cover's; "no face analysis here" (null) ends the asking.
  answer = () => { throw new Error("FAILED"); };
  const failed = [];
  framing.requestFaceFraming("failed", async () => bitmap([]), value => failed.push(value));
  await settle(() => failed.length > 0);
  assert.deepEqual(failed, [null]);
  answer = () => null;
  const none = [], count = detections;
  framing.requestFaceFraming("none", async () => bitmap([]), value => none.push(value));
  await settle(() => none.length > 0);
  framing.requestFaceFraming("next", async () => assert.fail("read for nothing"), value => none.push(value));
  assert.deepEqual(none, [null, null]);
  assert.equal(detections, count + 1);
});

test("a cover is handed over as one grey byte per pixel", () => {
  assert.deepEqual([...framing.toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]))], [255, 0, 76, 149, 28]);
});

test("only CDNs that send Access-Control-Allow-Origin are read; QQ's is not", () => {
  for (const url of ["https://p1.music.126.net/a==/1.jpg?param=360y360", "https://imge.kugou.com/stdmusic/480/1.jpg", "https://c1.kgimg.com/1.jpg",
    "https://i.ytimg.com/vi/x/hqdefault.jpg", "https://lh3.googleusercontent.com/x=w360-h360"]) assert.equal(framing.readableCoverUrl(url), true, url);
  for (const url of ["https://y.gtimg.cn/music/photo_new/T002R300x300M000.jpg", "http://p1.music.126.net/a==/1.jpg", "https://evil.example/music.126.net.jpg", "nonsense"])
    assert.equal(framing.readableCoverUrl(url), false, url);
});

test("wiring: main window only, mosaic tiles only, faces before the brightness guess", () => {
  const main = read("electron/main.ts");
  assert.match(main, /registerFaceDetectIpc\(\{ getMainWindow: \(\) => mainWindow,/);
  assert.doesNotMatch(readMainProcessSource(), /enableBlinkFeatures/, "no experimental page features any more");
  const card = read("src/components/OnlineCoverCard.tsx");
  // 2.18.40: a failed address is never the source any more (it falls back or shows the placeholder).
  assert.match(card, /const readable = faceFocus && Boolean\(source\) && readableCoverUrl\(source\);/);
  assert.match(card, /<OnlineCover url=\{song\.coverUrl\}[^\n]*fallback=\{<ListMusic \/>\} faceFocus \/>/);
  assert.equal(card.match(/faceFocus \/>/g).length, 1, "only the mosaic tile, not the square cards");
  const thumbnail = read("src/components/LibraryThumbnail.tsx");
  assert.match(thumbnail, /smartFocus \? \{ objectPosition: facePosition \?\? `50% \$\{focusY\}%` \}/);
  assert.match(thumbnail, /forgetFaceFraming\(source\);/);
  const util = read("src/utils/faceFraming.ts");
  assert.match(util, /image\.crossOrigin = "anonymous";\s*image\.referrerPolicy = "no-referrer";/);
  assert.match(util, /await idle\(\);[\s\S]{0,200}?if \(!job\.waiting\.size\) \{ forget\(\); continue; \}/, "covers nobody waits for any more are skipped");
});
