const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { createPlayback } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("an unplayable video has its own localized surface state", () => {
  const exports = {};
  Function("exports", ts.transpileModule(read("src/i18n/video.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    for (const key of ["video.unplayable", "video.unplayable.hint", "video.retry"])
      assert.ok(exports.videoMessages[language][key], `${language} ${key}`);
  }
});

test("a load failure is shown on the video surface instead of the loading text", () => {
  const view = read("src/components/VideoView.tsx");
  // The failure belongs to the current play request only, so a stale error
  // from an earlier item never replaces the next video's preparation.
  assert.match(view, /const failed = !busy && Boolean\(state\?\.error\) && !state\?\.ready && Boolean\(playbackToken\) && state\?\.playbackToken === playbackToken;/);
  assert.match(view, /: failed \? <div className="video-failure" role="alert">/);
  assert.ok(view.indexOf(': failed ?') < view.indexOf('t("video.loading")'), "failure is checked before the loading fallback");
  assert.match(read("src/components/VideoView.css"), /\.video-failure \{/);
});

test("Play on a failed video reopens it on every page, not only where VideoView is mounted", async () => {
  const app = readAppSource();
  const view = read("src/components/VideoView.tsx");
  // VideoView exists only on the now-playing page; the footer transport and
  // media keys work everywhere, so the decision cannot live in VideoView.
  assert.match(app, /renderedPage === "nowPlaying" \?/);
  assert.doesNotMatch(view, /setPlaying\(/, "VideoView does not decide the transport");
  assert.doesNotMatch(view, /useEffect\([^]*?retryCurrentVideo\(\)/, "VideoView does not reopen from an effect");
  assert.match(view, /onClick=\{retryCurrentVideo\}/, "the explicit retry button stays");
  assert.doesNotMatch(app, /viewShowsFailure/, "a reported failure is no longer left to VideoView");

  // A failure mpv reported for this request (one that did not open at all:
  // playback-followups.test, LV02).
  const film = { id: "V", name: "V", format: "MKV", mediaKind: "video", url: "", sourcePath: "C:/V.mkv" };
  const failedVideo = async ({ playing, videoState = {} }) => {
    const player = createPlayback({ tracks: [film], state: { playing, currentTime: 30 }, props: { videoActive: true } });
    await player.settle();
    player.token0 = player.token();
    player.video.state = { playbackToken: player.token(), ready: false, error: "decode", position: 30, ...videoState };
    player.stale = true;
    await player.settle();
    return player;
  };
  const player = await failedVideo({ playing: false });
  assert.equal(player.token(), player.token0, "nothing happens by itself");
  // The false -> true edge of playing, whoever caused it, reopens it and keeps the position.
  player.s().setPlaying(true);
  await player.settle();
  assert.notEqual(player.token(), player.token0);
  assert.deepEqual([player.s().playing, player.s().currentTime], [true, 30]);
  assert.equal(player.of("video").filter(entry => entry[1] === "open").length, 2);
  // Anything else never stays "running": here the failure arrives while playing.
  const running = await failedVideo({ playing: true });
  running.video.preparing = ""; running.video.state = { ...running.video.state, ready: true }; running.stale = true;
  await running.settle();
  running.video.state = { ...running.video.state, ready: false }; running.stale = true;
  await running.settle();
  assert.deepEqual([running.s().playing, running.token()], [false, running.token0]);
  // A failure of an earlier request is not this video's.
  const stale = await failedVideo({ playing: false, videoState: { playbackToken: "V:99" } });
  stale.s().setPlaying(true);
  await stale.settle();
  assert.deepEqual([stale.s().playing, stale.token()], [true, stale.token0]);
  // Still being prepared, or replaced by a pending choice: left alone.
  for (const hold of ["preparing", "pending"]) {
    const waiting = await failedVideo({ playing: false });
    if (hold === "preparing") waiting.video.preparing = "video.preparing.open";
    else waiting.store.setState({ hasPendingPlay: () => true });
    waiting.s().setPlaying(true);
    await waiting.settle();
    assert.deepEqual([waiting.s().playing, waiting.token()], [true, waiting.token0], hold);
  }
});
