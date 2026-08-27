import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import {
  WebBuilder,
  PostGenAssertError,
  isLocalBusinessType,
  assertLocalBusinessJsonLd,
  assertHeroImageReferenced,
} from "./builder.js";
import { MalformedOutputError } from "./gemini.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FakeImageSource } from "../images/fake.js";
import type { UsageLlmClient } from "../llm/types.js";

function stubUsageLlm(text: string): UsageLlmClient {
  return { generate: vi.fn(async () => text), generateWithUsage: vi.fn(async () => ({ text, totalTokens: 7 })) };
}

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "dilaman-wb-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("isLocalBusinessType", () => {
  it("accepts LocalBusiness and known subtypes, rejects others", () => {
    expect(isLocalBusinessType("LocalBusiness")).toBe(true);
    expect(isLocalBusinessType("Restaurant")).toBe(true);
    expect(isLocalBusinessType("WebPage")).toBe(false);
  });
});

describe("assertLocalBusinessJsonLd", () => {
  it("throws when JSON-LD is missing", () => {
    expect(() => assertLocalBusinessJsonLd("<html></html>")).toThrow(PostGenAssertError);
  });
});

describe("assertHeroImageReferenced", () => {
  it("throws when images were written but the HTML references none of them", () => {
    expect(() => assertHeroImageReferenced("<html><body>no hero here</body></html>", 3)).toThrow(
      PostGenAssertError,
    );
  });

  it("does not throw when images were written and the HTML references a hero-*.webp", () => {
    expect(() =>
      assertHeroImageReferenced('<img src="images/hero-800.webp">', 3),
    ).not.toThrow();
  });

  it("does not throw when no images were written (no-image path), regardless of HTML content", () => {
    expect(() => assertHeroImageReferenced("<html><body>no picture</body></html>", 0)).not.toThrow();
  });
});

describe("WebBuilder (full pipeline on fakes)", () => {
  it("produces compiled, image-optimized HTML with JSON-LD", async () => {
    const wb = new WebBuilder(new FakeLlmClient(), new FakeImageSource(), { modelPro: "test-pro" });
    const out = await wb.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(out.html).toContain("<style>"); // critical CSS inlined
    expect(out.html.toLowerCase()).toContain(FIXTURE_DESIGN_TOKEN.primaryColor.toLowerCase());
    expect(out.html).toContain("images/hero-800.webp");
    expect(out.html).toContain("application/ld+json");
    expect(out.imageCount).toBe(3);
    expect(out.totalImageKb).toBeGreaterThan(0);
    expect((await stat(join(dir, "images", "hero-400.webp"))).size).toBeGreaterThan(0);
  });

  it("passes the configured pro model temperature 0.2 and returns token usage", async () => {
    const gen = vi.fn(async () => ({ text: await new FakeLlmClient().generate("[[agent:web_builder]]"), totalTokens: 42 }));
    const llm: UsageLlmClient = { generate: vi.fn(async () => ""), generateWithUsage: gen };
    const out = await new WebBuilder(llm, new FakeImageSource(), { modelPro: "test-pro" }).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(gen).toHaveBeenCalledWith(expect.any(String), { model: "test-pro", temperature: 0.2 });
    expect(out.tokens).toBe(42);
  });

  it("builds a no-image site when photoRef is null (still valid, no picture)", async () => {
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    const out = await new WebBuilder(new FakeLlmClient(), new FakeImageSource(), { modelPro: "test-pro" }).generate(noPhoto, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(out.imageCount).toBe(0);
    expect(out.html).not.toContain("<picture");
    expect(out.html).toContain("application/ld+json");
  });

  it("propagates MalformedOutputError without retrying the LLM call", async () => {
    const llm = stubUsageLlm("no html document here at all");
    const wb = new WebBuilder(llm, new FakeImageSource(), { modelPro: "test-pro" });
    await expect(wb.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir })).rejects.toBeInstanceOf(
      MalformedOutputError,
    );
    expect(llm.generateWithUsage).toHaveBeenCalledTimes(1);
  });

  it("fails the build (PostGenAssertError) when the generated HTML has no JSON-LD", async () => {
    const noJsonLd = [
      "```html",
      "<!DOCTYPE html>",
      '<html lang="id"><head><title>t</title></head><body class="bg-background">',
      "<main><p>tanpa data terstruktur</p></main>",
      "</body></html>",
      "```",
    ].join("\n");
    const llm = stubUsageLlm(noJsonLd);
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    await expect(new WebBuilder(llm, new FakeImageSource(), { modelPro: "test-pro" }).generate(noPhoto, FIXTURE_DESIGN_TOKEN, { outDir: dir })).rejects.toBeInstanceOf(
      PostGenAssertError,
    );
  });

  it("fails the build (PostGenAssertError) when a hero image was written but the HTML never references it", async () => {
    const noHero = [
      "```html",
      "<!DOCTYPE html>",
      '<html lang="id"><head><title>t</title></head><body class="bg-background">',
      "<main><p>tanpa gambar hero di markup</p></main>",
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Warung Nasi Bu Imas"}</script>',
      "</body></html>",
      "```",
    ].join("\n");
    const llm = stubUsageLlm(noHero);
    // FIXTURE_BUNDLE.scraped.photoRef is non-null, so the real-image path runs:
    // writeHeroImages writes hero-{400,800,1200}.webp, but since the LLM HTML has
    // no <picture>/hero <img>, rewriteHeroSrcset silently no-ops and the final
    // HTML references no hero image at all.
    await expect(
      new WebBuilder(llm, new FakeImageSource(), { modelPro: "test-pro" }).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir }),
    ).rejects.toBeInstanceOf(PostGenAssertError);
  });

  it("degrades to a no-image site (does not fail the job) when the image fetch throws (e.g. Places photo 403)", async () => {
    const failingImageSource = { fetch: vi.fn(async () => { throw new Error("places photo 403"); }) };
    const out = await new WebBuilder(new FakeLlmClient(), failingImageSource, { modelPro: "test-pro" }).generate(
      FIXTURE_BUNDLE,
      FIXTURE_DESIGN_TOKEN,
      { outDir: dir },
    );
    expect(out.imageCount).toBe(0);
    expect(out.html).not.toContain("<picture");
    expect(out.html).toContain("application/ld+json");
  });

  it("fails the build (PostGenAssertError) when total page weight exceeds 200KB", async () => {
    const padding = "x".repeat(210 * 1024);
    const oversized = [
      "```html",
      "<!DOCTYPE html>",
      '<html lang="id"><head><title>t</title></head><body class="bg-background">',
      `<main><p>${padding}</p></main>`,
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Warung Nasi Bu Imas"}</script>',
      "</body></html>",
      "```",
    ].join("\n");
    const llm = stubUsageLlm(oversized);
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    await expect(new WebBuilder(llm, new FakeImageSource(), { modelPro: "test-pro" }).generate(noPhoto, FIXTURE_DESIGN_TOKEN, { outDir: dir })).rejects.toBeInstanceOf(
      PostGenAssertError,
    );
  });
});
