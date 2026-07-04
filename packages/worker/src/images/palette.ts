import { Vibrant } from "node-vibrant/node";
import { ensureContrast } from "./contrast.js";

export interface Palette {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
}

export interface PaletteExtractor {
  extract(bytes: Buffer): Promise<Palette>;
}

export const NEUTRAL_PALETTE: Palette = {
  primary: "#2a4d69",
  secondary: "#4b86b4",
  accent: "#adcbe3",
  background: "#f7f9fb",
  text: "#1a1a1a",
};

export class VibrantPaletteExtractor implements PaletteExtractor {
  async extract(bytes: Buffer): Promise<Palette> {
    try {
      // node-vibrant v4 node build accepts a Buffer source.
      const sw = await Vibrant.from(bytes).getPalette();
      const primary = sw.Vibrant?.hex ?? NEUTRAL_PALETTE.primary;
      const secondary = sw.DarkVibrant?.hex ?? sw.Muted?.hex ?? NEUTRAL_PALETTE.secondary;
      const accent = sw.LightVibrant?.hex ?? sw.LightMuted?.hex ?? NEUTRAL_PALETTE.accent;
      const background = sw.LightMuted?.hex ?? NEUTRAL_PALETTE.background;
      const rawText = sw.DarkMuted?.hex ?? NEUTRAL_PALETTE.text;
      return { primary, secondary, accent, background, text: ensureContrast(rawText, background) };
    } catch {
      return {
        ...NEUTRAL_PALETTE,
        text: ensureContrast(NEUTRAL_PALETTE.text, NEUTRAL_PALETTE.background),
      };
    }
  }
}
