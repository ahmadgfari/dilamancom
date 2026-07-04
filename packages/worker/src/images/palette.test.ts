import { describe, it, expect } from "vitest";
import { VibrantPaletteExtractor, NEUTRAL_PALETTE } from "./palette.js";
import { contrastRatio } from "./contrast.js";
import { FakeImageSource } from "./fake.js";

const HEX = /^#[0-9a-fA-F]{6}$/;

describe("VibrantPaletteExtractor", () => {
  it("extracts five valid hex colors from the bundled sample photo", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const p = await new VibrantPaletteExtractor().extract(bytes);
    for (const c of [p.primary, p.secondary, p.accent, p.background, p.text]) {
      expect(c).toMatch(HEX);
    }
    // Guards against the catch-block fallback silently firing on the real photo:
    // a real Vibrant extraction should not coincidentally equal the neutral fallback.
    expect(p).not.toEqual(NEUTRAL_PALETTE);
  });

  it("guarantees text/background contrast >= 4.5:1", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const p = await new VibrantPaletteExtractor().extract(bytes);
    expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5);
  });

  it("falls back to the neutral palette on unreadable bytes", async () => {
    const p = await new VibrantPaletteExtractor().extract(Buffer.from("not an image"));
    for (const c of [p.primary, p.secondary, p.accent, p.background, p.text]) {
      expect(c).toMatch(HEX);
    }
    expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5);
  });
});
