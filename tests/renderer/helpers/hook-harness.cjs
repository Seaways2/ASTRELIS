// Runs the hooks split out of App.tsx without a DOM: a small React (state,
// refs, callbacks and effects with their dependency lists) and a loader that
// hands each module its stubs. createPlayback() mounts the local playback
// hooks together, in the order App calls them, on the real player store.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { loadPlayerStore } = require("./player-store-harness.cjs");

const root = path.resolve(__dirname, "../../..");
const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

function miniReact() {
  const slots = [];
  let cursor = 0, queued = [];
  const slot = create => { const index = cursor++; return slots[index] ??= create(); };
  const memo = (create, deps) => {
    const entry = slot(() => ({}));
    if (!same(entry.deps, deps)) { entry.value = create(); entry.deps = deps; }
    return entry.value;
  };
  const react = {
    useRef: value => slot(() => ({ current: value })),
    useMemo: memo,
    useCallback: (callback, deps) => memo(() => callback, deps),
    useState: initial => {
      const entry = slot(() => {
        const created = { value: typeof initial === "function" ? initial() : initial };
        created.set = next => {
          const value = typeof next === "function" ? next(created.value) : next;
          if (!Object.is(value, created.value)) { created.value = value; react.dirty = true; }
        };
        return created;
      });
      return [entry.value, entry.set];
    },
    useEffect: (effect, deps) => {
      const entry = slot(() => ({ effect: true }));
      if (!same(entry.deps, deps)) queued.push([entry, effect]);
      entry.deps = deps;
    },
    dirty: false
  };
  return {
    react,
    render(component) {
      react.dirty = false;
      cursor = 0;
      const result = component();
      // As React does: every cleanup of a commit first, then the effects in order.
      const run = queued; queued = [];
      for (const [entry] of run) entry.cleanup?.();
      for (const [entry, effect] of run) entry.cleanup = effect();
      return result;
    },
    unmount() { for (const entry of slots) if (entry.effect) { entry.cleanup?.(); entry.cleanup = undefined; } }
  };
}

/** Loads src modules for one test; `stubs` are keyed by repo path without extension, or by package name. */
function moduleLoader(stubs, globals = {}) {
  const loaded = new Map();
  const names = Object.keys(globals);
  const load = file => {
    if (stubs[file]) return stubs[file];
    if (loaded.has(file)) return loaded.get(file);
    const source = [".ts", ".tsx"].map(extension => path.join(root, file + extension)).find(fs.existsSync);
    const module = { exports: {} };
    loaded.set(file, module.exports);
    const code = ts.transpileModule(fs.readFileSync(source, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    }).outputText;
    Function("exports", "module", "require", ...names, code)(module.exports, module, name => {
      if (name.startsWith(".")) return load(path.posix.join(path.posix.dirname(file), name));
      return stubs[name] ?? require(name);
    }, ...names.map(name => globals[name]));
    return module.exports;
  };
  return load;
}

/** A window whose timers run only when the test says so, and whose listeners it can call. */
function fakeWindow(extra = {}) {
  const timers = new Map(), listeners = new Map();
  let nextId = 0;
  const add = kind => (callback, delay) => { timers.set(++nextId, { kind, callback, delay }); return nextId; };
  const clear = id => { timers.delete(id); };
  return {
    setTimeout: add("timeout"), setInterval: add("interval"), clearTimeout: clear, clearInterval: clear,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); },
    timers, listeners,
    delays: kind => [...timers.values()].filter(timer => timer.kind === kind).map(timer => timer.delay),
    /** Runs what is due once: the waiting timeouts, or one tick of the intervals. */
    async run(kind) {
      for (const [id, timer] of [...timers]) if (timer.kind === kind) { if (kind === "timeout") timers.delete(id); await timer.callback(); }
    },
    ...extra
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

/** Mounts one hook. `update(props)` renders again; without props it keeps the last ones. */
function mountHook({ file, name = path.basename(file), stubs = {}, globals = {} }, ...args) {
  const mini = miniReact();
  const load = moduleLoader({ react: mini.react, ...stubs }, globals);
  const hook = load(file)[name];
  const mounted = {
    result: undefined,
    update(...next) {
      if (next.length) args = next;
      do { mounted.result = mini.render(() => hook(...args)); } while (mini.react.dirty);
      return mounted.result;
    },
    unmount: mini.unmount
  };
  mounted.update();
  return mounted;
}

/** useShellAccent on given sources; `steps` holds what useSteppedAccent was asked for in each render. */
function mountShellAccent({ system, cover, ...props } = {}) {
  const steps = [];
  const sources = { system, cover };
  const mounted = mountHook({ file: "src/hooks/useShellAccent", stubs: {
    "src/app/useSystemAccent": { useSystemAccent: active => active ? sources.system : undefined },
    "src/app/useCoverPalette": { useCoverPalette: (cover, active) => active && cover ? sources.cover : undefined },
    "src/app/useSteppedAccent": { useSteppedAccent: (shell, target, surface, animate) => steps.push({ shell, target, surface, animate }) }
  } }, props);
  return { ...mounted, get result() { return mounted.result; }, steps, sources };
}

const translate = (key, values) => values ? `${key}:${Object.values(values).join(",")}` : key;

/**
 * useLocalPlayback with the hooks that load, run and follow its sources, on
 * the real store. `log` holds what reached the backends, in order. `props`
 * are App's derived values (or a function of the shell state and the current
 * entry that gives them); `reply(command)` answers the native host.
 */
function createPlayback({ tracks = [], state = {}, props = {}, reply = () => ({ ok: true }), video = {}, desktop, element = {} } = {}) {
  const log = [], errors = [], listeners = new Map(), analysis = [], rackStates = [];
  const loadedStore = loadPlayerStore({ desktop });
  const { store } = loadedStore;
  const audioEngine = {
    element: { ended: false, error: null, currentTime: 0, duration: 200, ...element },
    on: (event, listener) => { listeners.set(event, listener); return () => { if (listeners.get(event) === listener) listeners.delete(event); }; },
    load: url => log.push(["load", url]), seek: time => log.push(["seek", time]), stop: () => log.push(["stop"]),
    play: async () => { log.push(["play"]); await audioEngine.onPlay?.(); }, pause: async () => { log.push(["pause"]); },
    setNativeAnalysis: status => analysis.push(status),
    clearOnlineAnalysis() {}, useNativeAnalysis() { log.push(["analysis", "native"]); }, useLocalAnalysis() { log.push(["analysis", "local"]); },
    useOnlineAnalysis() {}, resumeAnalysis() {}, stopNativePcmCapture() {}, resetAnalysis() {}
  };
  const window = fakeWindow({ desktop: {
    nativeAudio: { command: async command => { log.push(["native", command.type, command]); return reply(command); } },
    video: {
      control: async (action, value) => { log.push(["video", action, value]); return video.control?.(action, value) ?? { ok: true }; },
      open: async (...args) => { log.push(["video", "open", ...args]); return video.open?.(...args) ?? { ok: true }; }
    },
    browser: { mediaAction: async action => { log.push(["browser", action]); return { ok: true }; } },
    library: { prepareDirect: async () => ({ ok: true }) }
  } });
  const clock = { hold: position => log.push(["clock", "hold", position]), release: () => log.push(["clock", "release"]), seek: time => log.push(["clock", "seek", time]) };
  const formats = [];
  const rack = { rack: [], videoRack: [], nativeEnabled: false, markNativeUnavailable: () => log.push(["unavailable"]) };
  const mini = miniReact();
  const load = moduleLoader({
    react: mini.react,
    "lucide-react": {},
    "src/audio/AudioEngine": { audioEngine },
    "src/stores/playerStore": { usePlayerStore: store, awaitsDecodedSource: loadedStore.exports.awaitsDecodedSource },
    // The store and the hooks share the demo's session state.
    "src/features/onlineRackDemo/onlineRackDemo": loadedStore.exports.onlineRackDemo,
    "src/stores/vstRackStore": { useVstRackStore: { getState: () => rack, setState: value => rackStates.push(value) }, toNativeRackPayload: items => items },
    "src/hooks/usePlaybackShortcuts": { usePlaybackShortcuts: options => { bench.shortcuts = options; } },
    "src/stores/outputFormatStore": { reportNativeOutputFormat: status => formats.push(status), clearNativeOutputFormat: () => formats.push(null) },
    "src/app/playbackClock": {
      playbackClock: clock, syncClockToSound: () => log.push(["clock", "sync"]),
      bindClockToSound: (_element, isCurrent) => { bench.clockIsCurrent = isCurrent; return () => {}; }
    }
  }, { window, console: { ...console, error: (...args) => errors.push(args.join(" ")), warn() {} } });
  const { selectShellState } = load("src/app/appShell");
  const { useLocalPlayback } = load("src/hooks/useLocalPlayback");
  const { useLocalPlaybackSource } = load("src/hooks/useLocalPlaybackSource");
  const { useLocalTransport } = load("src/hooks/useLocalTransport");
  const { usePlaybackProgress } = load("src/hooks/usePlaybackProgress");
  const { useTransportControls } = load("src/hooks/useTransportControls");

  const bench = {
    store, exports: loadedStore.exports, s: () => store.getState(), log, analysis, formats, rack, rackStates, audioEngine, listeners, window, load,
    /** console.error output, and the messages shown in the error toast. */
    consoleErrors: errors, notices: [], outputNotices: [], directLabels: [], props,
    video: { state: undefined, preparing: "" },
    update(next) { bench.props = { ...bench.props, ...next }; bench.stale = true; return bench.settle(); },
    of: kind => log.filter(entry => entry[0] === kind),
    commands: () => log.filter(entry => entry[0] === "native").map(entry => entry[1]),
    render() {
      // Taken first: an effect that changes the store asks for another render.
      bench.rendered = store.getState();
      mini.render(() => {
        const state = selectShellState(store.getState());
        const current = state.tracks[state.currentIndex];
        const t = bench.t ?? translate;
        const { nativePlayback = false, videoActive = false, onlinePlaybackSession = false, onlineSession = false, streamOnlineSource = false, hdmiDirect = false,
          lowPerformanceMode = false, videoDirect = false, videoRackEnabled = false, analysisNeeded = false, metadataDuration = 0
        } = typeof bench.props === "function" ? bench.props(state, current) : bench.props;
        const setDeviceError = bench.setDeviceError;
        const playback = useLocalPlayback({ videoActive, playing: state.playing, setDeviceError, t });
        bench.playback = playback;
        const videoState = bench.video.state;
        useLocalPlaybackSource({ state, current, playback, videoActive, videoState, videoDirect, videoRackEnabled, setVideoPreparing: bench.setVideoPreparing, nativePlayback,
          onlinePlaybackSession, streamOnlineSource, hdmiDirect, lowPerformanceMode, setVisualStopped() {}, setDeviceError, t });
        useLocalTransport({ state, current, playback, videoActive, videoState, videoPreparing: bench.video.preparing, nativePlayback, setDeviceError, t });
        usePlaybackProgress({ state, current, playback, videoActive, nativePlayback, hdmiDirect, analysisNeeded, metadataDuration,
          outputNoticeId: bench.outputNoticeId, setOutputNotice: notice => bench.outputNotices.push(notice),
          setDirectOutputLabel: label => bench.directLabels.push(label), setDeviceError, t });
        if (bench.withControls) bench.controls = useTransportControls({ state, current, playback, onlineSession, onlinePlaying: false, onlinePlaybackSession, nativePlayback, hdmiDirect,
          videoActive, videoState, videoDirect, displayDuration: state.duration, lastAudibleVolume: bench.lastAudibleVolume, setVisualStopped() {}, setDeviceError });
      });
    },
    outputNoticeId: { current: "" },
    lastAudibleVolume: { current: .7 },
    setDeviceError: message => { if (message) bench.notices.push(message); },
    setVideoPreparing: key => { if (bench.video.preparing !== key) { bench.video.preparing = key; bench.stale = true; } },
    /** Renders after each store change, as the subscribed shell does, until nothing moves any more. */
    async settle() {
      for (let quiet = 0; quiet < 3;) {
        if (bench.stale || mini.react.dirty || bench.rendered !== store.getState()) { bench.stale = false; bench.render(); quiet = 0; }
        else quiet++;
        await settle();
      }
    },
    token: () => `${bench.s().tracks[bench.s().currentIndex]?.id}:${bench.s().localPlayRequest}`,
    unmount: mini.unmount
  };
  store.setState({ tracks, currentIndex: tracks.length ? 0 : -1, fadeMs: 0, ...state });
  return bench;
}

module.exports = { createPlayback, fakeWindow, moduleLoader, mountHook, mountShellAccent, settle, translate };
