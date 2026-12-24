const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { mountHook } = require("./helpers/hook-harness.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

function load(file, overrides = {}, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 }
  }).outputText;
  const result = {};
  new Function("exports", "require", ...Object.keys(globals), code)(
    result, id => overrides[id] ?? require(id), ...Object.values(globals));
  return result;
}
const skin = load("src/utils/skin.ts");
const base = skin.readSkin(null);
const names = ["reference", "cream", "sakura", "aqua", "snow", "christmas", "lamb"];
const lambArt = ["ornaments", "awake", "asleep", "meadow-left", "meadow-right", "turntable", "ear"].map(name => `../assets/lamb-${name}.webp`);
const variants = names.map(id => skin.palettes.includes(id)
  ? { ...base, themeFamily: "pawCafe", pawPalette: id }
  : { ...base, themeFamily: id });

test("missing and malformed skin fields default independently", () => {
  for (const raw of ["", null, "null", "{", "[]", '{"themeFamily":"invalid","pawEars":0,"lambEars":"yes"}']) {
    assert.deepEqual(skin.readSkin(raw), { themeFamily:"classic", goldFinish:"brushed", pawPalette:"cream", pawEars:true, lambEars:true, brightness:{} });
  }
  assert.equal(skin.resolveSkin(base), null);
  assert.equal(skin.readSkin('{"themeFamily":"snow","pawPalette":4}').themeFamily,"snow");
});

test("seven palettes round trip without shared or malformed ink", () => {
  const colours = variants.map(item => {
    assert.deepEqual(skin.readSkin(JSON.stringify(item)), item);
    const { light, ...scheme } = skin.resolveSkin(item);
    assert.equal(light, !["reference", "christmas"].includes(item.themeFamily));
    for (const value of Object.values(scheme)) assert.match(value, /^#[a-f0-9]{6}$/i);
    return scheme.visual;
  });
  assert.equal(new Set(colours).size, 7);
});

function harness() {
  const data = new Map([["player", '{"wallpaper":"custom","device":"asIo","accentSource":"cover"}']]);
  const pending = [];
  const localStorage = { getItem:key=>data.get(key), setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k) };
  class Image {
    decode() { return new Promise((resolve,reject)=>pending.push({resolve,reject,src:this.src})); }
  }
  const boot = () => load("src/stores/skinStore.ts", {
    "../utils/skin":skin, "../assets/skin-ornaments.webp":{ default:"offline" },
    ...Object.fromEntries(lambArt.map(id => [id, { default:id }]))
  }, {localStorage,Image}).useSkin.getState;
  return {boot,data,pending};
}

test("a chosen theme is remembered across restarts; races, failure and reset keep other settings", async () => {
  const {boot,data,pending}=harness();
  const original=[...data];
  const state=boot();
  const late=state().choose(variants[1]);
  await state().choose(variants[0]);
  assert.deepEqual(boot()().active,variants[0]);
  pending.shift().reject();
  await late;
  assert.equal(state().failed, undefined);
  assert.deepEqual(state().active,variants[0]);
  // Artwork that fails to decode keeps the theme on screen and in storage.
  const fail=state().choose(variants[2]);
  pending.shift().reject();
  await fail;
  assert.deepEqual(state().active,variants[0]);
  assert.deepEqual(state().failed,variants[2]);
  assert.equal(state().artReady,false);
  assert.deepEqual(boot()().active,variants[0]);
  const retry=state().choose({...variants[2],pawEars:false});
  pending.shift().resolve();
  await retry;
  assert.equal(state().failed, undefined);
  // A restart shows the remembered theme at once and its artwork when decoded.
  const restarted=boot();
  assert.deepEqual(restarted().active,{...variants[2],pawEars:false});
  assert.equal(restarted().artReady,false);
  pending.shift().resolve();
  await new Promise(setImmediate);
  assert.equal(restarted().artReady,true);
  assert.equal(restarted().pending,undefined);
  state().reset();
  assert.deepEqual(state().active,base);
  assert.deepEqual(boot()().active,base);
  assert.deepEqual([...data],original);
});

test("the lamb shows only once all of its artwork, both faces included, has decoded", async () => {
  const {boot,pending}=harness();
  const lamb=variants[6], snow=variants[4];
  const state=boot();
  const first=state().choose(lamb);
  assert.deepEqual(pending.map(p=>p.src).sort(),[...lambArt].sort());
  // One picture that fails keeps the theme on screen; a retry asks only for that one.
  for (const p of pending.splice(0)) if (p.src.includes("asleep")) p.reject(); else p.resolve();
  await first;
  assert.equal(state().active.themeFamily,"classic");
  assert.deepEqual(state().failed,lamb);
  const retry=state().choose(lamb);
  assert.deepEqual(pending.map(p=>p.src),["../assets/lamb-asleep.webp"]);
  assert.equal(state().active.themeFamily,"classic");
  pending.shift().resolve();
  await retry;
  assert.deepEqual([state().active,state().artReady,state().failed],[lamb,true,undefined]);
  // Another theme's artwork that fails leaves the lamb its own.
  const refused=state().choose(snow);
  pending.shift().reject();
  await refused;
  assert.deepEqual([state().active,state().artReady,state().failed],[lamb,true,snow]);
  // Its artwork does not stand in for another theme's, and is not asked for twice.
  const other=state().choose(snow);
  assert.deepEqual(pending.map(p=>p.src),["offline"]);
  pending.shift().resolve();
  await other;
  await state().choose({...lamb,lambEars:false});
  assert.equal(pending.length,0);
  assert.equal(state().active.lambEars,false);
  assert.equal(state().active.pawEars,true);
});

test("the lamb wakes and sleeps with playback, holds still without motion and leaves other themes alone", () => {
  const css = fs.readFileSync("src/styles/lamb.css","utf8");
  assert.match(css,/&\[data-skin-playing=on\] \.lamb-asleep, &:not\(\[data-skin-playing=on\]\) \.lamb-awake \{ visibility:hidden; \}/);
  const animated = css.split("\n").filter(line => /animation:lamb-/.test(line));
  assert.equal(animated.length,2);
  for (const line of animated) assert.ok(line.includes("&[data-skin-motion=on][data-skin-playing=on]"),line);
  // Every top-level rule names the theme: nothing can reach another one.
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g,"").split("\n").filter(line => /^[^\s}@]/.test(line));
  assert.ok(selectors.length >= 2);
  for (const line of selectors) assert.ok(line.includes("[data-theme-family=lamb]"),line);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g,""),/visualizer|video/);
  for (const [, name] of css.matchAll(/url\("\.\.\/assets\/([^"]+)"\)/g)) assert.ok(lambArt.includes("../assets/"+name),name);
  const app = readAppSource();
  assert.match(app,/skin\.themeFamily==="pawCafe" \? skin\.pawEars : skin\.themeFamily==="lamb" && skin\.lambEars/);
  // The café palettes tint the cat ears only: the band names the palette in every theme.
  for (const line of fs.readFileSync("src/styles/skins.css","utf8").split("\n").filter(line => /^\.paw-band.*filter:/.test(line)))
    assert.match(line,/^\.paw-band\[data-theme-family=pawCafe\]\[data-paw-palette=(sakura|aqua)\] i \{/);
  assert.match(fs.readFileSync("src/styles/skins.css","utf8"),/\[data-theme-family=christmas\],\[data-theme-family=lamb\]\)\[data-decor=on\]:not\(\.compact-mode\)/);
});

test("theme, palette, hint and retry labels stay in step in all three languages", () => {
  const chooser = fs.readFileSync("src/components/SkinChooser.tsx","utf8");
  const block = chooser.slice(chooser.indexOf("const copy = {") + 13, chooser.indexOf("\n};") + 2);
  const copy = new Function("return " + block)();
  const expected = { "zh-CN":["绵绵小羊","午后猫咖","显示猫耳","显示羊耳"], "en-US":["Fluffy Lamb","Cream","Cat ears","Lamb ears"], "ja-JP":["もこもこ羊","クリーム","猫耳を表示","羊耳を表示"] };
  const firstPalette = skin.families.length + 1, ears = firstPalette + skin.palettes.length;
  for (const [language, words] of Object.entries(expected)) {
    const labels = copy[language];
    assert.equal(labels.length,ears + 4);
    assert.deepEqual([labels[skin.families.indexOf("lamb") + 1],labels[firstPalette],labels[ears],labels[ears + 3]],words);
  }
  assert.ok(chooser.includes(`{labels[i+${firstPalette}]}`) && chooser.includes(`{labels[${ears}]}</label>`));
  assert.ok(chooser.includes(`<small>{labels[${ears + 1}]}</small>`) && chooser.includes(`{labels[${ears + 2}]}</button>`) && chooser.includes(`{labels[${ears + 3}]}</label>`));
});

test("each fixed theme keeps its own brightness, clamped to 60–100% in 5% steps", async () => {
  const read = brightness => skin.readSkin(JSON.stringify({ themeFamily:"snow", brightness })).brightness;
  assert.deepEqual(read({ snow:.8, pawCafe:.73, reference:1, classic:.7, bogus:.7 }), { snow:.8, pawCafe:.75 });
  assert.deepEqual(read({ snow:.1, christmas:"dark", reference:NaN }), { snow:.6 });
  for (const raw of [null, 4, "x", []]) assert.deepEqual(read(raw), {});
  const s = skin.readSkin('{"themeFamily":"snow","brightness":{"snow":0.85,"pawCafe":0.7}}');
  assert.equal(skin.skinBrightness(s), .85);
  assert.equal(skin.skinBrightness({ ...s, themeFamily:"pawCafe" }), .7);
  assert.equal(skin.skinBrightness({ ...s, themeFamily:"reference" }), 1);
  assert.equal(skin.skinBrightness({ ...s, themeFamily:"classic", brightness:{ classic:.6 } }), 1);
  // Remembered with the theme, across restarts.
  const {boot}=harness();
  const state=boot();
  await state().choose({ ...variants[0], brightness:{ reference:.9 } });
  assert.equal(skin.skinBrightness(boot()().active), .9);
  // The shell draws a veil, not a filter, and only below 100%.
  const app = readAppSource();
  assert.match(app,/const shellDim = shell \? skinBrightness\(skin\) : 1;/);
  assert.match(app,/\{shellDim < 1 && <div className="skin-dimmer" aria-hidden="true" style=\{\{ opacity: 1 - shellDim \}\} \/>\}\s*<\/main>/);
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  assert.match(css,/\.skin-dimmer \{[^}]*position:absolute; inset:0;[^}]*pointer-events:none; background:#000;/);
  assert.doesNotMatch(css,/\.app-shell[^{]*\{[^}]*filter:brightness\(var\(--skin/);
});

test("the theme chooser has no separate apply or cancel step", () => {
  const chooser = fs.readFileSync("src/components/SkinChooser.tsx","utf8");
  assert.doesNotMatch(chooser,/apply-skin|Apply theme|Cancel preview|应用主题|取消预览/);
  assert.doesNotMatch(fs.readFileSync("src/stores/skinStore.ts","utf8"),/\b(apply|cancel|preview)\(/);
});

test("black gold finishes preserve old profiles, are remembered at once and cleared by reset", async () => {
  const {boot,data}=harness();
  for (const raw of ['{"themeFamily":"reference"}','{"themeFamily":"reference","goldFinish":"bad"}']) {
    assert.equal(skin.readSkin(raw).goldFinish,"brushed");
  }
  const state=boot(), reference=variants[0];
  for (const goldFinish of skin.goldFinishes) {
    const next={...reference,goldFinish};
    await state().choose(next);
    assert.deepEqual(skin.resolveSkin(next),skin.resolveSkin(reference));
    assert.deepEqual(boot()().active,next);
  }
  state().reset();
  assert.equal(boot()().active.goldFinish,"brushed");
  assert.equal(data.size,1);
});

test("paw outline preserves the full player and leaves the gap open across scale factors", () => {
  const {pawRegion}=load("electron/pawOutline.ts");
  for (const factor of [1,1.25,1.5,2]) {
    const width=1200*factor, height=800*factor;
    const rects=pawRegion(width,height,.1);
    const hit=(x,y)=>rects.some(r=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height);
    for (const x of [.15,.85]) assert.ok(hit(width*x,height*.05));
    assert.ok(!hit(width*.5,height*.05));
    assert.ok(hit(0,height*.1) && hit(width-1,height-1));
  }
  assert.deepEqual(pawRegion(100,100,NaN),[]);
});
test("black gold is a continuous, opaque backing below the player with no rail dividers", () => {
  const css = fs.readFileSync("src/styles/skins.css", "utf8");
  const start = css.indexOf("#root .app-shell[data-theme-family]:not");
  const metal = css.slice(start,css.indexOf("/* One offline atlas",start));
  assert.match(metal,/--skin-face:.*var\(--grain\),#101012/);
  assert.match(metal,/background:var\(--skin-face\) !important/);
  assert.match(metal,/ambient-background-canvas.*visibility:hidden/);
  assert.match(metal,/titlebar,\.transport,\.workspace > \.sidebar[^}]*border-color:transparent[^}]*box-shadow:none/);
  assert.doesNotMatch(metal,/visualizer-canvas|visualizer-transition-layer/);
  assert.match(css,/\.paw-band i:first-child \{ scale:-1 1/);
  assert.doesNotMatch(css,/\.paw-band i\+i \{[^}]*scale:-1/);
});

test("ear band scales continuously across the old height cutoff and compact mode", () => {
  const { pawBandFraction } = load("src/app/usePawBand.ts", { react: {} });
  const { pawRegion } = load("electron/pawOutline.ts");
  const { scaledUiZoom, UI_SCALES } = load("electron/windowFit.ts");
  for (const [width, height] of [[640,400],[960,662],[1219,707],[1600,900],[1920,1080],[420,124],[680,172]]) {
    const compact = height < 200;
    for (const zoom of UI_SCALES) {
      const scale = scaledUiZoom(width, height, zoom, compact ? "compact" : "normal");
      const fraction = pawBandFraction(Math.round(width/scale), Math.round(height/scale), compact);
      assert.ok(fraction > 0 && fraction <= .2);
      const [body] = pawRegion(width, height, fraction);
      assert.ok(Math.abs(body.y - fraction * height) <= .5);
      assert.ok(body.height + .5 >= (compact ? 114 : 380) * scale);
    }
  }
  for (let h = 400; h < 1100; h++) {
    const a = pawBandFraction(1250,h,false)*h;
    const b = pawBandFraction(1250,h+1,false)*(h+1);
    assert.ok(b >= a - 1e-6 && b - a <= 1.001);
  }
  assert.equal(pawBandFraction(0,0,false),0);
});

test("fixed themes leave the original deck decorations and glass settings dormant", () => {
  const app = readAppSource();
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  assert.match(app, /<AtmosphereLayer[^>]*disabled=\{fixedShell \|\|/);
  assert.match(css,/\.cd-ticks,\.cd-flow,\.disc-ring,\.laser-spark[^}]*display:none/);
  assert.match(css,/\.compact-cover-tint \{ display:none/);
  // The window's material is set before the band is measured, and a fixed theme takes none.
  const shellSource = fs.readFileSync("src/App.tsx","utf8"), glassAt = shellSource.indexOf("  useWindowAppearance({");
  assert.ok(glassAt > 0 && glassAt < shellSource.indexOf("const band = usePawBand("));
  const materialOf = props => {
    const glass = [];
    mountHook({ file:"src/hooks/useWindowAppearance", globals:{ window:{ desktop:{ setWindowGlass:value => glass.push(value), setColorTheme() {} } }, document:{ documentElement:{ style:{} } } } },
      { state:{ obsMode:false, uiSettings:{ glassMaterial:"acrylic", colorMode:"dark" }, ...props.state }, shell:null, fixedShell:false, shellLight:false, lightTheme:false,
        accentTarget:"#ffffff", chromeAccent:"#ffffff", lowPerformanceMode:false, customBackgroundActive:false, ...props, ...(props.state ? { state:{ uiSettings:{ glassMaterial:"acrylic", colorMode:"dark" }, ...props.state } } : {}) });
    return glass;
  };
  assert.deepEqual(materialOf({}),["acrylic"]);
  for (const dormant of [{ fixedShell:true }, { lowPerformanceMode:true }, { customBackgroundActive:true }, { state:{ obsMode:true } }])
    assert.deepEqual(materialOf(dormant),["none"]);
  const paw = fs.readFileSync("src/app/usePawBand.ts","utf8");
  assert.match(paw,/useEffect\(\(\) => \{\s*const shape/);
});

test("all cafe palettes share the turntable and keep the kitten with its platform", () => {
  const css = fs.readFileSync("src/styles/cafe.css","utf8");
  assert.match(css,/\[data-theme-family=pawCafe\]\[data-paw-palette\]\[data-decor=on\]/);
  assert.match(css,/\.cafe-kitten, & \.cafe-crate \{ display:none/);
  assert.doesNotMatch(css,/sidebar-bottom::before/);
  assert.match(css,/max-height:calc\(100vh - var\(--ear-band\)/);
});

test("cream appearance settings stay unmasked and a short window scrolls the full turntable", () => {
  const css = fs.readFileSync("src/styles/cafe.css", "utf8");
  assert.match(css, /\.page-content:has\(> \.appearance-layout\)\s*\{[^}]*mask-image:\s*none/);
  assert.match(css, /\.meters\s*\{[^}]*grid-template-rows:\s*repeat\(5,\s*max-content\)/);
  assert.match(css, /\.meters \.cd-deck\s*\{[^}]*min-height:\s*min-content/);
  assert.doesNotMatch(css, /\.meters\s*\{[^}]*overflow(?:-y)?:\s*(hidden|clip)/);
});

test("the paw title bar resizes northward in DIP without moving the opposite edge", () => {
  const { DipWindowResize } = load("electron/windowGeometry.ts");
  const controls=fs.readFileSync("electron/ipc/windowControlsIpc.ts","utf8"), surface=fs.readFileSync("electron/windowSurface.ts","utf8");
  assert.match(controls,/windowSurface\.earsRaised\(mainWindow\) && \["n", "ne", "nw"\]\.includes\(edge\)/);
  assert.match(surface,/earsRaised\(window: BrowserWindow\) \{ return this\.earControllers\.get\(window\)\?\.raised\(\); \}/);
  for(const edge of ["nw","n","ne"]){
    let point={x:300,y:120}, bounds={x:30,y:25,width:1200,height:750};
    const win={getBounds:()=>bounds,getMinimumSize:()=>[640,400],setBounds:b=>{bounds=b;}};
    const resize=new DipWindowResize(()=>win,()=>point,()=>true);
    resize.begin(edge);
    point={x:315,y:150};
    resize.update();
    assert.equal(bounds.y,55);
    assert.equal(bounds.y+bounds.height,775);
    assert.equal(bounds.width,edge==="nw"?1185:edge==="ne"?1215:1200);
    resize.end();
  }
});

test("immersive and fullscreen keep the active material, visual palette and dimmer without reserving a paw band", () => {
  const app = readAppSource();
  assert.match(app, /const shell = state\.obsMode \? null : resolveSkin\(skin\);/);
  assert.match(app, /const ears = !immersiveMode && fixedShell &&/);
  assert.ok(app.includes('data-theme-family={shell ? skin.themeFamily : "classic"}'));
  assert.ok(app.includes('data-gold-finish={shell && skin.themeFamily === "reference" ? skin.goldFinish : undefined}'));
  assert.ok(app.includes('const visualTheme = shell?.visual ?? accentTarget;'));
  assert.ok(app.includes('const shellDim = shell ? skinBrightness(skin) : 1;'));
  const css = readGlobalStyles();
  const snow = fs.readFileSync("src/styles/snow.css","utf8");
  assert.ok(snow.includes("&:not(.immersive-mode) .workspace:not(.workspace-focus) { grid-template-columns:150px"));
  assert.ok(css.includes(".app-shell.immersive-mode[data-theme-family=classic] .visual-settings-panel,"));
  assert.ok(!css.includes(".theme-light:is(.immersive-mode, .obs-mode) .visual-settings-panel"));
});

test("a previous light preference cannot put a navy rectangle behind a themed machine", () => {
  const css=fs.readFileSync("src/styles/workspace-modules.css","utf8");
  const backdrops=css.split("\n").filter(line=>line.includes("visualizer-transition-layer:has") && line.includes("::before"));
  assert.ok(backdrops.length);
  for (const rule of backdrops) assert.ok(rule.includes('[data-theme-family="classic"]'));
});

test("dedicated theme accents leave explicit and cover palettes alone", () => {
  const {paletteAccent} = load("src/visualizers/auroraPalette.ts");
  for (const preset of ["theme","jade","cover"]) {
    const colours = variants.map(item => {
      const theme=skin.resolveSkin(item).visual;
      return paletteAccent({preset, manual:"jade", saturation:1, exposure:1, theme,
        cover:["#aabbcc","#decdef","#334455","#aaccff"]});
    });
    assert.equal(new Set(colours).size,preset==="theme" ? 7 : 1);
  }
});

test("square atlas cells keep their proportions, including the compact title and pressed slider", () => {
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  const lamb = fs.readFileSync("src/styles/lamb.css","utf8");
  assert.match(lamb,/\.lamb-walk \{ display:block; width:26px; height:26px; background:var\(--art\) 0% 50%\/300% 300% no-repeat; \}/);
  const rules = css.match(/[^{}]*\{[^{}]*300% 300%[^{}]*\}/g);
  assert.ok(rules.length >= 8);
  for (const rule of rules) {
    assert.match(rule, /aspect-ratio:1\b|width:(\d+)px; height:\1px;/, rule);
    assert.doesNotMatch(rule, /skew|scale[XY]/);
  }
  assert.doesNotMatch(readGlobalStyles(), /\.now-status i\s*\{/);
});

// 2.20.50: the rounded cap and its index line showed behind the paw, snowman, gingerbread and lamb.
test("themed faders show only their ornament, all as large as the paw; Black Gold keeps the original cap in gold", () => {
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  const lamb = fs.readFileSync("src/styles/lamb.css","utf8");
  const cafe = fs.readFileSync("src/styles/cafe.css","utf8");
  const global = readGlobalStyles();
  const ornament = css.match(/& \.channel-fader-cap::after \{[^}]*\}/)[0];
  assert.match(ornament,/width:calc\(var\(--cap-size,60px\)\*var\(--cap-fill,1\)\); aspect-ratio:1; translate:-50% -50%;/);
  // Not the video drawer: there the fader would lie over the mute button in a low window.
  assert.match(css,/& \.channel-fader-section:not\(\.video-channel-fader-section\) \{ min-height:190px; \}/);
  // Wider than the 34px track: all of it drags, and in the video drawer the scale keeps clear of it.
  assert.match(ornament,/pointer-events:auto;/);
  assert.match(css,/& \.video-sidebar-strip \.channel-fader-section \{ position:relative; column-gap:22px; \}/);
  assert.match(css,/@media \(max-height:550px\) \{ --cap-size:48px; \}/);
  assert.match(css,/& \.channel-fader-cap(?:::before|:is\([^)]*\)| i|, & \.channel-fader-cap (?:i|::before))[^{]*\{[^}]*display:none/);
  for (const [name, sheet] of [["cafe", cafe], ["lamb", lamb]]) assert.doesNotMatch(sheet,/\.channel-fader-cap::after \{[^}]*\b(?:width|height|scale):/,name);
  assert.match(css,/--cap-tint:linear-gradient\(90deg,#d9a24a,/);
  assert.match(global,/var\(--cap-tint, linear-gradient\(#fff, #fff\)\) border-box,/);
});

test("seasonal titlebar scenery follows the song title instead of covering it", () => {
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  const snow = fs.readFileSync("src/styles/snow.css","utf8");
  const seasonal = css.slice(css.indexOf("Seasonal titlebar scenery"));
  // A flex item after the title: a long title shrinks it, it never overlaps.
  assert.match(seasonal,/\.titlebar::before, & \.titlebar::after \{ display:none; \}/);
  assert.match(seasonal,/\.now-status-copy \{ max-width:calc\(100% - 240px\); \}/);
  assert.match(seasonal,/\.now-status::after \{ content:""; flex:1 1 0; min-width:0;/);
  assert.match(seasonal,/holiday-bells\.webp/);
  assert.doesNotMatch(css,/holiday-spruce\.svg"\) center 4px\/auto 87% repeat-x; mask/);
  assert.match(snow,/\.now-status::after \{\s*max-width:800px; margin-left:auto;/);
  assert.doesNotMatch(snow,/titlebar::after/);
  assert.ok(fs.statSync("src/assets/holiday-bells.webp").size > 1000);
});

test("a fixed theme's hidden wallpaper is neither shown, sampled by the lens nor offered in the menu", () => {
  const app = readAppSource();
  assert.match(app,/const wallpaperShown = customBackgroundActive && !fixedShell;/);
  assert.match(app,/\{wallpaperShown && <BackgroundSlideshow /);
  // Nor rotated: useBackgroundMenu gets wallpaperShown (its timer: appearance-background-display.test).
  assert.match(app,/useBackgroundMenu\(state, ?wallpaperShown\)/);
  assert.doesNotMatch(app,/if\(!customBackgroundActive \|\| state\.uiSettings\.backgroundImages/);
  assert.match(app,/renderedPage!=="nowPlaying" \|\| !wallpaperShown \|\|/);
  assert.match(app,/backgroundUrl=\{wallpaperShown && /);
});

test("theme-locked appearance controls look switched off and say why", () => {
  const css = fs.readFileSync("src/styles/skins.css","utf8");
  assert.match(css,/\.appearance-layout \[inert\] \{ opacity:\.4; filter:grayscale\(1\); \}/);
  const page = fs.readFileSync("src/components/WorkspacePage.tsx","utf8");
  for (const group of ["theme","glass","music"]) {
    assert.match(page, new RegExp(`\\{t\\("appearance\\.group\\.${group}"\\)\\}</SectionHeading>\\{skinLocked && <SkinLockNote />\\}`));
  }
  const chooser = fs.readFileSync("src/components/SkinChooser.tsx","utf8");
  // The titlebar eyebrow is English small caps in every theme, like "NOW PLAYING".
  assert.match(chooser,/return copy\["en-US"\]\[families\.indexOf\(family\) \+ 1\]\.toUpperCase\(\);/);
  assert.match(chooser,/"en-US": \["Interface theme","Original","Black Gold",/);
});

test("only a raised paw band hides the native outline and restores it on failure or navigation", () => {
  const {attachPawOutline}=load("electron/pawOutline.ts", {}, {process:{platform:"win32"}});
  const events = new (require("node:events").EventEmitter)();
  const frames = [];
  let region = [], fail = false;
  const win = Object.assign(events, {
    webContents:new (require("node:events").EventEmitter)(),
    isDestroyed:()=>false, isFullScreen:()=>false, isMaximized:()=>false,
    getContentSize:()=>[1200,800],
    setShape(next) { if (fail && next.length) throw new Error("region"); region = next; }
  });
  const update = attachPawOutline(win, () => { frames.push(update.raised()); update.sync(); });
  assert.equal(update(.1),true);
  assert.ok(region.length > 1);
  assert.equal(update(.08),true);
  assert.deepEqual(frames,[true]);
  win.webContents.emit("did-start-navigation",{}, "",false,true);
  assert.deepEqual(region,[]);
  assert.deepEqual(frames,[true,false]);
  fail=true;
  assert.equal(update(.1),false);
  assert.deepEqual(frames,[true,false,true,false]);
  assert.equal(update.raised(),false);
});
