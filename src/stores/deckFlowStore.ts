import { create } from "zustand";

/**
 * What the atmosphere layer lends the optical deck's star river (CdDeck):
 * whether it is on (the "唱盘星河" option, with the atmosphere enabled), the
 * cover colours and accent it is drawn in, and the decoration strength
 * ("装饰光效强度", 0-1) that dims it. Written by AtmosphereLayer only.
 */
export interface DeckFlowAtmosphere {
  enabled: boolean;
  colors: [string, string];
  accent: string;
  strength: number;
}

export const useDeckFlowStore = create<DeckFlowAtmosphere>(() => ({
  enabled: false,
  colors: ["#36d0d8", "#36d0d8"],
  accent: "#36d0d8",
  strength: .3
}));
