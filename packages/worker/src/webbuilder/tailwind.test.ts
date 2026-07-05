import { describe, it, expect } from "vitest";
import { themeCss, compileCss, inlineCriticalCss } from "./tailwind.js";
import type { DesignToken } from "@dilaman/shared";

const TOKEN: DesignToken = {
  templateType: "restaurant",
  primaryColor: "#8c3b1b", secondaryColor: "#c47a2a", accentColor: "#e8a84c",
  backgroundColor: "#fdf8f0", textColor: "#2a1a10",
  fontHeading: "playfair", fontBody: "inter",
  layoutVariant: "hero-top", heroStyle: "photo-overlay",
};

describe("themeCss", () => {
  it("emits @theme with the token colors and mapped font stacks", () => {
    const css = themeCss(TOKEN);
    expect(css).toContain("@theme");
    expect(css).toContain("--color-primary: #8c3b1b;");
    expect(css).toContain("--font-heading:");
    expect(css).toContain("Playfair Display");
  });
});

describe("compileCss", () => {
  it("resolves a semantic class to the token color", async () => {
    const html = `<div class="bg-primary text-accent font-heading">x</div>`;
    const css = await compileCss(html, themeCss(TOKEN));
    expect(css).toMatch(/\.bg-primary\s*\{[^}]*background-color/);
    expect(css.toLowerCase()).toContain("#8c3b1b");
  });

  it("does not emit utilities for classes that never appear", async () => {
    const css = await compileCss(`<div class="bg-primary">x</div>`, themeCss(TOKEN));
    expect(css).not.toMatch(/\.text-accent\s*\{/);
  });
});

describe("inlineCriticalCss", () => {
  it("inserts a <style> block into <head>", () => {
    const out = inlineCriticalCss("<html><head><title>t</title></head><body>x</body></html>", ".a{color:red}");
    expect(out).toContain("<style>.a{color:red}</style></head>");
  });
});
