export const families = ["classic","reference","pawCafe","snow","christmas"] as const;
export const goldFinishes = ["brushed","titanium","ebony","marble","nappa"] as const;
export const palettes = ["cream","sakura","aqua"] as const;
export type Family = typeof families[number];
export type PawPalette = typeof palettes[number];
export interface Skin {
  themeFamily: Family;
  goldFinish: typeof goldFinishes[number];
  pawPalette: PawPalette;
  pawEars: boolean;
}

export function readSkin(raw: string | null): Skin {
  let s: Partial<Skin> = {};
  try { s = JSON.parse(raw || "{}") ?? {}; } catch { /* use original chrome */ }
  return {
    themeFamily: families.find(x => x === s.themeFamily) ?? "classic",
    goldFinish: goldFinishes.find(x => x === s.goldFinish) ?? "brushed",
    pawPalette: palettes.find(x => x === s.pawPalette) ?? "cream",
    pawEars: typeof s.pawEars === "boolean" ? s.pawEars : true
  };
}

// The last colour feeds only the visualizer’s theme preset.
const schemes = {
  reference: ["#090a0c","#17191d","#ede6d8","#c1b59e","#d6af70","#ffce76","#ffbe52","#efbd69"],
  cream: ["#fff4e4","#fffaf0","#542f20","#794b31","#a5501b","#74832e","#f49d54","#d67a29"],
  sakura: ["#fff0f4","#fff9fb","#65243b","#904560","#b82a58","#de437d","#fc83ad","#de487e"],
  aqua: ["#eef8ff","#f9fdff","#15365b","#386383","#11699b","#009ccc","#68cbfa","#168ab5"],
  snow: ["#eef6ff","#f8fcff","#143661","#3a6082","#135ca0","#228ed4","#73b8fb","#337cd1"],
  christmas: ["#051b14","#0e2c20","#fff3cf","#dbc69b","#edc576","#ffcb60","#ce2934","#ffd47c"]
} as const;

export function resolveSkin(s: Skin) {
  if (s.themeFamily === "classic") return null;
  const key = s.themeFamily === "pawCafe" ? s.pawPalette : s.themeFamily;
  const [base,panel,text,muted,accent,wave,button,visual] = schemes[key];
  return { base,panel,text,muted,accent,wave,button,visual,light:key!=="reference" && key!=="christmas" };
}
