// Grey secondary text sat at 2.5-4:1 on the dark panels and was set in 6-9px,
// which a 4K TV at 225-300% Windows scaling read from a sofa cannot resolve.
// The light theme forced nearly every text element to #000, so primary and
// secondary information looked the same. Both themes now share three ink tiers.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const color = (() => {
  const exports = {};
  Function("exports", ts.transpileModule(read("src/utils/color.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
  return exports;
})();
const css = readGlobalStyles();

const TARGETS = { primary: 7, secondary: 4.5, tertiary: 3 };
const DARK_PANELS = ["#0b1417", "#152328"];
const LIGHT_SURFACES = ["rgb(239 247 248)", "rgb(178 198 202)"];

function tiers(block) {
  const found = {};
  for (const [, name, value] of block.matchAll(/--ink-(primary|secondary|tertiary): (#[0-9a-f]{6});/g)) found[name] = value;
  assert.deepEqual(Object.keys(found).sort(), ["primary", "secondary", "tertiary"]);
  return found;
}
const ratio = (ink, surface) => color.contrastRatio(color.parseColor(ink), color.parseColor(surface));

const dark = tiers(css.match(/\n:root \{\n(  --ink-[\s\S]*?)\n\}/)[1]);
const light = tiers(css.match(/\.app-shell\.theme-light,\n\.channel-strip-popover\.light \{\n([\s\S]*?)\n\}/)[1]);

test("each dark ink tier reaches its contrast target on the dark panels", () => {
  for (const [tier, ink] of Object.entries(dark)) {
    for (const panel of DARK_PANELS) {
      const value = ratio(ink, panel);
      assert.ok(value >= TARGETS[tier], `dark ${tier} ${ink} on ${panel}: ${value.toFixed(2)}:1 < ${TARGETS[tier]}:1`);
    }
  }
});

test("each light ink tier reaches its contrast target at every window opacity", () => {
  for (const [tier, ink] of Object.entries(light)) {
    for (const surface of LIGHT_SURFACES) {
      const value = ratio(ink, surface);
      assert.ok(value >= TARGETS[tier], `light ${tier} ${ink} on ${surface}: ${value.toFixed(2)}:1 < ${TARGETS[tier]}:1`);
    }
  }
});

test("the tiers stay distinct steps, brightest (dark) or deepest (light) first", () => {
  assert.ok(ratio(dark.primary, DARK_PANELS[0]) > ratio(dark.secondary, DARK_PANELS[0]));
  assert.ok(ratio(dark.secondary, DARK_PANELS[0]) > ratio(dark.tertiary, DARK_PANELS[0]));
  assert.ok(ratio(light.primary, LIGHT_SURFACES[0]) > ratio(light.secondary, LIGHT_SURFACES[0]));
  assert.ok(ratio(light.secondary, LIGHT_SURFACES[0]) > ratio(light.tertiary, LIGHT_SURFACES[0]));
});

test("the contrast table in global.css matches the computed ratios", () => {
  const table = css.match(/Text ink tiers\.[\s\S]*?\*\//)[0];
  for (const tier of Object.keys(TARGETS)) {
    const row = table.match(new RegExp(`${tier}\\s+(#[0-9a-f]{6})\\s+([\\d.]+)\\s+([\\d.]+)\\s+\\|\\s+(#[0-9a-f]{6})\\s+([\\d.]+)\\s+([\\d.]+)`));
    assert.ok(row, `table row for ${tier}`);
    assert.equal(row[1], dark[tier]);
    assert.equal(row[4], light[tier]);
    const expected = [
      ratio(dark[tier], DARK_PANELS[0]), ratio(dark[tier], DARK_PANELS[1]),
      ratio(light[tier], LIGHT_SURFACES[0]), ratio(light[tier], LIGHT_SURFACES[1]),
    ];
    [row[2], row[3], row[5], row[6]].forEach((written, index) => {
      assert.ok(Math.abs(Number(written) - expected[index]) < .06, `${tier} column ${index}: table ${written}, computed ${expected[index].toFixed(2)}`);
    });
  }
});

test("the dark tiers live on :root so the channel strip portal can use them", () => {
  assert.match(css, /\n:root \{\n  --ink-primary: #[0-9a-f]{6};\n  --ink-secondary: #[0-9a-f]{6};\n  --ink-tertiary: #[0-9a-f]{6};\n\}/);
  assert.match(css, /\.channel-insert small \{ color: var\(--ink-tertiary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.channel-strip-popover > footer > div span \{ margin-top: 2px; color: var\(--ink-secondary\); font: 10px "JetBrains Mono"; \}/);
});

test("chrome and transport: meta lines use the secondary ink, labels the tertiary ink, nothing under 10px", () => {
  assert.match(css, /\.brand span, \.eyebrow \{ display: block; color: var\(--ink-tertiary\); font: 500 10px\/1\.5 "JetBrains Mono";/);
  assert.match(css, /\.queue-row small \{ margin-top: 3px; color: var\(--ink-secondary\); font-size: 10px; \}/);
  assert.match(css, /\.transport-track-copy small \{ color: var\(--ink-secondary\);/);
  assert.match(css, /\.transport-status-card span \{ color: var\(--ink-tertiary\); font-size: 10px;/);
  assert.match(css, /\/\* Readability pass: retain dense instrumentation without sub-10px desktop text\. \*\/[\s\S]*?\.loopback-status \{\n  font-size: 10px;/);
});

test("meters and now playing: scale ticks and deck state use the tertiary ink, labels the secondary ink", () => {
  assert.match(css, /\.scale \{ [^}]*color: var\(--ink-tertiary\); font: 10px "JetBrains Mono"; \}/);
  assert.match(css, /\.readouts span, \.data-panel dt \{ display: block; color: var\(--ink-secondary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.energy small \{ font: 10px "JetBrains Mono"; color: var\(--ink-secondary\);/);
  assert.match(css, /\.cd-deck-head b \{ color: var\(--ink-tertiary\); font: 10px "JetBrains Mono"; \}/);
  const nowPlaying = read("src/styles/appearance/nowplaying.css");
  // The artist line is not dimmed below the secondary ink any more.
  assert.match(nowPlaying, /\.cd-track-artist \{[^}]*font-size: 10px;[^}]*\}/);
  assert.doesNotMatch(nowPlaying.match(/\.cd-track-artist \{[^}]*\}/)[0], /opacity/);
});

// Column heads are read to make sense of the table, so they are not decorative:
// tertiary would be 3.9:1 on the raised card #152328.
test("playlist and media centre: column heads, meta lines and paths are secondary", () => {
  assert.match(css, /\.table-head \{ height: 31px; color: var\(--ink-secondary\);[^}]*font: 10px "JetBrains Mono"; \}/);
  assert.match(css, /\.table-row small \{ color: var\(--ink-secondary\); font-size: 10px;/);
  assert.match(css, /\.library-entry-type, \.library-entry-size \{ color: var\(--ink-secondary\); font: 10px "JetBrains Mono"; \}/);
  assert.match(css, /\.folder-breadcrumb span \{[^}]*color: var\(--ink-secondary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.library-detail-head \{[^}]*color: var\(--ink-secondary\);[^}]*font: 10px "JetBrains Mono"; \}/);
  assert.match(read("src/styles/workspace-modules.css"), /\.app-shell \.library-header \.library-stat span \{ margin: 0; font-size: 10px; \}/);
});

test("online page: artist, album, duration and status lines read at the secondary ink and at least 10px", () => {
  assert.match(css, /\.netease-song span \{ color: var\(--ink-secondary\); font-size: 10px; \}\n\.netease-song small \{ color: var\(--ink-secondary\); font-size: 10px; \}/);
  assert.match(css, /\.netease-results time \{ color: var\(--ink-secondary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.netease-status \{[^}]*color: var\(--ink-secondary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.netease-index \{ color: var\(--ink-tertiary\); font: 10px "JetBrains Mono";/);
  // The roomier stream-source rows keep the artist a step above the album.
  assert.match(css, /\.netease-provider:not\(\.netease-login-gate\) \.netease-song span \{ font-size: 11px; \}\n\.netease-provider:not\(\.netease-login-gate\) \.netease-song small \{ font-size: 10px; \}/);
});

test("output and appearance settings: hints and field labels use the secondary ink at 10px or more", () => {
  for (const selector of [
    String.raw`\.native-output-switch`, String.raw`\.native-mode-options button > small`, String.raw`\.native-advanced-settings label`,
    String.raw`\.appearance-controls span small`, String.raw`\.animation-transition-field > small`, String.raw`\.gpu-quality-field > small`,
  ]) {
    const rule = css.match(new RegExp(`\\n${selector} \\{([^}]*)\\}`));
    assert.ok(rule, selector);
    assert.match(rule[1], /color: var\(--ink-secondary\);/, selector);
    assert.match(rule[1], /font(-size)?: 10px/, selector);
  }
  assert.match(css, /\.native-overview-status > small \{ color: var\(--ink-secondary\); \}/);
  assert.match(css, /\.native-signal-flow i \{ color: var\(--ink-tertiary\);/);
});

test("VST rack and video sidebar: vendor, path and scan lines are secondary, slot numbers and format tags tertiary", () => {
  assert.match(css, /\.vst-plugin-list small \{[^}]*color: var\(--ink-secondary\); font: 10px "JetBrains Mono"; \}\n\.vst-plugin-list span \{[^}]*color: var\(--ink-secondary\); font: 10px "JetBrains Mono"; \}\n\.vst-plugin-list em \{ color: var\(--ink-tertiary\); font: normal 10px "JetBrains Mono"; \}/);
  assert.match(css, /\.vst-scan-summary small \{[^}]*color: var\(--ink-secondary\); font: 10px "JetBrains Mono";/);
  assert.match(css, /\.vst-slot > span \{ color: var\(--ink-tertiary\); font: 10px "JetBrains Mono";/);
  // The quarantine detail keeps its warm hue but clears 4.5:1 on the darkest panel.
  const quarantine = css.match(/\.vst-quarantine-list small \{ color: (#[0-9a-f]{6}); \}/)[1];
  assert.ok(ratio(quarantine, DARK_PANELS[0]) >= 4.5, quarantine);
  assert.match(read("src/components/VideoView.css"), /\.video-sidebar-scale\{[^}]*color:var\(--ink-tertiary\);font:10px "JetBrains Mono"\}/);
});

// Every stylesheet the renderer loads, in any theme or media query.
const stylesheets = (() => {
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(relative);
      else if (entry.name.endsWith(".css")) files.push(relative);
    }
  };
  walk("src");
  return files;
})();

test("no stylesheet sets text below the 10px floor", () => {
  assert.ok(stylesheets.length > 10);
  const small = [];
  for (const file of stylesheets) {
    const text = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of text.matchAll(/(?:^|[;{\s])(font-size|font)\s*:\s*([^;}]*)/g)) {
      for (const size of match[2].matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px/g)) {
        // The font shorthand's first px value is the size; line heights come after a slash.
        const value = Number(size[1]);
        const before = match[2].slice(0, size.index);
        if (before.includes("/")) continue;
        if (value > 0 && value < 10) small.push(`${file}: ${match[0].trim()}`);
        if (match[1] === "font") break;
      }
    }
  }
  assert.deepEqual(small, []);
});

// Hard-coded mid greys on the dark theme may not be dimmer than the tertiary ink.
// Dark text on accent fills, light-surface rules and white QR tiles are other surfaces.
test("dark-theme rules use no hard-coded grey text dimmer than the tertiary ink", () => {
  const floor = ratio(dark.tertiary, DARK_PANELS[0]) - .01;
  const darkFiles = stylesheets.filter(file => !/menu-theme\.css$/.test(file));
  const dim = [];
  for (const file of darkFiles) {
    const text = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].trim();
      if (/light|qr-image|@/.test(selector)) continue;
      for (const declaration of rule[2].matchAll(/(?:^|;)\s*color:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi)) {
        const hex = declaration[1].length === 4 ? `#${[...declaration[1].slice(1)].map(c => c + c).join("")}` : declaration[1];
        const rgb = color.parseColor(hex);
        if (Math.max(...rgb) - Math.min(...rgb) >= 70) continue; // a hue, not a grey
        const value = ratio(hex, DARK_PANELS[0]);
        if (value > 1.6 && value < floor) dim.push(`${file}: ${selector.slice(-70)} ${hex} ${value.toFixed(2)}:1`);
      }
    }
  }
  assert.deepEqual(dim, []);
});
