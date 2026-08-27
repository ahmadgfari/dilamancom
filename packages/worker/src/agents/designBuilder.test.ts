import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE } from "@dilaman/shared";
import {
  pickTemplate, fontsFor, runDesignBuilder, DesignBuilderParseError, buildDesignBuilderPrompt,
  DEFAULT_PALETTES,
} from "./designBuilder.js";
import { LLM_TAG_DESIGN_BUILDER } from "../llm/types.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FakeImageSource } from "../images/fake.js";
import { VibrantPaletteExtractor } from "../images/palette.js";
import { contrastRatio } from "../images/contrast.js";
import type { UsageLlmClient } from "../llm/types.js";

const deps = () => ({
  llm: new FakeLlmClient(),
  imageSource: new FakeImageSource(),
  paletteExtractor: new VibrantPaletteExtractor(),
  modelPro: "test-pro",
});

describe("pickTemplate", () => {
  it.each([
    ["restaurant", "restaurant"], ["cafe", "restaurant"], ["warung nasi", "restaurant"],
    ["automotive", "automotive"], ["bengkel motor", "automotive"],
    ["toko roti", "retail"], ["butik fashion", "retail"],
    ["laundry", "services"], ["salon", "services"], ["klinik", "services"],
    ["hotel", "generic"], ["unknown thing", "generic"],
  ])("maps %s -> %s", (category, expected) => {
    expect(pickTemplate(category)).toBe(expected);
  });
});

describe("fontsFor", () => {
  it("uses at most 2 families, per-template", () => {
    expect(fontsFor("automotive")).toEqual({ fontHeading: "barlow_condensed", fontBody: "inter" });
    expect(fontsFor("restaurant")).toEqual({ fontHeading: "playfair", fontBody: "inter" });
    expect(fontsFor("retail")).toEqual({ fontHeading: "inter", fontBody: "inter" });
  });
});

describe("buildDesignBuilderPrompt", () => {
  it("is tagged and names the template + business", () => {
    const p = buildDesignBuilderPrompt(FIXTURE_BUNDLE, "restaurant");
    expect(p).toContain(LLM_TAG_DESIGN_BUILDER);
    expect(p).toContain("restaurant");
    expect(p).toContain("Warung Nasi Bu Imas");
  });
});

describe("DEFAULT_PALETTES", () => {
  it("every default palette meets WCAG AA text/background contrast >= 4.5:1", () => {
    for (const [template, p] of Object.entries(DEFAULT_PALETTES)) {
      expect(contrastRatio(p.text, p.background), `template ${template}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("runDesignBuilder", () => {
  it("produces a valid DesignToken with a WCAG-AA palette from the photo", async () => {
    const { token, tokens } = await runDesignBuilder(FIXTURE_BUNDLE, deps());
    expect(token.templateType).toBe("restaurant");
    expect(token.fontHeading).toBe("playfair");
    expect(contrastRatio(token.textColor, token.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(token.layoutVariant.length).toBeGreaterThan(0);
    expect(token.heroStyle.length).toBeGreaterThan(0);
    expect(tokens).toBe(0); // fake llm reports 0
  });

  it("calls the LLM at the configured pro model temperature 0.4", async () => {
    const spy = vi.fn(async () => ({ text: JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" }), totalTokens: 7 }));
    const llm: UsageLlmClient = { generate: vi.fn(async () => ""), generateWithUsage: spy };
    const { tokens } = await runDesignBuilder(FIXTURE_BUNDLE, { ...deps(), llm });
    expect(spy).toHaveBeenCalledWith(expect.any(String), { model: "test-pro", temperature: 0.4 });
    expect(tokens).toBe(7);
  });

  it("uses the template default palette when photoRef is null", async () => {
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    const { token } = await runDesignBuilder(noPhoto, deps());
    expect(token.primaryColor).toBe("#8c3b1b"); // DEFAULT_PALETTES.restaurant.primary
  });

  it("falls back to the template default palette when image fetch/extract throws", async () => {
    const llm = new FakeLlmClient();
    const imageSource = { fetch: vi.fn(async () => { throw new Error("boom"); }) };
    const paletteExtractor = {
      extract: vi.fn(async () => ({
        primary: "#000000", secondary: "#000000", accent: "#000000", background: "#000000", text: "#000000",
      })),
    };
    const { token } = await runDesignBuilder(FIXTURE_BUNDLE, { llm, imageSource, paletteExtractor });
    expect(token.primaryColor).toBe(DEFAULT_PALETTES.restaurant.primary);
    expect(token.textColor).toBe(DEFAULT_PALETTES.restaurant.text);
    expect(paletteExtractor.extract).not.toHaveBeenCalled();
    expect(token.primaryColor).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it("throws DesignBuilderParseError on non-JSON LLM output", async () => {
    const llm: UsageLlmClient = {
      generate: vi.fn(async () => ""),
      generateWithUsage: vi.fn(async () => ({ text: "not json", totalTokens: 0 })),
    };
    await expect(runDesignBuilder(FIXTURE_BUNDLE, { ...deps(), llm })).rejects.toBeInstanceOf(DesignBuilderParseError);
  });
});
