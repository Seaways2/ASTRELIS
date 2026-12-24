import { useEffect, useRef, useState } from "react";
import { audioEngine } from "../audio/AudioEngine";
import type { OutputDevice } from "../types/audio";

/** The chosen output device: applied to both players, remembered, and replaced only after it is really gone. */
export function useOutputDevice({ devices, setDevices, setDeviceError }: {
  devices: OutputDevice[]; setDevices(devices: OutputDevice[]): void; setDeviceError(message: string): void;
}) {
  const [deviceId, setDeviceId] = useState(localStorage.getItem("auralis.output") || "default");
  const restoredOutput = useRef(false);
  const selectedOutputIdRef = useRef(deviceId);
  const selectedOutputLabelRef = useRef(localStorage.getItem("auralis.output.label") || "");
  const outputFallbackTimerRef = useRef<number | undefined>(undefined);
  const rememberedOutputLabel = (id: string) => {
    if (id === "default") return "";
    return devices.find(device => device.id === id)?.label
      || (id === selectedOutputIdRef.current ? selectedOutputLabelRef.current : "");
  };
  const outputLabelKey = (label: string) => label
    .replace(/^(?:default|communications?|默认|通信|通讯)\s*[-–—:]\s*/i, "")
    .trim()
    .toLocaleLowerCase();

  const selectDevice = async (id: string, options: { silent?: boolean } = {}) => {
    if (!options.silent) setDeviceError("");
    const label = rememberedOutputLabel(id);
    const [localResult, onlineResult] = await Promise.allSettled([
      audioEngine.setOutput(id),
      window.desktop?.browser.setOutput(id === "default" ? "default" : label, id === "default")
    ]);
    const localOk = localResult.status === "fulfilled";
    const onlineOk = onlineResult.status === "fulfilled" && (!onlineResult.value || onlineResult.value.ok);
    if (localOk && onlineOk) {
      selectedOutputIdRef.current = id;
      selectedOutputLabelRef.current = label;
      setDeviceId(id);
      localStorage.setItem("auralis.output", id);
      if (id === "default") localStorage.removeItem("auralis.output.label");
      else if (label) localStorage.setItem("auralis.output.label", label);
    } else if (!options.silent) {
      const localMessage = localResult.status === "rejected" ? localResult.reason?.message : "";
      const onlineMessage = onlineResult.status === "rejected" ? onlineResult.reason?.message : onlineResult.value?.error;
      setDeviceError(localMessage || onlineMessage || "输出设备切换失败");
    }
  };

  useEffect(() => {
    if (!devices.length) return;
    const available = deviceId === "default" || devices.some((device) => device.id === deviceId);
    const selected = devices.find(device => device.id === deviceId);
    if (selected?.label) {
      selectedOutputIdRef.current = deviceId;
      selectedOutputLabelRef.current = selected.label;
      localStorage.setItem("auralis.output.label", selected.label);
    }
    window.clearTimeout(outputFallbackTimerRef.current);
    if (!restoredOutput.current) {
      restoredOutput.current = true;
      if (available) void selectDevice(deviceId, { silent: true });
    }
    if (!available) {
      const expectedDeviceId = deviceId;
      // Device endpoints can disappear briefly while the native backend opens
      // the next track. Confirm against a fresh enumeration before changing
      // the user's persistent output selection.
      outputFallbackTimerRef.current = window.setTimeout(async () => {
        const refreshed = await audioEngine.listOutputs().catch(() => [] as OutputDevice[]);
        setDevices(refreshed);
        if (selectedOutputIdRef.current !== expectedDeviceId) return;
        const restored = refreshed.some(device => device.id === expectedDeviceId);
        if (restored) {
          await selectDevice(expectedDeviceId);
          return;
        }
        const rememberedLabel = selectedOutputLabelRef.current;
        const replacement = rememberedLabel
          ? refreshed.find(device => outputLabelKey(device.label) === outputLabelKey(rememberedLabel))
          : undefined;
        if (replacement) {
          await selectDevice(replacement.id);
          return;
        }
        await selectDevice("default");
        setDeviceError("原输出设备已断开，已自动回退到系统默认输出");
      }, 2500);
    }
    return () => window.clearTimeout(outputFallbackTimerRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed to the device list and selection; selectDevice is recreated every render
  }, [devices, deviceId]);
  return { deviceId, selectDevice };
}
