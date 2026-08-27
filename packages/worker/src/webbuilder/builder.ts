import { join } from "node:path";
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { UsageLlmClient } from "../llm/types.js";
import type { ImageSource } from "../images/types.js";
import { extractHtml } from "./gemini.js";
import { buildWebBuilderPrompt } from "./prompt.js";
import { themeCss, compileCss, inlineCriticalCss } from "./tailwind.js";
import { writeHeroImages, rewriteHeroSrcset, stripHeroPicture } from "./images.js";

const MAX_PAGE_BYTES = 200 * 1024;

const LOCAL_BUSINESS_TYPES = new Set([
  "LocalBusiness", "Restaurant", "FoodEstablishment", "CafeOrCoffeeShop",
  "Store", "ClothingStore", "AutomotiveBusiness", "AutoRepair",
  "HealthAndBeautyBusiness", "HairSalon", "BeautySalon", "DryCleaningOrLaundry",
]);

export class PostGenAssertError extends Error {
  constructor(message: string) {
    super(`Web Builder post-generation assert failed: ${message}`);
  }
}

export function isLocalBusinessType(t: string): boolean {
  return LOCAL_BUSINESS_TYPES.has(t);
}

export function assertLocalBusinessJsonLd(html: string): void {
  const m = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) throw new PostGenAssertError("no application/ld+json script present");
  let data: unknown;
  try {
    data = JSON.parse(m[1].trim());
  } catch {
    throw new PostGenAssertError("JSON-LD is not parseable JSON");
  }
  const type = (data as { "@type"?: string })["@type"];
  if (!type || !isLocalBusinessType(type)) {
    throw new PostGenAssertError(`JSON-LD @type "${type ?? "missing"}" is not a LocalBusiness type`);
  }
}

const HERO_IMAGE_RE = /hero-\d+\.webp/;

/**
 * When hero images were actually written to disk (the real-image path ran),
 * the final HTML must reference at least one of them. Otherwise the LLM
 * silently dropped the <picture>/hero <img> and rewriteHeroSrcset had nothing
 * to rewrite, leaving orphan hero-*.webp files with no referencing markup.
 */
export function assertHeroImageReferenced(html: string, imageCount: number): void {
  if (imageCount > 0 && !HERO_IMAGE_RE.test(html)) {
    throw new PostGenAssertError("hero image written but not referenced in HTML");
  }
}

export class WebBuilder {
  constructor(
    private readonly llm: UsageLlmClient,
    private readonly imageSource: ImageSource,
    private readonly opts: { modelPro: string },
  ) {}

  async generate(
    bundle: BusinessBundle,
    token: DesignToken,
    ctx: { outDir: string },
  ): Promise<{ html: string; imageCount: number; totalImageKb: number; tokens: number }> {
    const { text, totalTokens } = await this.llm.generateWithUsage(
      buildWebBuilderPrompt(bundle, token),
      { model: this.opts.modelPro, temperature: 0.2 },
    );
    let html = extractHtml(text); // MalformedOutputError propagates

    let imageCount = 0;
    let totalImageKb = 0;
    let served400Bytes = 0;
    const photoRef = bundle.scraped.photoRef;
    if (photoRef) {
      try {
        const bytes = await this.imageSource.fetch(photoRef);
        const res = await writeHeroImages(bytes, join(ctx.outDir, "images"));
        imageCount = res.imageCount;
        totalImageKb = res.totalImageKb;
        served400Bytes = res.served400Bytes;
        html = rewriteHeroSrcset(html);
      } catch (err) {
        console.warn(`[webBuilder] image optimization failed for ${bundle.slug}, building no-image site:`, err);
        html = stripHeroPicture(html);
      }
    } else {
      html = stripHeroPicture(html);
    }

    const css = await compileCss(html, themeCss(token));
    html = inlineCriticalCss(html, css);

    // Post-generation asserts (fail the build job on violation).
    assertLocalBusinessJsonLd(html);
    assertHeroImageReferenced(html, imageCount);
    const pageBytes = Buffer.byteLength(html, "utf8") + served400Bytes; // transfer at 375px = html + 400w hero
    if (pageBytes > MAX_PAGE_BYTES) {
      throw new PostGenAssertError(`page transfer ${Math.round(pageBytes / 1024)}KB exceeds 200KB`);
    }

    return { html, imageCount, totalImageKb, tokens: totalTokens };
  }
}
