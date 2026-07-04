import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeHeroImages, rewriteHeroSrcset, stripHeroPicture } from "./images.js";
import { FakeImageSource } from "../images/fake.js";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "dilaman-img-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("writeHeroImages", () => {
  it("writes three WebP variants and reports metrics", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const out = await writeHeroImages(bytes, dir);
    expect(out.imageCount).toBe(3);
    expect(out.totalImageKb).toBeGreaterThan(0);
    expect(out.served400Bytes).toBeGreaterThan(0);
    for (const w of [400, 800, 1200]) {
      const f = join(dir, `hero-${w}.webp`);
      expect((await stat(f)).size).toBeGreaterThan(0);
      const head = await readFile(f);
      expect(head.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(head.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }
  });
});

describe("rewriteHeroSrcset", () => {
  it("normalizes the picture's source + img to canonical local webp paths", () => {
    const html = `<picture><source srcset="whatever.jpg" type="image/webp"><img src="x.jpg" alt="a"></picture>`;
    const out = rewriteHeroSrcset(html);
    expect(out).toContain("images/hero-400.webp 400w");
    expect(out).toContain("images/hero-800.webp 800w");
    expect(out).toContain("images/hero-1200.webp 1200w");
    expect(out).toContain(`src="images/hero-800.webp"`);
    expect(out).toContain(`alt="a"`);
  });
});

describe("stripHeroPicture", () => {
  it("removes the first picture element entirely", () => {
    const html = `<main><picture><img src="x" alt="a"></picture><p>keep</p></main>`;
    expect(stripHeroPicture(html)).toBe(`<main><p>keep</p></main>`);
  });
});
