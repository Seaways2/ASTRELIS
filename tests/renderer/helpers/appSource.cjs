// App.tsx was split into src/app, src/hooks and src/components; source-text tests
// read the shell and its extracted modules together so their assertions keep
// covering the same code. The hooks are listed in the order App calls them.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../..");
const modules = [
  "src/App.tsx",
  "src/app/appShell.ts",
  "src/app/WithDisplayTime.tsx",
  "src/app/useImmersiveMode.ts",
  "src/app/useVolumeRouting.ts",
  "src/app/useWindowPresence.ts",
  "src/app/VisualTuningPanel.tsx",
  "src/hooks/useReducedMotion.ts",
  "src/hooks/useShellAccent.ts",
  "src/hooks/useBackgroundMenu.ts",
  "src/hooks/useVisualizerBackend.ts",
  "src/hooks/useVisualizerWheel.ts",
  "src/hooks/usePageTransition.ts",
  "src/hooks/usePlaybackPrefetch.ts",
  "src/hooks/usePlayerStartup.ts",
  "src/hooks/useTitlebarGrace.ts",
  "src/hooks/useLocalPlayback.ts",
  "src/hooks/useLocalPlaybackSource.ts",
  "src/hooks/useLocalTransport.ts",
  "src/hooks/useAnalysisRouting.ts",
  "src/hooks/usePlaybackProgress.ts",
  "src/hooks/useTransportControls.ts",
  "src/hooks/useWindowModeKeys.ts",
  "src/hooks/useWindowAppearance.ts",
  "src/hooks/useFileDrop.ts",
  "src/hooks/useOnlineRoute.ts",
  "src/hooks/useOutputDevice.ts",
  "src/utils/vstControl.ts",
  "src/components/AppTitlebar.tsx",
  "src/components/WindowResizeHandles.tsx",
  "src/components/AppSidebar.tsx",
  "src/components/NowPlayingStage.tsx",
  "src/components/ImmersiveActions.tsx",
  "src/components/TransportBar.tsx"
];

function readAppSource() {
  return modules.map(file => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n")).join("\n");
}

module.exports = { readAppSource, appModules: modules };
