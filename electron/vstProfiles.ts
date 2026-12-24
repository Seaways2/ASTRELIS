import { app } from "electron";
import path from "node:path";
import { playbackEngineGate, sendPlaybackCommand } from "./nativePlaybackEngine";
import { VstStateProfiles } from "./vstStateProfiles";

/** Where the native host keeps plugin parameters: one folder per profile, music and video. */
let vstProfiles: VstStateProfiles | undefined;
function getVstProfiles() { return vstProfiles ??= new VstStateProfiles(path.join(app.getPath("userData"), "vst-states")); }
export function vstStateDirectory() { return getVstProfiles().directory(); }
export async function switchVstProfile(profile: "music" | "video") {
  const engine = playbackEngineGate?.current();
  await getVstProfiles().switchTo(profile, Boolean(engine && !engine.killed), sendPlaybackCommand);
}

export function vstStateFileForPlugin(pluginId: string) {
  // Keep this in sync with PlaybackEngine::stableStateHash. The filename is
  // derived from the JUCE format identifier, so user/plugin text never enters
  // the filesystem path directly.
  const offset = 1469598103934665603n;
  const prime = 1099511628211n;
  const mask = (1n << 64n) - 1n;
  let hash = offset;
  for (const byte of Buffer.from(pluginId, "utf8")) hash = ((hash ^ BigInt(byte)) * prime) & mask;
  return path.join(vstStateDirectory(), `${hash.toString(16).padStart(16, "0")}.vststate`);
}
