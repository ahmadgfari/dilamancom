import type { UsageLlmClient } from "./types.js";
import {
  LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR, LLM_TAG_DESIGN_BUILDER, LLM_TAG_WEB_BUILDER,
} from "./types.js";
import { FAKE_KEEP_PLACE_IDS, FAKE_PROFILE, FAKE_ORCHESTRATOR_DESCRIPTION } from "../fixtures/bandung.js";

// Deterministic semantic-Tailwind HTML; the real pipeline (images/compile/assert) runs over it.
function fakeWebHtml(): string {
  return [
    "```html",
    "<!DOCTYPE html>",
    '<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Warung Nasi Bu Imas — Dago</title></head>',
    '<body class="bg-background text-text font-body">',
    '<header class="bg-primary text-background"><h1 class="font-heading">Warung Nasi Bu Imas</h1></header>',
    "<main>",
    '<picture><source srcset="hero.webp" type="image/webp"><img src="hero.webp" alt="Suasana Warung Nasi Bu Imas di Dago"></picture>',
    "<section><p>Masakan Sunda autentik di Dago, Bandung.</p></section>",
    '<section><a class="text-accent" href="tel:+6281234567890">+6281234567890</a>',
    '<a class="text-accent" href="https://wa.me/6281234567890">Hubungi via WhatsApp</a></section>',
    "</main>",
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Warung Nasi Bu Imas","telephone":"+6281234567890"}</script>',
    "</body></html>",
    "```",
  ].join("\n");
}

export class FakeLlmClient implements UsageLlmClient {
  async generate(prompt: string): Promise<string> {
    return this.canned(prompt);
  }

  async generateWithUsage(prompt: string): Promise<{ text: string; totalTokens: number }> {
    return { text: this.canned(prompt), totalTokens: 0 };
  }

  protected canned(prompt: string): string {
    if (prompt.includes(LLM_TAG_SCOUTER)) return JSON.stringify({ keep: FAKE_KEEP_PLACE_IDS });
    if (prompt.includes(LLM_TAG_RESEARCHER)) return JSON.stringify(FAKE_PROFILE);
    if (prompt.includes(LLM_TAG_ORCHESTRATOR)) return FAKE_ORCHESTRATOR_DESCRIPTION;
    if (prompt.includes(LLM_TAG_DESIGN_BUILDER))
      return JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" });
    if (prompt.includes(LLM_TAG_WEB_BUILDER)) return fakeWebHtml();
    throw new Error(`FakeLlmClient: no canned response for prompt: ${prompt.slice(0, 80)}`);
  }
}
