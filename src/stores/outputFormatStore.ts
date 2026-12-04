import { create } from "zustand";

/** The native output's format, for the meters' stream data panel (null when the web backend plays). */
export interface OutputFormat { sampleRate: number; bitDepth: number }

export const useOutputFormat = create<{ format: OutputFormat | null }>(() => ({ format: null }));

const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
/** The device the bit depth was asked for; one device-status request per device and rate. */
let askedFor = "";

function commit(next: OutputFormat | null) {
  const current = useOutputFormat.getState().format;
  if (current === next || (current && next && current.sampleRate === next.sampleRate && current.bitDepth === next.bitDepth)) return;
  useOutputFormat.setState({ format: next });
}

/**
 * Called with every native status (App's poll). The status carries the device
 * rate; HDMI direct also its bit depth. For the ordinary native route the bit
 * depth is asked once per device and rate with a device-status command.
 */
export function reportNativeOutputFormat(status: Pick<NativeAudioStatus, "sampleRate" | "outputBitDepth" | "directOutput" | "device">) {
  const sampleRate = positive(status.sampleRate);
  const reported = positive(status.outputBitDepth);
  if (!sampleRate && !reported) return;
  const key = `${status.directOutput ? "direct" : "native"}|${status.device || ""}|${sampleRate}`;
  const previous = useOutputFormat.getState().format;
  const keepBitDepth = key === askedFor && previous ? previous.bitDepth : 0;
  commit({ sampleRate, bitDepth: reported || keepBitDepth });
  if (reported || key === askedFor) return;
  askedFor = key;
  const request = window.desktop?.nativeAudio.command({ type: "device-status" });
  void request?.then(reply => {
    const bitDepth = positive(reply?.ok ? reply.bitDepth : 0);
    const latest = useOutputFormat.getState().format;
    if (askedFor === key && latest && bitDepth) commit({ ...latest, bitDepth });
  }, () => undefined);
}

/** The native route stopped: the panel goes back to the analysis rate and hides the bit depth. */
export function clearNativeOutputFormat() {
  askedFor = "";
  commit(null);
}
