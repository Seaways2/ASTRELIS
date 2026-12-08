// 2.19.4: Settings -> Default player and the installer's file-type page share
// build/file-associations.ps1. Registry changes are only ever planned here
// (-DryRun); Status only reads.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const script = path.join(root, "build/file-associations.ps1");
const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const run = (...args) => spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args], { encoding: "utf8", windowsHide: true });
const listIn = (source, pattern) => [...pattern.exec(source)[1].matchAll(/["']\.?([a-z0-9]+)["']/g)].map(match => match[1]);
const scriptList = kind => listIn(read("build/file-associations.ps1"), new RegExp(`${kind} = @\\{[\\s\\S]*?Extensions = @\\(([^)]*)\\)`));
const exe = "C:\\Program Files\\ASTRELIS Test\\ASTRELIS.exe";

test("the claimed extensions are the ones ASTRELIS plays (minus ts and mpv)", () => {
  const audio = listIn(read("electron/library/media/audioFormats.ts"), /AUDIO_EXTENSIONS[^[]*\[([^\]]*)\]/).map(ext => ext.replace(/^\./, ""));
  const video = listIn(read("electron/videoPlayer.ts"), /videoExtensions[^[]*\[([^\]]*)\]/);
  assert.ok(audio.length >= 17 && video.length >= 30);
  assert.deepEqual([...scriptList("Audio")].sort(), [...audio].sort());
  assert.deepEqual([...scriptList("Video")].sort(), video.filter(ext => ext !== "ts" && ext !== "mpv").sort());
  // The visible format counts follow the lists.
  const messages = read("src/i18n/systemSettings.ts");
  assert.match(messages, new RegExp(`${scriptList("Audio").length} 种音频格式`));
  assert.match(messages, new RegExp(`${scriptList("Video").length} 种视频格式`));
  assert.match(read("build/installer.nsh"), new RegExp(`等 ${scriptList("Video").length} 种`));
});

test("the script is UTF-8 with BOM (Windows PowerShell 5.1 reads it as GBK otherwise)", () => {
  assert.deepEqual([...fs.readFileSync(script).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("Register plans a per-user candidate and never overwrites another player's file type", { skip: process.platform !== "win32" }, () => {
  const result = run("-Action", "Register", "-Kinds", "Audio", "-Executable", exe, "-Language", "zh-CN", "-DryRun");
  assert.equal(result.status, 0, result.stderr);
  const ops = JSON.parse(result.stdout);
  const find = (op, key, name) => ops.find(item => item.op === op && item.key === key && item.name === name);
  assert.equal(find("string", "Software\\Classes\\ASTRELIS Audio\\shell\\open\\command", "").value, `"${exe}" "%1"`);
  assert.equal(find("string", "Software\\ASTRELIS\\Capabilities\\Audio", "ApplicationName").value, "星律 · 音频");
  assert.equal(find("string", "Software\\ASTRELIS\\Capabilities\\Audio\\FileAssociations", ".flac").value, "ASTRELIS Audio");
  assert.equal(find("string", "Software\\RegisteredApplications", "ASTRELIS Audio").value, "Software\\ASTRELIS\\Capabilities\\Audio");
  assert.equal(find("dword", "Software\\ASTRELIS\\Associations", "Audio").value, 1);
  assert.ok(find("none", "Software\\Classes\\.mp3\\OpenWithProgids", "ASTRELIS Audio"));
  // Every write stays in HKCU under these roots, and a type's own default only ever names our ProgID.
  for (const item of ops) {
    assert.match(item.key, /^Software\\(Classes\\|ASTRELIS\\|RegisteredApplications$)/, item.key);
    if (/^Software\\Classes\\\.[a-z0-9]+$/.test(item.key)) assert.equal(item.value, "ASTRELIS Audio");
  }
  assert.ok(!ops.some(item => /Video|UserChoice/.test(item.key)));
  // A machine-wide entry (e.g. HKLM .mp3 = WMP11.AssocFile.MP3) is never shadowed by a per-user default.
  const probe = "$o=[ordered]@{}; foreach($e in $args){ $k=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('Software\\Classes\\.'+$e); $o[$e]=if($k){[string]$k.GetValue('')}else{''} }; ConvertTo-Json -InputObject $o -Compress";
  const machine = JSON.parse(spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", `& { ${probe} } ${scriptList("Audio").join(" ")}`], { encoding: "utf8", windowsHide: true }).stdout);
  for (const [ext, value] of Object.entries(machine)) {
    if (value && value !== "ASTRELIS Audio") assert.ok(!find("string", `Software\\Classes\\.${ext}`, ""), `.${ext} belongs to ${value}`);
  }
  // The installer passes its numeric LANGID.
  const japanese = JSON.parse(run("-Action", "Register", "-Kinds", "Video", "-Executable", exe, "-Language", "1041", "-DryRun").stdout);
  assert.equal(japanese.find(item => item.name === "ApplicationName").value, "アストレリス · ビデオ");
});

test("Unregister removes only ASTRELIS entries, and -KeepChoice leaves the remembered choice", { skip: process.platform !== "win32" }, () => {
  const result = run("-Action", "Unregister", "-Kinds", "Audio,Video", "-KeepChoice", "-DryRun");
  assert.equal(result.status, 0, result.stderr);
  const ops = JSON.parse(result.stdout);
  assert.ok(ops.every(item => item.op === "deleteKey" || item.op === "deleteValue"));
  for (const item of ops) {
    if (item.op === "deleteKey") assert.match(item.key, /^Software\\(Classes\\ASTRELIS (Audio|Video)|ASTRELIS\\Capabilities\\(Audio|Video))$/);
    else if (item.name) assert.match(item.name, /^ASTRELIS (Audio|Video)$/);
  }
  const remembered = JSON.parse(run("-Action", "Unregister", "-Kinds", "Video", "-DryRun").stdout);
  assert.deepEqual(remembered.filter(item => item.op === "dword"), [{ op: "dword", key: "Software\\ASTRELIS\\Associations", name: "Video", value: 0 }]);
});

// Read-only probe: what opens each extension, and what each ProgID's command is (pszExtra must be a real NULL).
const probe = (kinds) => {
  const code = `Add-Type -Namespace P -Name N -MemberDefinition '[System.Runtime.InteropServices.DllImport("shlwapi.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int AssocQueryString(uint f, int s, string a, string x, System.Text.StringBuilder o, ref uint n);'
$o=[ordered]@{}; foreach($e in $args){ $n=[uint32]1024; $b=New-Object Text.StringBuilder 1024; $hr=[P.N]::AssocQueryString(0x420,2,'.'+$e,[Management.Automation.Language.NullString]::Value,$b,[ref]$n); $o[$e]=if($hr -eq 0){$b.ToString()}else{''} }
foreach($p in 'ASTRELIS Audio','ASTRELIS Video'){ $k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Classes\\'+$p+'\\shell\\open\\command'); $o[$p]=if($k){[string]$k.GetValue('')}else{''} }
ConvertTo-Json -InputObject $o -Compress`;
  const result = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", `& { ${code} } ${kinds.join(" ")}`], { encoding: "utf8", windowsHide: true });
  return JSON.parse(result.stdout);
};

test("Status counts the types that really open in the given program", { skip: process.platform !== "win32" }, () => {
  const video = scriptList("Video");
  const openers = probe(video);
  const counts = new Map();
  for (const ext of video) if (openers[ext]) counts.set(openers[ext].toLowerCase(), (counts.get(openers[ext].toLowerCase()) || 0) + 1);
  const [program, expected] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
  if (!program) return; // nothing on this machine opens a video type through a classic program
  const state = JSON.parse(run("-Action", "Status", "-Executable", program, "-DryRun").stdout);
  assert.equal(state.video.default, expected, program);
});

test("-StaleOnly drops only registrations that point at another ASTRELIS.exe", { skip: process.platform !== "win32" }, () => {
  const commands = probe([]);
  const plan = executable => JSON.parse(run("-Action", "Unregister", "-Kinds", "Audio,Video", "-KeepChoice", "-StaleOnly", "-Executable", executable, "-DryRun").stdout);
  const stale = plan(exe);
  for (const [progId, command] of [["ASTRELIS Audio", commands["ASTRELIS Audio"]], ["ASTRELIS Video", commands["ASTRELIS Video"]]]) {
    assert.equal(stale.some(item => item.key === `Software\\Classes\\${progId}` && item.op === "deleteKey"), Boolean(command), progId);
    const current = /^"([^"]+)"/.exec(command || "");
    if (current) assert.ok(!plan(current[1]).some(item => item.key === `Software\\Classes\\${progId}`), `${progId} points at ${current[1]}`);
  }
  assert.ok(stale.every(item => item.op !== "dword"));
  assert.notEqual(run("-Action", "Unregister", "-Kinds", "Audio", "-StaleOnly", "-DryRun").status, 0, "-StaleOnly needs -Executable");
});

test("Status reads both kinds; bad input fails without changing anything", { skip: process.platform !== "win32" }, () => {
  const result = run("-Action", "Status", "-Executable", exe, "-DryRun");
  assert.equal(result.status, 0, result.stderr);
  const state = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(state), ["audio", "video"]);
  assert.equal(state.audio.total, scriptList("Audio").length);
  assert.equal(state.video.total, scriptList("Video").length);
  assert.equal(state.audio.default, 0);
  for (const args of [["-Action", "Register", "-Kinds", "Music", "-Executable", exe], ["-Action", "Register", "-Kinds", "Audio"], ["-Action", "Register", "-Kinds", "Audio", "-Executable", "C:\\x\\ASTRELIS.cmd"]]) {
    const bad = run(...args, "-DryRun");
    assert.notEqual(bad.status, 0, args.join(" "));
    assert.equal(bad.stdout.trim(), "");
  }
});

const loadIpc = ({ available = true, runImpl } = {}) => {
  const handlers = new Map();
  const calls = [];
  const opened = [];
  const window = { webContents: { mainFrame: {} } };
  const electron = { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } };
  const file = path.join(root, "dist-electron/ipc/fileAssociationIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  try {
    const loaded = require(file);
    const status = JSON.stringify({ audio: { registered: true, total: 17, default: 17, choice: true }, video: { registered: false, total: 31, default: 0, choice: null } });
    loaded.registerFileAssociationIpc({
      getMainWindow: () => window,
      available: () => available,
      run: async args => { calls.push(args); return runImpl ? runImpl(args) : args[1] === "Status" ? status : ""; },
      openExternal: async url => { opened.push(url); },
      executable: () => exe,
      language: () => "ja-JP",
      log: () => {}
    });
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    return { loaded, handlers, calls, opened, event, invoke: (channel, ...args) => handlers.get(channel)(event, ...args) };
  } finally { Module._load = originalLoad; }
};

test("IPC: register runs the script for one kind, then opens Windows default apps at ASTRELIS", async () => {
  const { calls, opened, invoke, handlers } = loadIpc();
  const result = await invoke("file-association:register", "video");
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], ["-Action", "Register", "-Kinds", "Video", "-Executable", exe, "-Language", "ja-JP"]);
  assert.deepEqual(opened, ["ms-settings:defaultapps?registeredAppUser=ASTRELIS%20Video"]);
  assert.equal(result.state.audio.default, 17);
  await invoke("file-association:unregister", "audio");
  assert.deepEqual(calls.at(-2), ["-Action", "Unregister", "-Kinds", "Audio", "-Executable", exe, "-Language", "ja-JP"]);
  assert.equal(opened.length, 1, "unregister does not open settings");
  // Only the main window's top frame, and only known kinds.
  const window = { webContents: {} };
  assert.equal((await handlers.get("file-association:register")({ sender: window.webContents, senderFrame: {} }, "audio")).ok, false);
  assert.equal((await invoke("file-association:register", "pdf")).ok, false);
  assert.equal(await invoke("file-association:open-settings", "../x"), false);
  assert.equal(calls.filter(args => args[1] === "Register").length, 1);
});

test("IPC: the source build is unavailable, runs serialize, and bad status is an error", async () => {
  const off = loadIpc({ available: false });
  assert.deepEqual(await off.invoke("file-association:state"), { ok: true, state: { available: false } });
  assert.equal((await off.invoke("file-association:register", "audio")).error, "UNAVAILABLE");
  assert.equal(off.calls.length, 0);
  assert.equal(off.opened.length, 0);

  let active = 0, peak = 0;
  const busy = loadIpc({ runImpl: async args => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    if (args[1] === "Register") throw new Error("Access denied");
    return "{\"audio\":{\"registered\":false,\"total\":17,\"default\":0,\"choice\":null},\"video\":{\"registered\":false,\"total\":31,\"default\":0,\"choice\":null}}";
  } });
  const [failed, state] = await Promise.all([busy.invoke("file-association:register", "audio"), busy.invoke("file-association:state")]);
  assert.equal(peak, 1);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Access denied/);
  assert.equal(failed.state.audio.registered, false);
  assert.equal(busy.opened.length, 0, "a failed registration does not open settings");
  assert.equal(state.ok, true);

  assert.throws(() => busy.loaded.parseAssociationState("{\"audio\":{}}"));
  assert.throws(() => busy.loaded.parseAssociationState("not json"));
  assert.equal(busy.loaded.parseAssociationState("{\"audio\":{\"registered\":true,\"total\":2,\"default\":9},\"video\":{\"registered\":false,\"total\":1,\"default\":0}}").audio.default, 2);
});

test("main wires the IPC to the packaged script; the installer page and uninstall use the same script", () => {
  const main = read("electron/main.ts");
  assert.match(main, /registerFileAssociationIpc\(\{[\s\S]*?available: \(\) => app\.isPackaged && process\.platform === "win32",[\s\S]*?path\.join\(process\.resourcesPath, "file-associations\.ps1"\)/);
  assert.match(read("electron/preload.ts"), /fileAssociation: \{\n\s*state: \(\) => ipcRenderer\.invoke\("file-association:state"\)/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.build.fileAssociations, undefined, "electron-builder would register audio unconditionally");
  assert.ok(pkg.build.extraResources.some(item => item.from === "build/file-associations.ps1" && item.to === "file-associations.ps1"));
  const nsh = read("build/installer.nsh");
  assert.match(nsh, /Page custom DataPage DataPageLeave\r?\n\s*Page custom AssocPage AssocPageLeave/);
  // Installer-only variables and functions stay out of the uninstaller build (NSIS -WX).
  const installerOnly = nsh.match(/!ifndef BUILD_UNINSTALLER\r?\n([\s\S]*?)!endif/)[1];
  for (const name of ["AssocAudio", "AssocVideo", "AssocAudioBox", "AssocVideoBox"]) assert.match(installerOnly, new RegExp(`Var ${name}\\r?\\n`));
  assert.match(nsh, /-File "\$INSTDIR\\resources\\file-associations\.ps1" -Action \$R7 -Kinds \$R8 -Executable "\$INSTDIR\\ASTRELIS\.exe" -Language \$LANGUAGE/);
  // $installMode is declared by multiUser.nsh, which is included after this file: only macros may read it.
  const outside = nsh.replace(/!macro [\s\S]*?!macroend/g, "");
  assert.doesNotMatch(outside, /\$installMode/);
  assert.match(nsh, /!macro customPageAfterChangeDir[\s\S]*?Function AssocInstallMode[\s\S]*?\$installMode == "all"[\s\S]*?!macroend/);
  assert.match(nsh, /Function AssocPage\r?\n[^\n]*\r?\n\s*Call AssocInstallMode\r?\n\s*\$\{If\} \$0 == "all"\r?\n\s*Abort/);
  assert.match(nsh, /!macro customInstall[\s\S]*?\$\{If\} \$installMode == "all"[\s\S]*?-Action Unregister -Kinds Audio,Video -KeepChoice -StaleOnly -Executable "\$INSTDIR\\ASTRELIS\.exe"[\s\S]*?\$\{Else\}[\s\S]*?Call ApplyAssoc[\s\S]*?!macroend/);
  assert.match(read("build/file-associations.ps1"), /\[Management\.Automation\.Language\.NullString\]::Value/);
  // Back skips the leave function, so every click saves the choice.
  assert.match(nsh, /\$\{NSD_OnClick\} \$AssocAudioBox AssocToggle/);
  assert.match(nsh, /\$\{NSD_OnClick\} \$AssocVideoBox AssocToggle/);
  // The UI gets the script's own reason, not Node's "Command failed: <command line>".
  assert.match(main, /throw new Error\(String\(detail\.stderr \?\? ""\)\.trim\(\) \|\| \(detail\.killed \? "TIMEOUT" : "FAILED"\)\);/);
  const uninstall = nsh.match(/!macro customUnInstall([\s\S]*?)!macroend/)[1];
  assert.match(uninstall, /\$\{IfNot\} \$\{isUpdated\}\r?\n\s*CopyFiles \/SILENT "\$INSTDIR\\resources\\file-associations\.ps1"[\s\S]*?-Action Unregister -Kinds Audio,Video -KeepChoice/);
});
