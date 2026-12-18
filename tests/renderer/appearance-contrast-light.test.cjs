// The light theme forced every neutral text element to #000 with !important, so an
// artist line, a track count or an eyebrow looked exactly as heavy as the title next
// to it. The blanket rule now hands out three ink tiers instead.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.resolve(__dirname, "../../src/styles/global.css"), "utf8").replace(/\r\n/g, "\n");

const ELEMENTS = "h1, h2, h3, h4, p, label, small, b, strong, span, em, time, dt, dd,\n  button, a, select, input, textarea, summary";
const head = `.app-shell.theme-light :is(\n  ${ELEMENTS}\n)`;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const base = css.indexOf(`.app-shell.theme-light,\n${head} {\n  color: var(--ink-primary) !important;\n  text-shadow: none !important;\n}`);
const secondary = css.match(new RegExp(`${escape(head)}:where\\(\\n([^{}]*?)\\n\\) \\{ color: var\\(--ink-secondary\\) !important; \\}`));
const tertiary = css.match(new RegExp(`${escape(head)}:where\\(\\n([^{}]*?)\\n\\) \\{ color: var\\(--ink-tertiary\\) !important; \\}`));
// Split a selector list on top-level commas (":not(.a, .b)" stays whole).
const list = match => {
  const items = [];
  let depth = 0;
  let current = "";
  for (const char of match[1]) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) { items.push(current.trim()); current = ""; continue; }
    current += char;
  }
  items.push(current.trim());
  return items.filter(Boolean);
};

test("neutral light-theme text takes the primary ink instead of pure black", () => {
  assert.ok(base > 0, "the base rule gives the primary ink");
  assert.doesNotMatch(css, /\.app-shell\.theme-light :is\(\n  h1, h2[^)]*\) \{\n  color: #000 !important;/);
  assert.match(css, /\.app-shell\.theme-light :is\(input, textarea\)::placeholder \{ color: var\(--ink-secondary\) !important; \}/);
});

test("secondary and tertiary rules repeat the base element list, so they share its specificity and order", () => {
  assert.ok(secondary && tertiary, "both tier rules exist");
  // :where() adds nothing, so all three rules are (0,2,1); the tiers come right after the base rule.
  assert.ok(base < secondary.index && secondary.index < tertiary.index);
  // The accent, status and photo-overlay restores still come later and are more specific.
  const mosaic = css.indexOf(".app-shell.theme-light .library-view-mosaic .library-entry-title,");
  const accent = css.indexOf("/* Restore foregrounds whose color is intentionally driven by the selected");
  const status = css.indexOf("/* Functional status colors remain semantic rather than becoming neutral");
  assert.ok(tertiary.index < mosaic && mosaic < accent && accent < status);
});

test("the elements that are secondary or decorative in the dark theme step down in the light theme too", () => {
  const second = list(secondary);
  for (const selector of [
    ".queue-row small", ".transport-track-copy small", ".table-row small", ".library-entry-primary",
    ".library-entry-type", ".library-stat span", ".folder-breadcrumb span", ".netease-song span",
    ".netease-song small", ".netease-results time", ".theme-card small", ".appearance-controls span small",
    ".native-mode-options button > small", ".vst-plugin-list small", ".vst-slot small",
    // Column heads are read with the table, so they are secondary, not decorative.
    ".table-head > span", ".library-detail-head > span",
    // Dark-theme secondary text that the base rule would otherwise paint primary.
    ".channel-strip-popover > footer > div span", ".channel-slot-name small", ".video-sidebar-current small",
    ".video-channel-footer > div span", ".vst-browser footer > span", ".vst-browser footer > small", ".netease-empty span",
  ]) assert.ok(second.includes(selector), `${selector} is secondary`);
  const third = list(tertiary);
  for (const selector of [".brand span", ".eyebrow", ".scale > span", ".track-number", ".netease-index", ".vst-slot > span"]) {
    assert.ok(third.includes(selector), `${selector} is tertiary`);
  }
  // Accent-filled or semantic states are left to their own rules.
  assert.ok(second.includes(".facet-tabs button:not(.active)"));
  assert.ok(!second.some(selector => /folder-parent-action|\.active$|mosaic/.test(selector)));
});

test("the lower tiers name the element that carries the text, so the base rule cannot cover them", () => {
  const second = list(secondary);
  const third = list(tertiary);
  // The base rule colors the inner <span> directly, so a tier on its <label> or
  // <details> would not reach the text; .vst-directory text is set by menu-theme.css.
  for (const selector of [".favorite-bulk-actions label > span", ".system-runtime-info > summary", ".system-runtime-info > p"]) {
    assert.ok(second.includes(selector), `${selector} is secondary`);
  }
  assert.ok(!second.some(selector => /^\.(favorite-bulk-actions|native-advanced-settings) label$|^\.system-runtime-info$|^\.vst-directory/.test(selector)));
  // Only the NOW PLAYING and PLAYBACK eyebrows are tertiary: the compact window's
  // scrolling title (<b class="queue-scrolling-title"><span>) and the video
  // transport's List/Volume button labels are spans inside the same containers.
  assert.ok(third.includes(".now-status-copy > span"));
  assert.ok(third.includes(".playback-queue-status > span"));
  assert.ok(!third.some(selector => /^\.now-status span$|^\.transport-status-card span$/.test(selector)));
  const app = fs.readFileSync(path.resolve(__dirname, "../../src/App.tsx"), "utf8");
  assert.match(app, /<div className="now-status-copy"><span>\{shell \? skinCaption\(skin\.themeFamily, resolvedLanguage\) : "NOW PLAYING"\}<\/span>\{compactMode \? <ScrollingTitle/);
  assert.match(app, /<span className="playback-queue-status"><span>PLAYBACK<\/span>/);
});

test("the light theme's ice text scale is the same three tiers", () => {
  assert.match(css, /\.app-shell\.theme-light:not\(\.obs-mode\):not\(\.immersive-mode\) \{\n  --ice-text: var\(--ink-primary\);\n  --ice-text-secondary: var\(--ink-secondary\);\n  --ice-text-muted: var\(--ink-tertiary\);/);
});
