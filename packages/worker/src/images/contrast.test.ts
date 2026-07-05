import { describe, it, expect } from "vitest";
import { relativeLuminance, contrastRatio, ensureContrast } from "./contrast.js";

describe("relativeLuminance", () => {
  it("is 1 for white and 0 for black", () => {
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 5);
  });
});

describe("contrastRatio", () => {
  it("is 21:1 for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
  });
  it("is order-independent", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 2);
  });
  it("is ~4.54 at the AA boundary grey #767676 on white", () => {
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 1);
  });
});

describe("ensureContrast", () => {
  it("keeps fg when it already meets 4.5:1", () => {
    expect(ensureContrast("#000000", "#ffffff")).toBe("#000000");
  });
  it("flips a too-light grey text on white to black", () => {
    // #999999 on white ≈ 2.85:1 (fails) → black (21:1)
    expect(ensureContrast("#999999", "#ffffff")).toBe("#000000");
  });
  it("flips too-dark text on a dark background to white", () => {
    // #333333 on #1a1a1a fails → white wins
    expect(ensureContrast("#333333", "#1a1a1a")).toBe("#ffffff");
  });
});
