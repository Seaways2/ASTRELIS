// 2.18.40: every passing notice sits in one bottom-right column (ToastStack), so
// errors, VST/output notices and "queue updated" stack instead of overlapping.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the notices render inside one ToastStack, the online-rack toast one marked line", () => {
  const app = readAppSource();
  const start = app.indexOf("<ToastStack>");
  const end = app.indexOf("</ToastStack>");
  assert.ok(start > 0 && end > start, "ToastStack wraps the notices");
  const stack = app.slice(start, end);
  for (const name of ["<OnlineRackDemoToast />", 'className="error-toast"', 'className="vst-notice-toast"', "output-notice-toast"]) assert.ok(stack.includes(name), name);
  // ONLINE-RACK-DEMO: the online-rack progress toast is one marked line.
  assert.match(stack, /<OnlineRackDemoToast \/>\{\/\* ONLINE-RACK-DEMO: download\/decode progress \*\/\}\n/);
  // Long errors and output notices are clamped, with the whole text as a tooltip.
  assert.match(stack, /<ToastText text=\{tm\(activeError\)\} \/>/);
  assert.match(stack, /<ToastText text=\{outputNotice\.text\} \/>/);
  const toast = read("src/components/ToastStack.tsx");
  assert.match(toast, /<div className="toast-stack-slot" \/>/);
  assert.match(toast, /title=\{text\}/);
  // The library's queue notice is portalled into the stack's slot.
  assert.match(read("src/components/MusicLibrary.tsx"), /querySelector<HTMLElement>\("\.toast-stack-slot"\)/);
});

test("the old hard-coded offsets are gone and the stack covers compact and light themes", () => {
  const global = readGlobalStyles();
  assert.doesNotMatch(global, /\.error-toast \+ \.vst-notice-toast/);
  assert.doesNotMatch(global, /\.vst-notice-toast \+ \.vst-notice-toast/);
  assert.doesNotMatch(global, /\.compact-mode \.error-toast \{ bottom/);
  const css = read("src/styles/appearance/chrome.css");
  assert.match(css, /\.toast-stack \{[^}]*position: fixed;[^}]*bottom: var\(--toast-bottom\);[^}]*flex-direction: column;/);
  assert.match(css, /\.toast-stack :is\(\.error-toast, \.vst-notice-toast, \.library-queue-notice, \.online-rack-demo-toast, \.convert-toast\) \{[^}]*position: relative;[^}]*inset: auto;/);
  assert.match(css, /\.app-shell\.theme-light \.toast-stack \.error-toast \{/);
  assert.match(css, /\.app-shell\.theme-light \.toast-stack \.library-queue-notice \{/);
  assert.match(css, /\.app-shell\.compact-mode \.toast-stack \{[^}]*top: 46px;/);
  assert.match(css, /-webkit-line-clamp: 3;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.toast-stack > \*/);
  assert.doesNotMatch(css, /\.toast-stack[^{]*\{[^}]*backdrop-filter: blur/);
});

test("the compact window puts an error before every other notice and lets the output notice expand", () => {
  const css = read("src/styles/appearance/chrome.css");
  // "Newest card wins" only applies when there is no error ...
  assert.match(css, /\.app-shell\.compact-mode \.toast-stack:not\(:has\(> \.error-toast\)\) > :not\(\.toast-stack-slot\):has\(~ :not\(\.toast-stack-slot\)\),/);
  assert.match(css, /\.app-shell\.compact-mode \.toast-stack:not\(:has\(> \.error-toast\)\):has\(> \.toast-stack-slot > \*\) > :not\(\.toast-stack-slot\),/);
  // ... otherwise the error hides the others, the queue notice in the slot included.
  assert.match(css, /\.app-shell\.compact-mode \.toast-stack:has\(> \.error-toast\) > :not\(\.error-toast, \.toast-stack-slot\),/);
  assert.match(css, /\.app-shell\.compact-mode \.toast-stack:has\(> \.error-toast\) > \.toast-stack-slot > \*,/);
  assert.doesNotMatch(css, /\.app-shell\.compact-mode \.toast-stack > :not\(\.toast-stack-slot\):has/);
  // The one-line strip rule must not catch an expanded ToastText inside the output notice.
  assert.match(css, /:is\(\.toast-text:not\(\.expanded\), \.vst-notice-toast span:not\(\.toast-text\), /);
});
